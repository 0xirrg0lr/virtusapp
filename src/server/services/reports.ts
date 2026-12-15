import { PIPELINE_STAGES, isCorrectiveDone } from "@/shared/constants";
import { desc } from "drizzle-orm";
import {
  correctiveMaintenances,
  customers,
  db,
  emailAlertLogs,
  implementations,
  pipelineDeals,
  pocRecords,
  preventiveMaintenances,
  serviceNumbers,
} from "@/db";
import type { AuthenticatedUser } from "@/lib/auth";
import { sendAlertEmail } from "@/lib/mailer";
import { escapeCsvCell, formatCurrency } from "@/lib/utils";
import { serialize } from "@/server/http";
import { serviceStatusOf } from "@/shared/serviceRules";
import { reportEmailSchema } from "@/shared/schemas";
import type { z } from "zod";

async function loadReportData() {
  const [cm, pm, imp, poc, deals, srv, cust, alertLogs] = await Promise.all([
    db.select().from(correctiveMaintenances).orderBy(desc(correctiveMaintenances.createdAt)),
    db.select().from(preventiveMaintenances).orderBy(desc(preventiveMaintenances.scheduledDate)),
    db.select().from(implementations).orderBy(desc(implementations.createdAt)),
    db.select().from(pocRecords).orderBy(desc(pocRecords.createdAt)),
    db.select().from(pipelineDeals).orderBy(desc(pipelineDeals.createdAt)),
    db.select().from(serviceNumbers).orderBy(serviceNumbers.endDate),
    db.select({ id: customers.id }).from(customers),
    db.select().from(emailAlertLogs).orderBy(desc(emailAlertLogs.sentAt)).limit(25),
  ]);
  return { cm, pm, imp, poc, deals, srv, cust, alertLogs };
}

type ReportData = Awaited<ReturnType<typeof loadReportData>>;

/** CSV export; `scope` is "all" or a single section such as "corrective". */
export async function buildReportCsv(scope: string): Promise<string> {
  const { cm, pm, imp, poc, deals, srv } = await loadReportData();
  const lines: string[] = [];
  if (scope === "corrective" || scope === "all") {
    lines.push("SECTION,CODE,TITLE,STATUS,SEVERITY_OR_TIER,VALUE_OR_PROGRESS,DATE");
    for (const r of cm) {
      lines.push(
        [
          "Corrective Maintenance",
          r.ticketCode,
          r.title,
          r.status,
          r.severity,
          r.rootCause ?? "",
          r.dueDate ? new Date(r.dueDate).toISOString().slice(0, 10) : "",
        ]
          .map(escapeCsvCell)
          .join(",")
      );
    }
  }
  if (scope === "preventive" || scope === "all") {
    for (const r of pm) {
      lines.push(
        [
          "Preventive Maintenance",
          r.planCode,
          r.title,
          r.status,
          r.frequency,
          `${r.checklist.filter((c) => c.done).length}/${r.checklist.length} checks`,
          new Date(r.scheduledDate).toISOString().slice(0, 10),
        ]
          .map(escapeCsvCell)
          .join(",")
      );
    }
  }
  if (scope === "services" || scope === "all") {
    for (const r of srv) {
      lines.push(
        [
          "Service Number",
          r.serviceNumber,
          r.title,
          serviceStatusOf(r),
          r.slaTier,
          formatCurrency(r.priceIdr),
          new Date(r.endDate).toISOString().slice(0, 10),
        ]
          .map(escapeCsvCell)
          .join(",")
      );
    }
  }
  if (scope === "pipeline" || scope === "all") {
    for (const r of deals) {
      lines.push(
        [
          "Pipeline Deal",
          r.dealCode,
          r.title,
          r.stage,
          `${r.probabilityPct}%`,
          formatCurrency(r.dealValueIdr),
          r.expectedCloseDate ? new Date(r.expectedCloseDate).toISOString().slice(0, 10) : "",
        ]
          .map(escapeCsvCell)
          .join(",")
      );
    }
  }
  return lines.join("\n");
}

export async function getReportSummary() {
  const data: ReportData = await loadReportData();
  const { cm, pm, imp, poc, deals, srv, cust, alertLogs } = data;
  const cmByStatus = {
    Reported: cm.filter((x) => x.status === "Reported").length,
    Diagnosing: cm.filter((x) => x.status === "Diagnosing").length,
    "In Repair": cm.filter((x) => x.status === "In Repair").length,
    Resolved: cm.filter((x) => x.status === "Resolved").length,
    Closed: cm.filter((x) => x.status === "Closed").length,
  };

  // Category → count, plus SLA met/missed for finished tickets (reporting by category).
  const cmByCategory = Object.entries(
    cm.reduce<Record<string, { total: number; open: number }>>((acc, c) => {
      const key = `${c.category} / ${c.subcategory}`;
      acc[key] ??= { total: 0, open: 0 };
      acc[key].total += 1;
      if (!isCorrectiveDone(c.status)) acc[key].open += 1;
      return acc;
    }, {})
  )
    .map(([category, v]) => ({ category, ...v }))
    .sort((x, y) => y.total - x.total);

  const finished = cm.filter((c) => isCorrectiveDone(c.status) && c.dueDate && c.resolvedAt);
  const slaMetPct =
    finished.length > 0
      ? Math.round((finished.filter((c) => c.resolvedAt! <= c.dueDate!).length / finished.length) * 100)
      : null;

  const cmBySeverity = {
    Critical: cm.filter((x) => x.severity === "Critical").length,
    High: cm.filter((x) => x.severity === "High").length,
    Medium: cm.filter((x) => x.severity === "Medium").length,
    Low: cm.filter((x) => x.severity === "Low").length,
  };

  // Visits are planned ahead for the whole contract, so compliance only looks at visits that are due
  // (scheduled date passed) or already completed.
  const nowMs = Date.now();
  const duePm = pm.filter((p) => p.status === "Completed" || p.scheduledDate.getTime() <= nowMs);
  const pmCompliancePct =
    duePm.length > 0
      ? Math.round((duePm.filter((p) => p.status === "Completed" || p.status === "Verification").length / duePm.length) * 100)
      : 100;

  const avgImpProgress =
    imp.length > 0 ? Math.round(imp.reduce((s, i) => s + i.progressPct, 0) / imp.length) : 0;

  const pocSuccessPct =
    poc.length > 0
      ? Math.round((poc.filter((p) => p.outcome === "Success" || p.status === "Approved").length / poc.length) * 100)
      : 0;

  const pipelineByStage = PIPELINE_STAGES.map((stage) => {
    const group = deals.filter((d) => d.stage === stage);
    return { stage, count: group.length, valueIdr: group.reduce((s, d) => s + d.dealValueIdr, 0) };
  });

  const expiringServices = srv.filter((s) => {
    const days = (new Date(s.endDate).getTime() - Date.now()) / 86400_000;
    return days <= 45;
  });

  return serialize({
    summary: {
      totalCustomers: cust.length,
      totalServices: srv.length,
      totalPriceIdr: srv.reduce((s, x) => s + x.priceIdr, 0),
      pmCompliancePct,
      avgImpProgress,
      pocSuccessPct,
      totalPipelineIdr: deals.reduce((s, d) => s + d.dealValueIdr, 0),
      closedPipelineIdr: deals.filter((d) => d.stage === "Deal Closed").reduce((s, d) => s + d.dealValueIdr, 0),
      alertsDispatched: alertLogs.length,
    },
    cmByStatus,
    cmBySeverity,
    cmByCategory,
    slaMetPct,
    pipelineByStage,
    expiringServices,
    recentAlerts: alertLogs,
  });
}

/** Email the executive digest to the given recipients. */
export async function emailReportDigest(input: z.output<typeof reportEmailSchema>, actor: AuthenticatedUser) {
  const [cm, pm, deals, srv] = await Promise.all([
    db.select().from(correctiveMaintenances),
    db.select().from(preventiveMaintenances),
    db.select().from(pipelineDeals),
    db.select().from(serviceNumbers),
  ]);

  const openCm = cm.filter((c) => !isCorrectiveDone(c.status)).length;
  const completedPm = pm.filter((p) => p.status === "Completed").length;
  const totalPriceIdr = srv.reduce((s, x) => s + x.priceIdr, 0);
  const closedDealsIdr = deals.filter((d) => d.stage === "Deal Closed").reduce((s, d) => s + d.dealValueIdr, 0);

  const reportBody = [
    `VirtusMS Executive Service Operations Digest`,
    `Generated by: ${actor.name} (${actor.roleName})`,
    `Timestamp: ${new Date().toISOString()}`,
    ``,
    `1. Corrective Maintenance: ${openCm} open / ${cm.length} total tickets`,
    `2. Preventive Maintenance: ${completedPm} completed / ${pm.length} plans`,
    `3. Service Numbers: ${srv.length} contracts (total price ${formatCurrency(totalPriceIdr)})`,
    `4. Closed Pipeline Value: ${formatCurrency(closedDealsIdr)}`,
  ].join("\n");

  const dispatch = await sendAlertEmail({
    recipients: input.recipients,
    subject: input.subject ?? `[VirtusMS Report] Service Operations Summary`,
    body: reportBody,
  });

  return dispatch;
}
