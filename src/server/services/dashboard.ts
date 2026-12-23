import { PIPELINE_STAGES, isCorrectiveDone, isPocFinished } from "@/shared/constants";
import { currentVisitIds, pmScheduleInfo } from "@/shared/pm";
import { servicePrice, serviceStatus } from "@/shared/serviceRules";
import type { AuthenticatedUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { listTargets, productsOfUser } from "./productTargets";
import { desc } from "drizzle-orm";
import {
  businessPartners,
  correctiveMaintenances,
  customers,
  db,
  emailAlertLogs,
  events,
  implementations,
  pipelineDeals,
  pocRecords,
  preventiveMaintenances,
  products,
  serviceNumbers,
  users,
} from "@/db";
import { serialize } from "@/server/http";

/**
 * Everything the dashboard page needs in one round trip. Target Product & Services: every product's
 * targets with dashboard:all_targets, otherwise only the products assigned to the user.
 */
export async function getDashboard(user: AuthenticatedUser) {
  const allTargets = hasPermission(user.permissions, "dashboard:all_targets");
  const targetsPromise = allTargets ? listTargets() : productsOfUser(user.id).then((ids) => listTargets(ids));

  const [
    cmRows,
    pmRows,
    impRows,
    pocRows,
    dealRows,
    srvRows,
    custRows,
    partnerRows,
    productRows,
    userRows,
    eventRows,
    alertLogs,
  ] = await Promise.all([
    db.select().from(correctiveMaintenances).orderBy(desc(correctiveMaintenances.createdAt)),
    db.select().from(preventiveMaintenances).orderBy(desc(preventiveMaintenances.createdAt)),
    db.select().from(implementations).orderBy(desc(implementations.createdAt)),
    db.select().from(pocRecords).orderBy(desc(pocRecords.createdAt)),
    db.select().from(pipelineDeals).orderBy(desc(pipelineDeals.createdAt)),
    db.select().from(serviceNumbers),
    db.select({ id: customers.id, name: customers.name }).from(customers),
    db.select().from(businessPartners),
    db.select().from(products),
    db.select({ id: users.id, name: users.name }).from(users),
    db.select().from(events).orderBy(events.nextRunAt),
    db.select().from(emailAlertLogs).orderBy(desc(emailAlertLogs.sentAt)).limit(6),
  ]);

  const openCorrective = cmRows.filter((c) => !isCorrectiveDone(c.status)).length;
  const resolvedCorrective = cmRows.filter((c) => isCorrectiveDone(c.status)).length;
  const criticalOpen = cmRows.filter((c) => !isCorrectiveDone(c.status) && c.severity === "Critical").length;

  // Visits of a Preventive record are planned up front; only the one up next on each record is active.
  const currentPm = currentVisitIds(pmRows);
  const activePm = pmRows.filter((p) => currentPm.has(p.id)).length;
  const completedPm = pmRows.filter((p) => p.status === "Completed").length;
  const overduePm = pmRows.filter((p) => currentPm.has(p.id) && pmScheduleInfo(p).state === "overdue").length;

  // Open = still being worked on: implementations until Go-Live, POCs until decided (Success / Dropped).
  const openImplementationRows = impRows.filter((i) => i.status !== "Go-Live");
  const activeImplementations = openImplementationRows.length;
  const lateImplementations = openImplementationRows.filter((i) => i.targetGoLive && i.targetGoLive.getTime() < Date.now()).length;
  const liveImplementations = impRows.length - activeImplementations;
  const openPocRows = pocRows.filter((p) => !isPocFinished(p.outcome));
  const activePocs = openPocRows.length;
  const overduePocs = openPocRows.filter((p) => p.targetReviewDate && p.targetReviewDate.getTime() < Date.now()).length;
  const approvedPocs = pocRows.filter((p) => p.outcome === "Success").length;

  const closedDealValue = dealRows.filter((d) => d.stage === "Deal Closed").reduce((sum, d) => sum + d.dealValueIdr, 0);
  const openPipelineValue = dealRows.filter((d) => d.stage !== "Deal Closed").reduce((sum, d) => sum + d.dealValueIdr, 0);
  // Pipeline value by stage (fixed stage order)
  const pipelineByStage = PIPELINE_STAGES.map((stage) => {
    const rows = dealRows.filter((d) => d.stage === stage);
    return { stage, count: rows.length, value: rows.reduce((sum, d) => sum + d.dealValueIdr, 0) };
  });


  // A service is in force until its End Date: both Active and Expiring Soon count (status follows the date).
  const now = Date.now();
  const inForce = srvRows.filter((s) => serviceStatus(s.endDate, now) !== "Expired");
  const activeServices = inForce.length;
  const expiringServices = srvRows.filter((s) => {
    const diffDays = (new Date(s.endDate).getTime() - now) / (1000 * 60 * 60 * 24);
    return diffDays <= 30 && diffDays >= 0;
  }).length;
  const activeServiceValueIdr = inForce.reduce((sum, s) => sum + s.priceIdr, 0);

  const totalOpsCompleted = resolvedCorrective + completedPm + approvedPocs;
  const totalOpsAll = cmRows.length + pmRows.length + pocRows.length;
  const healthRatePct =
    totalOpsAll > 0 ? Math.round(((totalOpsAll - openCorrective) / totalOpsAll) * 100) : 92;


  // Corrective incidents per customer (top 6 by volume)
  const customerName = new Map(custRows.map((c) => [c.id, c.name]));
  const incidentMap = new Map<string, { customer: string; total: number; open: number }>();
  for (const c of cmRows) {
    const name = (c.customerId && customerName.get(c.customerId)) || "Unassigned";
    const entry = incidentMap.get(name) ?? { customer: name, total: 0, open: 0 };
    entry.total += 1;
    if (!isCorrectiveDone(c.status)) entry.open += 1;
    incidentMap.set(name, entry);
  }
  const incidentsByCustomer = [...incidentMap.values()]
    .sort((a, b) => b.total - a.total || a.customer.localeCompare(b.customer))
    .slice(0, 6);

  // Per-PIC breakdown (Open vs Done) for the Dashboard Overview charts.
  // Falls back to the Service Number's PIC when an item has no direct lead/assignee.
  const userName = new Map(userRows.map((u) => [u.id, u.name]));
  const servicePic = new Map(srvRows.map((s) => [s.id, s.picUserId]));
  const groupByPic = <T,>(
    rows: T[],
    picIdOf: (row: T) => number | null | undefined,
    isOpen: (row: T) => boolean
  ) => {
    const map = new Map<string, { pic: string; total: number; open: number; done: number }>();
    for (const row of rows) {
      const picId = picIdOf(row);
      const pic = (picId && userName.get(picId)) || "Unassigned";
      const entry = map.get(pic) ?? { pic, total: 0, open: 0, done: 0 };
      entry.total += 1;
      if (isOpen(row)) entry.open += 1;
      else entry.done += 1;
      map.set(pic, entry);
    }
    return [...map.values()].sort((a, b) => b.total - a.total || a.pic.localeCompare(b.pic));
  };

  const byPic = {
    implementations: groupByPic(
      impRows,
      (i) => i.leadUserId ?? (i.serviceNumberId ? servicePic.get(i.serviceNumberId) : null),
      (i) => i.status !== "Go-Live"
    ),
    poc: groupByPic(
      pocRows,
      (p) => p.leadUserId,
      (p) => !isPocFinished(p.outcome)
    ),
    preventive: groupByPic(
      pmRows.filter((p) => currentPm.has(p.id) || p.status === "Completed"),
      (p) => p.assigneeId ?? (p.serviceNumberId ? servicePic.get(p.serviceNumberId) : null),
      (p) => currentPm.has(p.id)
    ),
    corrective: groupByPic(
      cmRows,
      (c) => c.assigneeId ?? (c.serviceNumberId ? servicePic.get(c.serviceNumberId) : null),
      (c) => !isCorrectiveDone(c.status)
    ),
  };

  // Upcoming workload: next 12 weeks, bucketed by week (Monday start)
  const WEEKS = 12;
  const weekStart = new Date();
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const upcomingWorkload = Array.from({ length: WEEKS }, (_, i) => {
    const start = new Date(weekStart.getTime() + i * 7 * 86_400_000);
    return { weekStart: start.toISOString(), preventive: 0, corrective: 0, reminders: 0 };
  });
  const bucket = (date: Date | string | null | undefined): number => {
    if (!date) return -1;
    const t = new Date(date).getTime();
    const idx = Math.floor((t - weekStart.getTime()) / (7 * 86_400_000));
    return idx >= 0 && idx < WEEKS ? idx : -1;
  };
  for (const p of pmRows) {
    if (p.status === "Completed") continue;
    const i = bucket(p.scheduledDate);
    if (i >= 0) upcomingWorkload[i].preventive += 1;
  }
  for (const c of cmRows) {
    if (isCorrectiveDone(c.status)) continue;
    const i = bucket(c.dueDate);
    if (i >= 0) upcomingWorkload[i].corrective += 1;
  }
  for (const e of eventRows) {
    if (e.status !== "Scheduled") continue;
    const i = bucket(e.nextRunAt);
    if (i >= 0) upcomingWorkload[i].reminders += 1;
  }

  const scheduledEvents = eventRows.filter((e) => e.status === "Scheduled").length;

  // Revenue recognition of the Service Numbers (set by hand on each one): Products = License price,
  // Services = Installation + Maintenance (PM + CM), the same split as the product targets.
  const year = new Date().getFullYear();
  const summarize = (rows: typeof srvRows) => {
    const prices = rows.map((s) => servicePrice(s));
    return {
      count: rows.length,
      totalIdr: prices.reduce((n, p) => n + p.total, 0),
      productsIdr: prices.reduce((n, p) => n + p.products, 0),
      servicesIdr: prices.reduce((n, p) => n + p.services, 0),
    };
  };
  const recogRows = srvRows.filter((s) => s.recogStatus === "Recog");
  const recognition = {
    recog: summarize(recogRows),
    notRecog: summarize(srvRows.filter((s) => s.recogStatus !== "Recog")),
    // Recog Dates are whole days stored at midnight UTC, so the UTC year is the calendar year.
    recogThisYear: summarize(recogRows.filter((s) => s.recogDate && s.recogDate.getUTCFullYear() === year)),
  };

  return serialize({
    metrics: {
      openCorrective,
      resolvedCorrective,
      criticalOpen,
      activePm,
      completedPm,
      overduePm,
      activeImplementations,
      lateImplementations,
      liveImplementations,
      activePocs,
      overduePocs,
      approvedPocs,
      closedDealValue,
      openPipelineValue,
      activeServices,
      expiringServices,
      activeServiceValueIdr,
      totalCustomers: custRows.length,
      totalPartners: partnerRows.length,
      totalProducts: productRows.length,
      scheduledEvents,
      healthRatePct,
      totalOpenTasks: openCorrective + activePm + activeImplementations,
    },
    year,
    pipelineByStage,
    recognition,
    targets: { all: allTargets, items: await targetsPromise },
    byPic,
    incidentsByCustomer,
    upcomingWorkload,
    recentCorrective: cmRows.slice(0, 4),
    upcomingPm: pmRows
      .filter((p) => currentPm.has(p.id))
      .sort((a, b) => a.scheduledDate.getTime() - b.scheduledDate.getTime())
      .slice(0, 4),
    upcomingEvents: eventRows.slice(0, 5),
    recentAlerts: alertLogs,
  });
}
