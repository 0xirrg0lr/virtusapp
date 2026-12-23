import { and, asc, desc, eq, gt, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import { customers, db, maintenanceRecords, preventiveMaintenances, products, serviceNumbers, users } from "@/db";
import { formatForEmail } from "@/lib/utils";
import { badRequest, definedFields, notFound, serialize } from "@/server/http";
import { PM_CATEGORIES, PM_DEFAULT_CHECKLIST, PM_FREQUENCY_MONTHS, PM_FREQUENCIES } from "@/shared/constants";
import { nextVisitDate } from "@/shared/pm";
import { serviceStatus, spreadVisitDates } from "@/shared/serviceRules";
import { formatDuration } from "@/shared/sla";
import type { PreventiveItem } from "@/shared/types";
import { pmCompleteSchema, preventiveCreateSchema, preventiveUpdateSchema } from "@/shared/schemas";
import type { z } from "zod";
import { logActivity, notifyByEmail } from "./activities";
import {
  checkCategory,
  customerContact,
  getCommentCounts,
  managerEmails,
  nextFormattedCode,
  nextSequence,
  parseDateOrNull,
  userContact,
} from "./common";
import { moveToRecycleBin } from "./recycleBin";

type CreateInput = z.output<typeof preventiveCreateSchema>;
type UpdateInput = z.output<typeof preventiveUpdateSchema>;
type PmRow = typeof preventiveMaintenances.$inferSelect;
type ServiceRow = typeof serviceNumbers.$inferSelect;
type RecordRow = typeof maintenanceRecords.$inferSelect;

const ENTITY = "preventive" as const;

/**
 * SQL condition: this visit is the one up next on its record (no earlier visit of the record is still
 * open). Later visits wait greyed out: no reminders or overdue alerts until their turn comes.
 */
export const isCurrentVisit = sql`not exists (select 1 from ${preventiveMaintenances} as earlier where earlier.record_id = ${preventiveMaintenances.recordId} and earlier.sequence < ${preventiveMaintenances.sequence} and earlier.status <> 'Completed')`;

/** Preventive k can only be worked on once Preventive k-1 is completed. */
async function assertUnlocked(v: { recordId: number | null; sequence: number | null }): Promise<void> {
  if (!v.recordId || !v.sequence || v.sequence <= 1) return;
  const [previous] = await db
    .select({ status: preventiveMaintenances.status })
    .from(preventiveMaintenances)
    .where(and(eq(preventiveMaintenances.recordId, v.recordId), eq(preventiveMaintenances.sequence, v.sequence - 1)))
    .limit(1);
  if (!previous || previous.status !== "Completed") {
    throw badRequest(`Preventive ${v.sequence} is locked until Preventive ${v.sequence - 1} is completed`);
  }
}

// ---- Reads -----------------------------------------------------------------

export async function listPreventive(where?: SQL): Promise<PreventiveItem[]> {
  const [rows, commentMap] = await Promise.all([
    db
      .select({
        item: preventiveMaintenances,
        customerName: customers.name,
        customerEmail: customers.contactEmail,
        customerAddress: customers.address,
        productName: products.name,
        serviceCode: serviceNumbers.serviceNumber,
        assigneeName: users.name,
        assigneeJobTitle: users.jobTitle,
        assigneeAvatarColor: users.avatarColor,
      })
      .from(preventiveMaintenances)
      .leftJoin(customers, eq(preventiveMaintenances.customerId, customers.id))
      .leftJoin(products, eq(preventiveMaintenances.productId, products.id))
      .leftJoin(serviceNumbers, eq(preventiveMaintenances.serviceNumberId, serviceNumbers.id))
      .leftJoin(users, eq(preventiveMaintenances.assigneeId, users.id))
      .where(where)
      .orderBy(desc(preventiveMaintenances.createdAt)),
    getCommentCounts(ENTITY),
  ]);
  return rows.map(({ item, ...refs }) => serialize({ ...item, ...refs, commentCount: commentMap.get(item.id) ?? 0 }));
}

async function getPlan(id: number): Promise<PmRow> {
  const [row] = await db.select().from(preventiveMaintenances).where(eq(preventiveMaintenances.id, id)).limit(1);
  if (!row) throw notFound();
  return row;
}

const checklistProgress = (p: PmRow) => `${p.checklist.filter((c) => c.done).length}/${p.checklist.length} checks done`;

// ---- Create / update / delete ---------------------------------------------------

/** Insert a stand-alone visit and record + announce it ("schedule next" for visits made before records existed). */
async function insertPlan(d: CreateInput, actorId: number, note?: string): Promise<PmRow> {
  checkCategory(PM_CATEGORIES, d.category, d.subcategory);

  const seq = await nextSequence(preventiveMaintenances.id);
  const [created] = await db
    .insert(preventiveMaintenances)
    .values({
      id: seq,
      planCode: nextFormattedCode("PM", seq),
      title: d.title,
      description: d.description,
      frequency: d.frequency,
      status: d.status,
      category: d.category,
      subcategory: d.subcategory,
      scheduledDate: parseDateOrNull(d.scheduledDate) ?? new Date(),
      lastCompletedAt: d.status === "Completed" ? new Date() : null,
      completionNotes: d.completionNotes ?? null,
      checklist: d.checklist,
      customerId: d.customerId ?? null,
      serviceNumberId: d.serviceNumberId ?? null,
      productId: d.productId ?? null,
      assigneeId: d.assigneeId ?? actorId,
    })
    .returning();

  const code = created.planCode;
  await logActivity({
    entityType: ENTITY,
    entityId: created.id,
    type: "Update",
    category: "Visit Scheduled",
    subject: `${code} scheduled for ${formatForEmail(created.scheduledDate)} (${created.frequency})`,
    body: [note, `${created.category} / ${created.subcategory}`, created.description].filter(Boolean).join("\n\n"),
    actorId,
  });
  const assignee = await userContact(created.assigneeId);
  if (assignee) {
    await notifyByEmail({
      entityType: ENTITY,
      entityId: created.id,
      to: [assignee.email],
      subject: `${code} preventive visit assigned to you — ${formatForEmail(created.scheduledDate)}`,
      body: `Hello ${assignee.name},\n\n${code} — ${created.title}\nScheduled: ${formatForEmail(created.scheduledDate)}\nFrequency: ${created.frequency}\nType: ${created.category} / ${created.subcategory}\n\nChecklist:\n${created.checklist.map((c) => `- ${c.label}`).join("\n") || "-"}`,
      actorId,
    });
  }
  return created;
}

// ---- Visits planned from the Service Number ------------------------------------------------

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Closest standard frequency for visits spread `n` times over `from` → `end` (a label only). */
function frequencyLabel(from: Date, end: Date, n: number): string {
  const months = Math.max((end.getTime() - from.getTime()) / (30.44 * 86_400_000), 0) / Math.max(n, 1);
  return PM_FREQUENCIES.reduce((best, f) => (Math.abs(PM_FREQUENCY_MONTHS[f] - months) < Math.abs(PM_FREQUENCY_MONTHS[best] - months) ? f : best), "Quarterly" as string);
}

/**
 * Add visits `firstSequence`.. to a Preventive record on the given dates. Customer, service, product
 * come from the Service Number; the engineer is the record's default. One email tells the engineer
 * the plan (not one per visit).
 */
export async function planVisits(record: RecordRow, service: ServiceRow, dates: Date[], firstSequence: number, total: number, actorId: number): Promise<PmRow[]> {
  const created: PmRow[] = [];
  const stamp = Date.now();
  const frequency = dates.length ? frequencyLabel(dates[0], service.endDate, Math.max(total - firstSequence + 1, 1)) : "Quarterly";
  for (const [i, scheduledDate] of dates.entries()) {
    const sequence = firstSequence + i;
    const seq = await nextSequence(preventiveMaintenances.id);
    const [visit] = await db
      .insert(preventiveMaintenances)
      .values({
        id: seq,
        planCode: nextFormattedCode("PM", seq),
        title: clip(`Preventive ${sequence} — ${service.title}`, 180),
        description: `Preventive visit ${sequence} of ${total} for service number ${service.serviceNumber} (${service.title}).`,
        frequency,
        status: "Scheduled",
        category: "Other",
        subcategory: "General",
        scheduledDate,
        checklist: PM_DEFAULT_CHECKLIST.map((label, n) => ({ id: `chk-${stamp}-${sequence}-${n}`, label, done: false })),
        customerId: service.customerId,
        serviceNumberId: service.id,
        productId: service.productId,
        assigneeId: actorId,
        recordId: record.id,
        sequence,
      })
      .returning();
    await logActivity({
      entityType: ENTITY,
      entityId: visit.id,
      type: "Update",
      category: "Visit Scheduled",
      subject: `${visit.planCode} planned as Preventive ${sequence} of ${total} (${record.recordCode}) for ${formatForEmail(scheduledDate)}`,
      body: `${service.serviceNumber} — ${service.title}`,
      actorId,
    });
    created.push(visit);
  }
  const engineer = await userContact(created[0]?.assigneeId);
  if (engineer && created.length > 0) {
    await notifyByEmail({
      entityType: ENTITY,
      entityId: created[0].id,
      to: [engineer.email],
      subject: `${record.recordCode} preventive visits planned for ${service.serviceNumber}`,
      body: `Hello ${engineer.name},\n\n${record.recordCode} — ${service.title} (${service.serviceNumber})\n\n${created
        .map((v) => `Preventive ${v.sequence}: ${v.planCode} on ${formatForEmail(v.scheduledDate)}`)
        .join("\n")}\n\nEach visit opens once the previous one is completed.`,
      actorId,
    });
  }
  return created;
}

/**
 * Keep a Preventive record's visits in step with the PM amount on its Service Number: add visits
 * (spread from the last planned one, or today, to the End Date) or move untouched trailing visits to the
 * Recycle Bin. Returns notes for the person saving the service.
 */
export async function syncPreventiveVisits(service: ServiceRow, actorId: number): Promise<{ added: PmRow[]; notes: string[] }> {
  const notes: string[] = [];
  const [record] = await db
    .select()
    .from(maintenanceRecords)
    .where(and(eq(maintenanceRecords.serviceNumberId, service.id), eq(maintenanceRecords.kind, "preventive")))
    .limit(1);
  if (!record || serviceStatus(service.endDate) === "Expired") return { added: [], notes };
  const target = service.pmCount ?? 0;
  const visits = await db.select().from(preventiveMaintenances).where(eq(preventiveMaintenances.recordId, record.id)).orderBy(asc(preventiveMaintenances.sequence));
  const planned = Math.max(0, ...visits.map((v) => v.sequence ?? 0));

  if (target > planned) {
    const last = visits.at(-1)?.scheduledDate;
    const from = new Date(Math.max(Date.now(), last?.getTime() ?? 0, service.startDate.getTime()));
    const added = await planVisits(record, service, spreadVisitDates(from, service.endDate, target - planned), planned + 1, target, actorId);
    return { added, notes };
  }
  for (const v of [...visits].reverse()) {
    if ((v.sequence ?? 0) <= target) break;
    if (v.status !== "Scheduled" || v.lastCompletedAt) {
      notes.push(`${v.planCode} (Preventive ${v.sequence}) is already under way and was kept.`);
      continue;
    }
    await moveToRecycleBin("preventive", v.id, actorId);
    notes.push(`${v.planCode} (Preventive ${v.sequence}) was removed (moved to the Recycle Bin) because the PM amount is now ${target}.`);
  }
  return { added: [], notes };
}

export async function updatePreventive(id: number, d: UpdateInput, actorId: number) {
  const before = await getPlan(id);
  await assertUnlocked(before);
  if (d.category !== undefined || d.subcategory !== undefined) {
    checkCategory(PM_CATEGORIES, d.category ?? before.category, d.subcategory ?? before.subcategory);
  }
  if (d.status === "Completed" && before.status !== "Completed") {
    throw badRequest("Use Complete to finish a visit (it records the completion report)");
  }

  const rescheduled = d.scheduledDate !== undefined ? parseDateOrNull(d.scheduledDate) : null;
  const patch = {
    updatedAt: new Date(),
    ...definedFields(d, [
      "title",
      "description",
      "frequency",
      "category",
      "subcategory",
      "completionNotes",
      "checklist",
      "assigneeId",
    ] as const),
    ...(d.status !== undefined && d.status !== before.status && { status: d.status }),
    // A new date re-arms the reminder and overdue alerts.
    ...(rescheduled &&
      rescheduled.getTime() !== before.scheduledDate.getTime() && {
        scheduledDate: rescheduled,
        reminderSentAt: null,
        overdueNotifiedAt: null,
      }),
  };
  const [updated] = await db.update(preventiveMaintenances).set(patch).where(eq(preventiveMaintenances.id, id)).returning();
  if (!updated) throw notFound();
  await recordChanges(before, updated, actorId);
  return serialize(updated);
}

async function recordChanges(before: PmRow, after: PmRow, actorId: number) {
  const code = after.planCode;
  const base = { entityType: ENTITY, entityId: after.id, actorId };
  const assignee = await userContact(after.assigneeId);

  if (before.status !== after.status) {
    await logActivity({ ...base, type: "Update", category: "Status Change", subject: `${code} - Status changed: ${before.status} → ${after.status}` });
  }
  if (before.scheduledDate.getTime() !== after.scheduledDate.getTime()) {
    await logActivity({
      ...base,
      type: "Update",
      category: "Rescheduled",
      subject: `${code} rescheduled: ${formatForEmail(before.scheduledDate)} → ${formatForEmail(after.scheduledDate)}`,
    });
    if (assignee) {
      await notifyByEmail({
        ...base,
        to: [assignee.email],
        subject: `${code} rescheduled to ${formatForEmail(after.scheduledDate)}`,
        body: `${code} — ${after.title}\nNew date: ${formatForEmail(after.scheduledDate)} (was ${formatForEmail(before.scheduledDate)})`,
      });
    }
  }
  if (before.category !== after.category || before.subcategory !== after.subcategory) {
    await logActivity({
      ...base,
      type: "Update",
      category: "Category Change",
      subject: `${code} - Type: ${before.category} / ${before.subcategory} → ${after.category} / ${after.subcategory}`,
    });
  }
  if (before.assigneeId !== after.assigneeId) {
    await logActivity({ ...base, type: "Update", category: "Assignment", subject: `${code} is assigned to ${assignee?.name ?? "nobody"}` });
    if (assignee) {
      await notifyByEmail({
        ...base,
        to: [assignee.email],
        subject: `${code} preventive visit assigned to you — ${formatForEmail(after.scheduledDate)}`,
        body: `Hello ${assignee.name},\n\n${code} — ${after.title}\nScheduled: ${formatForEmail(after.scheduledDate)}\nStatus: ${after.status}`,
      });
    }
  }
}

/** Moves the record to the Recycle Bin (restorable for RECYCLE_BIN_DAYS). */
export async function deletePreventive(id: number, actorId: number | null = null): Promise<void> {
  const visit = await getPlan(id);
  if (visit.recordId) {
    throw badRequest("Visits follow the PM amount on the Service Number: change the amount there to remove visits");
  }
  await moveToRecycleBin("preventive", id, actorId);
}

// ---- Lifecycle: Complete (+ schedule next visit) ------------------------------------

export async function completePreventive(id: number, d: z.output<typeof pmCompleteSchema>, actorId: number) {
  const before = await getPlan(id);
  await assertUnlocked(before);
  if (before.status === "Completed") throw badRequest(`${before.planCode} is already completed`);

  const cust = d.notifyCustomer ? await customerContact(before.customerId) : null;
  if (d.notifyCustomer && !cust) throw badRequest("This plan has no customer contact email to notify");
  // Visits of a record are all planned up front, so "schedule next" only applies to stand-alone visits.
  const nextDate =
    d.scheduleNext && !before.recordId ? parseDateOrNull(d.nextScheduledDate) ?? nextVisitDate(before.scheduledDate, before.frequency) : null;

  const now = new Date();
  const [after] = await db
    .update(preventiveMaintenances)
    .set({ status: "Completed", lastCompletedAt: now, completionNotes: d.completionNotes, updatedAt: now })
    .where(eq(preventiveMaintenances.id, id))
    .returning();

  const code = after.planCode;
  const base = { entityType: ENTITY, entityId: id, actorId };
  const openChecks = after.checklist.filter((c) => !c.done).map((c) => c.label);
  await logActivity({
    ...base,
    type: "Update",
    category: "Completed",
    subject: `${code} completed (${checklistProgress(after)})`,
    body: [d.completionNotes, openChecks.length ? `Not done: ${openChecks.join(", ")}` : ""].filter(Boolean).join("\n\n"),
  });

  if (cust) {
    await notifyByEmail({
      ...base,
      to: [cust.email],
      subject: `Preventive maintenance report ${code} — ${after.title}`,
      body: [
        `Dear ${cust.contactName || cust.name},`,
        "",
        `We completed the scheduled preventive maintenance "${after.title}" (${code}) on ${formatForEmail(now)}.`,
        "",
        "Checklist:",
        ...after.checklist.map((c) => `- [${c.done ? "x" : " "}] ${c.label}`),
        "",
        "Findings & actions:",
        d.completionNotes,
        ...(nextDate ? ["", `Next visit: ${formatForEmail(nextDate)}`] : []),
        "",
        "Regards,",
        "Virtus Management Service Team",
      ].join("\n"),
    });
  }

  let next: PmRow | null = null;
  if (nextDate) {
    next = await insertPlan(
      {
        title: after.title,
        description: after.description,
        frequency: after.frequency as CreateInput["frequency"],
        status: "Scheduled",
        scheduledDate: nextDate.toISOString(),
        category: after.category,
        subcategory: after.subcategory,
        completionNotes: null,
        checklist: after.checklist.map((c) => ({ ...c, done: false })),
        customerId: after.customerId,
        serviceNumberId: after.serviceNumberId,
        productId: after.productId,
        assigneeId: after.assigneeId,
      },
      actorId,
      `Next ${after.frequency.toLowerCase()} visit after ${code}.`
    );
    await logActivity({ ...base, type: "Update", category: "Next Visit", subject: `Next visit ${next.planCode} scheduled for ${formatForEmail(next.scheduledDate)}` });
  }
  return { item: serialize(after), next: next ? serialize(next) : null };
}


// ---- Schedule monitoring --------------------------------------------------------

/**
 * 1. Remind the engineer about visits in the next 24 hours.
 * 2. Alert the engineer and managers when a visit's day has passed without completion.
 * Each visit is alerted once per scheduled date.
 */
export async function runPmChecks(): Promise<{ reminded: number; overdue: number }> {
  const now = new Date();
  const in24h = new Date(now.getTime() + 24 * 3_600_000);
  const overdueBefore = new Date(now.getTime() - 24 * 3_600_000);

  const [toRemind, toAlert] = await Promise.all([
    db
      .select()
      .from(preventiveMaintenances)
      .where(
        and(
          ne(preventiveMaintenances.status, "Completed"),
          isNull(preventiveMaintenances.reminderSentAt),
          gt(preventiveMaintenances.scheduledDate, now),
          lte(preventiveMaintenances.scheduledDate, in24h),
          isCurrentVisit
        )
      ),
    db
      .select()
      .from(preventiveMaintenances)
      .where(
        and(
          ne(preventiveMaintenances.status, "Completed"),
          isNull(preventiveMaintenances.overdueNotifiedAt),
          lte(preventiveMaintenances.scheduledDate, overdueBefore),
          isCurrentVisit
        )
      ),
  ]);
  if (toRemind.length === 0 && toAlert.length === 0) return { reminded: 0, overdue: 0 };

  let reminded = 0;
  for (const p of toRemind) {
    const [claimed] = await db
      .update(preventiveMaintenances)
      .set({ reminderSentAt: now })
      .where(and(eq(preventiveMaintenances.id, p.id), isNull(preventiveMaintenances.reminderSentAt)))
      .returning({ id: preventiveMaintenances.id });
    if (!claimed) continue;
    reminded += 1;
    const assignee = await userContact(p.assigneeId);
    if (!assignee) continue;
    await notifyByEmail({
      entityType: ENTITY,
      entityId: p.id,
      to: [assignee.email],
      subject: `Reminder: ${p.planCode} preventive visit ${formatForEmail(p.scheduledDate)}`,
      body: `${p.planCode} — ${p.title}\nScheduled: ${formatForEmail(p.scheduledDate)}\n\nChecklist:\n${p.checklist.map((c) => `- ${c.label}`).join("\n") || "-"}`,
    });
  }

  const managers = toAlert.length ? await managerEmails() : [];
  let overdue = 0;
  for (const p of toAlert) {
    const [claimed] = await db
      .update(preventiveMaintenances)
      .set({ overdueNotifiedAt: now })
      .where(and(eq(preventiveMaintenances.id, p.id), isNull(preventiveMaintenances.overdueNotifiedAt)))
      .returning({ id: preventiveMaintenances.id });
    if (!claimed) continue;
    overdue += 1;
    const assignee = await userContact(p.assigneeId);
    const late = formatDuration((now.getTime() - p.scheduledDate.getTime()) / 60_000);
    await logActivity({ entityType: ENTITY, entityId: p.id, type: "Update", category: "Overdue", subject: `${p.planCode} is overdue (scheduled ${late} ago)` });
    await notifyByEmail({
      entityType: ENTITY,
      entityId: p.id,
      to: [...new Set([...(assignee ? [assignee.email] : []), ...managers])],
      subject: `OVERDUE: ${p.planCode} ${p.title}`,
      body: `${p.planCode} was scheduled for ${formatForEmail(p.scheduledDate)} and is not completed.\nStatus: ${p.status}\nOwner: ${assignee?.name ?? "Unassigned"}`,
    });
  }
  return { reminded, overdue };
}
