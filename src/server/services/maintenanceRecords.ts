// Corrective / Preventive records: one per Service Number and kind, created from the service
// (serviceAssignments.ts). A record page shows General Info (the Service Number it belongs to) and a
// tab per ticket / visit — CM 1..N, Preventive 1..N, where N is the CM / PM amount on the service
// (CM Option Unlimited: the tabs used so far plus one). A tab is locked until the one before it is
// finished (Resolved / Closed, or Completed).
import { and, desc, eq, ne, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  businessPartners,
  correctiveMaintenances,
  customers,
  db,
  maintenanceRecords,
  preventiveMaintenances,
  products,
  solutionCategories,
  solutions,
  serviceNumbers,
  users,
} from "@/db";
import { badRequest, notFound, serialize } from "@/server/http";
import {
  MAINTENANCE_RECORD_PREFIX,
  isCorrectiveDone,
  isUnlimitedCm,
  type MaintenanceKind,
  type RecordStatus,
  type ServiceType,
} from "@/shared/constants";
import type {
  CorrectiveItem,
  CorrectiveRecordDetail,
  CorrectiveRecordItem,
  MaintenanceRecordBase,
  MaintenanceSlot,
  PreventiveItem,
  PreventiveRecordDetail,
  PreventiveRecordItem,
} from "@/shared/types";
import type { z } from "zod";
import { nextFormattedCode, nextSequence } from "./common";
import { reportMetas } from "./cmReports";
import { listCorrective } from "./corrective";
import { listPreventive } from "./preventive";
import { presentService, type ServiceRow } from "./serviceView";

export type RecordRow = typeof maintenanceRecords.$inferSelect;

const servicePic = alias(users, "service_pic");

const ticketDone = (t: { status: string }) => isCorrectiveDone(t.status);
const visitDone = (v: { status: string }) => v.status === "Completed";

async function recordBases(where: SQL | undefined): Promise<MaintenanceRecordBase[]> {
  const rows = await db
    .select({
      record: maintenanceRecords,
      service: serviceNumbers,
      customerName: customers.name,
      customerEmail: customers.contactEmail,
      partnerName: businessPartners.name,
      productName: products.name,
      solutionName: solutions.name,
      solutionCategoryName: solutionCategories.name,
      picName: servicePic.name,
      picAvatarColor: servicePic.avatarColor,
    })
    .from(maintenanceRecords)
    .innerJoin(serviceNumbers, eq(maintenanceRecords.serviceNumberId, serviceNumbers.id))
    .leftJoin(customers, eq(serviceNumbers.customerId, customers.id))
    .leftJoin(businessPartners, eq(serviceNumbers.partnerId, businessPartners.id))
    .leftJoin(products, eq(serviceNumbers.productId, products.id))
    .leftJoin(solutions, eq(serviceNumbers.solutionId, solutions.id))
    .leftJoin(solutionCategories, eq(serviceNumbers.solutionCategoryId, solutionCategories.id))
    .leftJoin(servicePic, eq(serviceNumbers.picUserId, servicePic.id))
    .where(where)
    .orderBy(desc(maintenanceRecords.createdAt));
  return rows.map(({ record, service, ...refs }) =>
    serialize({
      ...record,
      kind: record.kind as MaintenanceKind,
      status: record.status as RecordStatus,
      statusDate: record.statusDate ?? record.createdAt,
      quota: (record.kind === "corrective" ? service.cmCount : service.pmCount) ?? 0,
      unlimited: record.kind === "corrective" && isUnlimitedCm(service.cmOption),
      service: { ...presentService(service), ...refs },
    })
  );
}

async function recordBase(id: number, kind: MaintenanceKind): Promise<MaintenanceRecordBase> {
  const [base] = await recordBases(and(eq(maintenanceRecords.id, id), eq(maintenanceRecords.kind, kind)));
  if (!base) throw notFound(`${kind === "corrective" ? "Corrective" : "Preventive"} record not found`);
  return base;
}

/** How many tabs an item fills: a Corrective ticket can use several CM tickets. */
const spanOf = (item: { ticketsUsed?: number | null }) => Math.max(1, item.ticketsUsed ?? 1);

/** Last tab the items fill (0 when there are none). */
const lastTabOf = (items: Array<{ sequence: number | null; ticketsUsed?: number | null }>) =>
  items.reduce((n, t) => Math.max(n, (t.sequence ?? 0) + spanOf(t) - 1), 0);

/** CM Option Unlimited: the tabs used so far plus one free tab for the next problem. */
function withQuota<B extends MaintenanceRecordBase>(base: B, items: Array<{ sequence: number | null; ticketsUsed?: number | null }>): B {
  return base.unlimited ? { ...base, quota: lastTabOf(items) + 1 } : base;
}

/** How far a record has got: tabs used, tabs finished, and the item being worked on now. */
function progress<T extends { sequence: number | null; ticketsUsed?: number | null }>(items: T[], done: (t: T) => boolean) {
  const ordered = [...items].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  const sum = (list: T[]) => list.reduce((n, t) => n + spanOf(t), 0);
  return { used: sum(items), done: sum(items.filter(done)), current: ordered.find((t) => !done(t)) ?? null };
}

/**
 * Tabs 1..N (N = the amount on the service, or more if items exist beyond it). An item fills the tabs
 * it uses; the tab after it waits until it is finished.
 */
function slots<T extends { sequence: number | null; ticketsUsed?: number | null }>(
  quota: number,
  items: T[],
  done: (t: T) => boolean
): MaintenanceSlot<T>[] {
  const bySlot = new Map<number, { item: T; part: number }>();
  for (const item of items) {
    if (!item.sequence) continue;
    for (let i = 0; i < spanOf(item); i++) bySlot.set(item.sequence + i, { item, part: i + 1 });
  }
  const last = Math.max(quota, 0, ...bySlot.keys());
  return Array.from({ length: last }, (_, i) => {
    const sequence = i + 1;
    const here = bySlot.get(sequence);
    const previous = bySlot.get(sequence - 1);
    const sameItem = Boolean(here && previous && here.item === previous.item);
    return {
      sequence,
      item: here?.item ?? null,
      part: here?.part ?? 1,
      locked: sequence > 1 && !sameItem && !(previous && done(previous.item)),
    };
  });
}

function groupByRecord<T extends { recordId: number | null }>(items: T[]): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const item of items) {
    if (item.recordId === null) continue;
    map.set(item.recordId, [...(map.get(item.recordId) ?? []), item]);
  }
  return map;
}

// ---- Reads ----------------------------------------------------------------------

export async function listCorrectiveRecords(): Promise<CorrectiveRecordItem[]> {
  const [bases, tickets] = await Promise.all([
    recordBases(eq(maintenanceRecords.kind, "corrective")),
    listCorrective(sql`${correctiveMaintenances.recordId} is not null`),
  ]);
  const byRecord = groupByRecord(tickets);
  return bases.map((base) => {
    const items = byRecord.get(base.id) ?? [];
    return { ...withQuota(base, items), ...progress(items, ticketDone) };
  });
}

export async function listPreventiveRecords(): Promise<PreventiveRecordItem[]> {
  const [bases, visits] = await Promise.all([
    recordBases(eq(maintenanceRecords.kind, "preventive")),
    listPreventive(sql`${preventiveMaintenances.recordId} is not null`),
  ]);
  const byRecord = groupByRecord(visits);
  return bases.map((base) => ({ ...base, ...progress(byRecord.get(base.id) ?? [], visitDone) }));
}

export async function getCorrectiveRecord(id: number): Promise<CorrectiveRecordDetail> {
  const listed = await listCorrective(eq(correctiveMaintenances.recordId, id));
  const base = withQuota(await recordBase(id, "corrective"), listed);
  const reports = await reportMetas(listed.map((t) => t.id));
  const tickets: CorrectiveItem[] = listed.map((t) => ({ ...t, report: reports.get(t.id) ?? null }));
  return { record: { ...base, ...progress(tickets, ticketDone) }, slots: slots(base.quota, tickets, ticketDone) };
}

export async function getPreventiveRecord(id: number): Promise<PreventiveRecordDetail> {
  const base = await recordBase(id, "preventive");
  const visits: PreventiveItem[] = await listPreventive(eq(preventiveMaintenances.recordId, id));
  return { record: { ...base, ...progress(visits, visitDone) }, slots: slots(base.quota, visits, visitDone) };
}

// ---- Created from the Service Number --------------------------------------------------

/** The service's record of this kind, creating it the first time. */
export async function ensureRecord(kind: MaintenanceKind, service: ServiceRow): Promise<{ record: RecordRow; created: boolean }> {
  const [existing] = await db
    .select()
    .from(maintenanceRecords)
    .where(and(eq(maintenanceRecords.serviceNumberId, service.id), eq(maintenanceRecords.kind, kind)))
    .limit(1);
  if (existing) return { record: existing, created: false };
  const seq = await nextSequence(maintenanceRecords.id);
  const now = new Date();
  const [record] = await db
    .insert(maintenanceRecords)
    .values({
      id: seq,
      recordCode: nextFormattedCode(MAINTENANCE_RECORD_PREFIX[kind], seq),
      kind,
      serviceNumberId: service.id,
      // A service that is already Recog gets its record closed from the start.
      status: service.recogStatus === "Recog" ? "PO/Closed" : "OnGoing",
      statusDate: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return { record, created: true };
}

// ---- Status: OnGoing → BAST → PO/Closed ----------------------------------------------

/** The BAST button: OnGoing → BAST, once. The Date becomes today. */
export async function markBast(kind: MaintenanceKind, id: number): Promise<MaintenanceRecordBase> {
  const before = await recordBase(id, kind);
  if (before.status === "BAST") throw badRequest(`${before.recordCode} is already BAST`);
  if (before.status !== "OnGoing") throw badRequest(`${before.recordCode} is ${before.status}: BAST is no longer possible`);
  const now = new Date();
  const [updated] = await db
    .update(maintenanceRecords)
    .set({ status: "BAST", statusDate: now, bastAt: now, updatedAt: now })
    // Only from OnGoing, so two clicks at once can't both go through.
    .where(and(eq(maintenanceRecords.id, id), eq(maintenanceRecords.status, "OnGoing")))
    .returning({ id: maintenanceRecords.id });
  if (!updated) throw badRequest(`${before.recordCode} has just changed status: reload the page`);
  return recordBase(id, kind);
}

/**
 * The Service Number's Recog decides whether its records are closed: Recog → PO/Closed (Date = today);
 * back to Not Recog → BAST if the BAST button had been pressed, otherwise OnGoing. Returns how many
 * records changed.
 */
export async function syncRecordStatuses(serviceId: number, recogStatus: string): Promise<number> {
  const now = new Date();
  const forService = eq(maintenanceRecords.serviceNumberId, serviceId);
  const changed =
    recogStatus === "Recog"
      ? await db
          .update(maintenanceRecords)
          .set({ status: "PO/Closed", statusDate: now, updatedAt: now })
          .where(and(forService, ne(maintenanceRecords.status, "PO/Closed")))
          .returning({ id: maintenanceRecords.id })
      : await db
          .update(maintenanceRecords)
          .set({ status: sql`case when ${maintenanceRecords.bastAt} is not null then 'BAST' else 'OnGoing' end`, statusDate: now, updatedAt: now })
          .where(and(forService, eq(maintenanceRecords.status, "PO/Closed")))
          .returning({ id: maintenanceRecords.id });
  return changed.length;
}

/**
 * The PM / CM amount on a service can't drop below what its records already use: a logged
 * Corrective ticket, or a Preventive visit that is under way or done, keeps its tab.
 * (Unticking the type itself is allowed: the record and its history stay. CM Option Unlimited has no
 * CM amount to check.)
 */
export async function checkAmountsAgainstRecords(
  serviceId: number,
  types: readonly ServiceType[],
  pmCount: number,
  cmCount: number,
  cmUnlimited = false
): Promise<void> {
  if (types.includes("Corrective") && !cmUnlimited) {
    const [{ used }] = await db
      .select({ used: sql<number>`coalesce(max(${correctiveMaintenances.sequence} + coalesce(${correctiveMaintenances.ticketsUsed}, 1) - 1), 0)::int` })
      .from(correctiveMaintenances)
      .innerJoin(maintenanceRecords, eq(correctiveMaintenances.recordId, maintenanceRecords.id))
      .where(eq(maintenanceRecords.serviceNumberId, serviceId));
    if (used > cmCount) throw badRequest(`CM ${used} is already used, so the CM amount can't be lower than ${used}`);
  }
  if (types.includes("Preventive")) {
    const [{ used }] = await db
      .select({ used: sql<number>`coalesce(max(${preventiveMaintenances.sequence}), 0)::int` })
      .from(preventiveMaintenances)
      .innerJoin(maintenanceRecords, eq(preventiveMaintenances.recordId, maintenanceRecords.id))
      .where(
        and(
          eq(maintenanceRecords.serviceNumberId, serviceId),
          sql`(${preventiveMaintenances.status} <> 'Scheduled' or ${preventiveMaintenances.lastCompletedAt} is not null)`
        )
      );
    if (used > pmCount) throw badRequest(`Preventive ${used} is already under way, so the PM amount can't be lower than ${used}`);
  }
}
