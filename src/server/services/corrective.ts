import { and, desc, eq, gt, isNotNull, isNull, lte, ne, notInArray, sql, type SQL } from "drizzle-orm";
import {
  businessPartners,
  correctiveMaintenances,
  customers,
  db,
  maintenanceRecords,
  products,
  serviceNumbers,
  users,
} from "@/db";
import { ApiError, badRequest, definedFields, notFound, serialize } from "@/server/http";
import type { CorrectiveItem } from "@/shared/types";
import { closeSchema, correctiveCreateSchema, correctiveTicketsSchema, correctiveUpdateSchema, reopenSchema, resolveSchema } from "@/shared/schemas";
import { CM_CATEGORIES, CORRECTIVE_DONE_STAGES, isCorrectiveDone, isUnlimitedCm } from "@/shared/constants";
import { defaultSlaDue, formatDuration } from "@/shared/sla";
import { formatForEmail } from "@/lib/utils";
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
import { getOpsPreferences } from "./settings";
import { moveToRecycleBin } from "./recycleBin";

type CreateInput = z.output<typeof correctiveCreateSchema>;
type UpdateInput = z.output<typeof correctiveUpdateSchema>;
type CorrectiveRow = typeof correctiveMaintenances.$inferSelect;

const ENTITY = "corrective" as const;
const DONE = [...CORRECTIVE_DONE_STAGES];

// ---- Reads -----------------------------------------------------------------

export async function listCorrective(where?: SQL): Promise<CorrectiveItem[]> {
  const [rows, commentMap] = await Promise.all([
    db
      .select({
        item: correctiveMaintenances,
        customerName: customers.name,
        customerEmail: customers.contactEmail,
        customerAddress: customers.address,
        partnerName: businessPartners.name,
        productName: products.name,
        serviceCode: serviceNumbers.serviceNumber,
        assigneeName: users.name,
        assigneeJobTitle: users.jobTitle,
        assigneeAvatarColor: users.avatarColor,
      })
      .from(correctiveMaintenances)
      .leftJoin(customers, eq(correctiveMaintenances.customerId, customers.id))
      .leftJoin(businessPartners, eq(correctiveMaintenances.partnerId, businessPartners.id))
      .leftJoin(products, eq(correctiveMaintenances.productId, products.id))
      .leftJoin(serviceNumbers, eq(correctiveMaintenances.serviceNumberId, serviceNumbers.id))
      .leftJoin(users, eq(correctiveMaintenances.assigneeId, users.id))
      .where(where)
      .orderBy(desc(correctiveMaintenances.createdAt)),
    getCommentCounts(ENTITY),
  ]);
  return rows.map(({ item, ...refs }) => serialize({ ...item, ...refs, commentCount: commentMap.get(item.id) ?? 0 }));
}

export async function getTicket(id: number): Promise<CorrectiveRow> {
  const [row] = await db.select().from(correctiveMaintenances).where(eq(correctiveMaintenances.id, id)).limit(1);
  if (!row) throw notFound();
  return row;
}

/** "CM 3" or "CM 3–4" when the problem used two tickets. */
export function tabLabel(sequence: number | null, ticketsUsed: number | null): string {
  const n = Math.max(1, ticketsUsed ?? 1);
  return sequence ? (n > 1 ? `CM ${sequence}–${sequence + n - 1}` : `CM ${sequence}`) : "CM";
}

// ---- Validation --------------------------------------------------------------

function requireResolution(status: string | undefined, detail: string | null | undefined) {
  if (status && isCorrectiveDone(status) && !detail?.trim()) {
    throw badRequest("Resolution detail is required to resolve or close a ticket");
  }
}

const lastTab = sql<number>`${correctiveMaintenances.sequence} + coalesce(${correctiveMaintenances.ticketsUsed}, 1) - 1`;

/** The ticket filling tab `sequence` on a record (its own tab, or a later one it also uses), if any. */
/** A closed ticket is final: no edits, ticket-count changes, reopening, deleting or report changes. */
export function assertNotClosed(ticket: { status: string; ticketCode: string }, what = "changed"): void {
  if (ticket.status === "Closed") throw badRequest(`${ticket.ticketCode} is closed, so it can't be ${what}`);
}

async function ticketCovering(recordId: number, sequence: number) {
  const [row] = await db
    .select()
    .from(correctiveMaintenances)
    .where(and(eq(correctiveMaintenances.recordId, recordId), lte(correctiveMaintenances.sequence, sequence), sql`${lastTab} >= ${sequence}`))
    .orderBy(desc(correctiveMaintenances.sequence))
    .limit(1);
  return row ?? null;
}

/** CM k can only be worked on once the ticket on tab k-1 is resolved or closed. */
export async function assertUnlocked(recordId: number | null, sequence: number | null): Promise<void> {
  if (!recordId || !sequence || sequence <= 1) return;
  const previous = await ticketCovering(recordId, sequence - 1);
  if (!previous || !isCorrectiveDone(previous.status)) {
    throw badRequest(`CM ${sequence} is locked until CM ${sequence - 1} is resolved or closed`);
  }
}

/** The Corrective record and its service, for the CM amount checks. */
async function correctiveRecord(recordId: number) {
  const [found] = await db
    .select({ record: maintenanceRecords, service: serviceNumbers })
    .from(maintenanceRecords)
    .innerJoin(serviceNumbers, eq(maintenanceRecords.serviceNumberId, serviceNumbers.id))
    .where(and(eq(maintenanceRecords.id, recordId), eq(maintenanceRecords.kind, "corrective")))
    .limit(1);
  if (!found) throw badRequest("Corrective record not found");
  return found;
}

/**
 * Tabs first..last must be within the CM amount (no limit with CM Option Unlimited) and not used by
 * another ticket of the record.
 */
async function checkTabsFree(
  service: typeof serviceNumbers.$inferSelect,
  recordId: number,
  first: number,
  last: number,
  exceptTicketId?: number
): Promise<void> {
  if (!isUnlimitedCm(service.cmOption)) {
    const quota = service.cmCount ?? 0;
    if (first > quota) {
      throw badRequest(
        `${service.serviceNumber} allows ${quota} corrective ticket${quota === 1 ? "" : "s"}. Raise the CM amount on the Service Number to log CM ${first}.`
      );
    }
    if (last > quota) {
      const left = quota - first + 1;
      throw badRequest(`Only ${left} CM ticket${left === 1 ? " is" : "s are"} available from CM ${first} (the CM amount on ${service.serviceNumber} is ${quota}).`);
    }
  }
  const [taken] = await db
    .select({ ticketCode: correctiveMaintenances.ticketCode, sequence: correctiveMaintenances.sequence })
    .from(correctiveMaintenances)
    .where(
      and(
        eq(correctiveMaintenances.recordId, recordId),
        lte(correctiveMaintenances.sequence, last),
        sql`${lastTab} >= ${first}`,
        exceptTicketId === undefined ? undefined : ne(correctiveMaintenances.id, exceptTicketId)
      )
    )
    .limit(1);
  if (taken) throw new ApiError(409, `CM ${Math.max(first, taken.sequence ?? first)} is already used by ${taken.ticketCode}`);
}

// ---- Create / update / delete ---------------------------------------------------

/**
 * Log the ticket of tab `sequence` on a Corrective record. Customer, service and product come from the
 * record's Service Number. The problem uses `ticketsUsed` of the service's CM tickets, so it fills tabs
 * sequence .. sequence + ticketsUsed - 1: they must all be free, within the CM amount, and unlocked.
 */
export async function createCorrective(d: CreateInput, actorId: number) {
  requireResolution(d.status, d.resolutionDetail);
  checkCategory(CM_CATEGORIES, d.category, d.subcategory);

  const { record, service } = await correctiveRecord(d.recordId);
  await checkTabsFree(service, record.id, d.sequence, d.sequence + d.ticketsUsed - 1);
  await assertUnlocked(record.id, d.sequence);

  const now = new Date();
  const seq = await nextSequence(correctiveMaintenances.id);
  const [created] = await db
    .insert(correctiveMaintenances)
    .values({
      id: seq,
      ticketCode: nextFormattedCode("CM", seq),
      title: d.title,
      description: d.description,
      severity: d.severity,
      status: d.status,
      category: d.category,
      subcategory: d.subcategory,
      source: d.source,
      rootCause: d.rootCause ?? null,
      resolutionDetail: d.resolutionDetail ?? null,
      // No target given → default SLA from priority (Critical 4h, High 8h, ...).
      dueDate: parseDateOrNull(d.dueDate) ?? defaultSlaDue(d.severity, now),
      resolvedAt: isCorrectiveDone(d.status) ? now : null,
      closedAt: d.status === "Closed" ? now : null,
      customerId: service.customerId,
      partnerId: d.partnerId !== undefined ? d.partnerId : service.partnerId,
      serviceNumberId: service.id,
      productId: service.productId,
      // Engineer: the one chosen, else the person logging the ticket.
      assigneeId: d.assigneeId ?? actorId,
      recordId: record.id,
      sequence: d.sequence,
      ticketsUsed: d.ticketsUsed,
      ticketsReason: d.ticketsReason,
    })
    .returning()
    .catch((err) => {
      const e = err as { code?: string; cause?: { code?: string } };
      if ((e?.code ?? e?.cause?.code) === "23505") throw new ApiError(409, `CM ${d.sequence} was just logged by someone else`);
      throw err;
    });

  const code = created.ticketCode;
  await logActivity({
    entityType: ENTITY,
    entityId: created.id,
    type: "Update",
    category: "Ticket Logged",
    subject: `${code} has been logged as ${tabLabel(d.sequence, d.ticketsUsed)} of ${record.recordCode} (${created.severity}, via ${created.source})`,
    body: `${service.serviceNumber} · ${created.category} / ${created.subcategory}\nCM tickets used: ${d.ticketsUsed} — ${d.ticketsReason}\n\n${created.description}`,
    actorId,
  });
  const assignee = await userContact(created.assigneeId);
  if (assignee) {
    await notifyByEmail({
      entityType: ENTITY,
      entityId: created.id,
      to: [assignee.email],
      subject: `${code} has been logged and assigned to you`,
      body: `Hello ${assignee.name},\n\n${code} — ${created.title}\nPriority: ${created.severity}\nCategory: ${created.category} / ${created.subcategory}\nSLA target: ${formatForEmail(created.dueDate)}\n\n${created.description}`,
      actorId,
    });
  }
  return serialize(created);
}

export async function updateCorrective(id: number, d: UpdateInput, actorId: number) {
  const before = await getTicket(id);
  assertNotClosed(before);
  await assertUnlocked(before.recordId, before.sequence);
  requireResolution(d.status, d.resolutionDetail ?? before.resolutionDetail);
  if (d.category !== undefined || d.subcategory !== undefined) {
    checkCategory(CM_CATEGORIES, d.category ?? before.category, d.subcategory ?? before.subcategory);
  }

  const statusChanged = d.status !== undefined && d.status !== before.status;
  const now = new Date();
  const patch = {
    updatedAt: now,
    ...definedFields(d, [
      "title",
      "description",
      "severity",
      "category",
      "subcategory",
      "source",
      "rootCause",
      "resolutionDetail",
      "partnerId",
      "assigneeId",
    ] as const),
    ...(statusChanged && {
      status: d.status,
      resolvedAt: isCorrectiveDone(d.status!) ? before.resolvedAt ?? now : null,
      closedAt: d.status === "Closed" ? now : null,
    }),
    ...(d.dueDate !== undefined && { dueDate: parseDateOrNull(d.dueDate), slaBreachNotifiedAt: null }),
  };
  const [updated] = await db.update(correctiveMaintenances).set(patch).where(eq(correctiveMaintenances.id, id)).returning();
  if (!updated) throw notFound();

  await recordChanges(before, updated, actorId);
  return serialize(updated);
}

/**
 * Update Ticket: change how many CM tickets a logged problem uses (e.g. 1 → 2 when it turns out to need
 * a second repair). More tickets take the free tabs right after it, within the CM amount. Fewer is only
 * possible while no ticket comes after it, so the tabs stay in order.
 */
export async function updateTicketsUsed(id: number, d: z.output<typeof correctiveTicketsSchema>, actorId: number) {
  const before = await getTicket(id);
  assertNotClosed(before);
  if (!before.recordId || !before.sequence) throw badRequest(`${before.ticketCode} is not on a Corrective record`);
  await assertUnlocked(before.recordId, before.sequence);
  const was = Math.max(1, before.ticketsUsed ?? 1);
  const { service } = await correctiveRecord(before.recordId);

  if (d.ticketsUsed < was) {
    const [later] = await db
      .select({ ticketCode: correctiveMaintenances.ticketCode, sequence: correctiveMaintenances.sequence })
      .from(correctiveMaintenances)
      .where(and(eq(correctiveMaintenances.recordId, before.recordId), gt(correctiveMaintenances.sequence, before.sequence)))
      .orderBy(correctiveMaintenances.sequence)
      .limit(1);
    if (later) {
      throw badRequest(`${later.ticketCode} (CM ${later.sequence}) comes after this ticket, so it can't use fewer tickets: CM tabs stay in order`);
    }
  }
  if (d.ticketsUsed > was) {
    await checkTabsFree(service, before.recordId, before.sequence, before.sequence + d.ticketsUsed - 1, before.id);
  }

  const [updated] = await db
    .update(correctiveMaintenances)
    .set({ ticketsUsed: d.ticketsUsed, ticketsReason: d.ticketsReason, updatedAt: new Date() })
    .where(eq(correctiveMaintenances.id, id))
    .returning();
  if (!updated) throw notFound();

  await logActivity({
    entityType: ENTITY,
    entityId: id,
    type: "Update",
    category: "Tickets Used",
    subject:
      d.ticketsUsed === was
        ? `${updated.ticketCode} - Reason for the ${was} CM ticket${was === 1 ? "" : "s"} used updated`
        : `${updated.ticketCode} - CM tickets used: ${was} → ${d.ticketsUsed} (${tabLabel(before.sequence, d.ticketsUsed)})`,
    body: d.ticketsReason,
    actorId,
  });
  return serialize(updated);
}

/** Activity History + notification emails for meaningful changes made in the edit form. */
async function recordChanges(before: CorrectiveRow, after: CorrectiveRow, actorId: number) {
  const code = after.ticketCode;
  const base = { entityType: ENTITY, entityId: after.id, actorId };
  const assignee = await userContact(after.assigneeId);

  if (before.status !== after.status) {
    await logActivity({
      ...base,
      type: "Update",
      category: after.status === "Resolved" ? "Resolution" : after.status === "Closed" ? "Closed" : "Status Change",
      subject: `${code} - Status changed: ${before.status} → ${after.status}`,
      body: after.status === "Resolved" ? after.resolutionDetail ?? "" : "",
    });
  }

  if (before.severity !== after.severity) {
    await logActivity({ ...base, type: "Update", category: "Priority Change", subject: `${code} - Priority changed: ${before.severity} → ${after.severity}` });
    if (assignee) {
      await notifyByEmail({
        ...base,
        to: [assignee.email],
        subject: `${code} - Priority Changed`,
        body: `${code} — ${after.title}\nPriority changed from ${before.severity} to ${after.severity}.`,
      });
    }
  }

  if (before.category !== after.category || before.subcategory !== after.subcategory) {
    await logActivity({
      ...base,
      type: "Update",
      category: "Category Change",
      subject: `${code} - Category: ${before.category} / ${before.subcategory} → ${after.category} / ${after.subcategory}`,
    });
  }

  if (before.assigneeId !== after.assigneeId) {
    await logActivity({ ...base, type: "Update", category: "Assignment", subject: `${code} is assigned to ${assignee?.name ?? "nobody"}` });
    if (assignee) {
      await notifyByEmail({
        ...base,
        to: [assignee.email],
        subject: `${code} is assigned to you`,
        body: `Hello ${assignee.name},\n\n${code} — ${after.title}\nPriority: ${after.severity}\nStatus: ${after.status}`,
      });
    }
  }
}

/** Moves the record to the Recycle Bin (restorable for RECYCLE_BIN_DAYS). */
export async function deleteCorrective(id: number, actorId: number | null = null): Promise<void> {
  const ticket = await getTicket(id);
  assertNotClosed(ticket, "deleted");
  if (ticket.recordId && ticket.sequence) {
    // Tabs stay in order: tickets are removed from the last one back.
    const [later] = await db
      .select({ sequence: correctiveMaintenances.sequence })
      .from(correctiveMaintenances)
      .where(and(eq(correctiveMaintenances.recordId, ticket.recordId), gt(correctiveMaintenances.sequence, ticket.sequence)))
      .limit(1);
    if (later) throw badRequest(`Delete CM ${later.sequence} first: tickets are removed from the last one back`);
  }
  await moveToRecycleBin("corrective", id, actorId);
}

// ---- Lifecycle actions: Resolve → Close, or Reopen ---------------------------------

/**
 * Resolve a ticket. From the CM report, `report` carries the generated PDF: it is attached to the
 * customer's email.
 */
export async function resolveCorrective(
  id: number,
  d: z.output<typeof resolveSchema>,
  actorId: number,
  report?: { fileName: string; pdf: Buffer }
) {
  const before = await getTicket(id);
  await assertUnlocked(before.recordId, before.sequence);
  if (isCorrectiveDone(before.status)) throw badRequest(`${before.ticketCode} is already ${before.status.toLowerCase()}`);

  // Check the customer can be notified before changing anything.
  const cust = d.notifyCustomer ? await customerContact(before.customerId) : null;
  if (d.notifyCustomer && !cust?.email) throw badRequest("This ticket has no customer contact email to notify");

  const now = new Date();
  const [after] = await db
    .update(correctiveMaintenances)
    .set({ status: "Resolved", resolutionDetail: d.resolutionDetail, resolvedAt: now, updatedAt: now })
    .where(eq(correctiveMaintenances.id, id))
    .returning();

  const code = after.ticketCode;
  const base = { entityType: ENTITY, entityId: id, actorId };
  await logActivity({ ...base, type: "Update", category: "Resolution", subject: `${code} has been resolved`, body: d.resolutionDetail });

  const assignee = await userContact(after.assigneeId);
  if (assignee) {
    await notifyByEmail({
      ...base,
      to: [assignee.email],
      subject: `${code} has been resolved`,
      body: `${code} — ${after.title}\n\nResolution detail:\n${d.resolutionDetail}`,
    });
  }

  if (d.notifyCustomer && cust?.email) {
    await notifyByEmail({
      ...base,
      to: [cust.email],
      subject: `Your incident ${code} has been resolved`,
      body: [
        `Dear ${cust.contactName || cust.name},`,
        "",
        `Your incident ${code} — "${after.title}" has been resolved.`,
        "",
        "Resolution:",
        d.resolutionDetail,
        "",
        ...(report ? [`The Corrective Maintenance report is attached (${report.fileName}).`, ""] : []),
        "If the issue persists, simply reply to this email or contact the Virtus Management Service Team and we will reopen the ticket.",
        "",
        "Regards,",
        "Virtus Management Service Team",
      ].join("\n"),
      attachments: report ? [{ filename: report.fileName, content: report.pdf, contentType: "application/pdf" }] : undefined,
    });
  }
  return serialize(after);
}

export async function closeCorrective(id: number, d: z.output<typeof closeSchema>, actorId: number) {
  const before = await getTicket(id);
  await assertUnlocked(before.recordId, before.sequence);
  if (before.status !== "Resolved") throw badRequest("Only resolved tickets can be closed (resolve it first)");
  const now = new Date();
  const [after] = await db
    .update(correctiveMaintenances)
    .set({ status: "Closed", closedAt: now, updatedAt: now })
    .where(eq(correctiveMaintenances.id, id))
    .returning();
  await logActivity({
    entityType: ENTITY,
    entityId: id,
    type: "Update",
    category: "Closed",
    subject: `${after.ticketCode} has been closed`,
    body: d.note || "Customer confirmed the resolution.",
    actorId,
  });
  return serialize(after);
}

export async function reopenCorrective(id: number, d: z.output<typeof reopenSchema>, actorId: number) {
  const before = await getTicket(id);
  assertNotClosed(before, "reopened");
  await assertUnlocked(before.recordId, before.sequence);
  if (before.status !== "Resolved") throw badRequest(`${before.ticketCode} is not resolved`);
  const now = new Date();
  const [after] = await db
    .update(correctiveMaintenances)
    .set({
      status: "Diagnosing",
      resolvedAt: null,
      closedAt: null,
      reopenCount: before.reopenCount + 1,
      // A reopened ticket gets a fresh SLA window and can be escalated again.
      dueDate: defaultSlaDue(before.severity, now),
      escalatedAt: null,
      slaBreachNotifiedAt: null,
      updatedAt: now,
    })
    .where(eq(correctiveMaintenances.id, id))
    .returning();

  const base = { entityType: ENTITY, entityId: id, actorId };
  await logActivity({
    ...base,
    type: "Update",
    category: "Reopened",
    subject: `${after.ticketCode} has been reopened (${after.reopenCount}x)`,
    body: d.reason,
  });
  const assignee = await userContact(after.assigneeId);
  if (assignee) {
    await notifyByEmail({
      ...base,
      to: [assignee.email],
      subject: `${after.ticketCode} has been reopened`,
      body: `${after.ticketCode} — ${after.title}\n\nReason:\n${d.reason}`,
    });
  }
  return serialize(after);
}

// ---- SLA monitoring (run by cron / scheduler / opportunistically) ------------------

/**
 * 1. Escalate Critical tickets open longer than the "auto-escalate" minutes in Settings.
 * 2. Alert on tickets past their SLA target.
 * Each ticket is alerted once (escalatedAt / slaBreachNotifiedAt).
 */
export async function runSlaChecks(): Promise<{ escalated: number; breached: number }> {
  const now = new Date();
  const { autoEscalateCriticalMinutes } = await getOpsPreferences();
  const escalateBefore = new Date(now.getTime() - autoEscalateCriticalMinutes * 60_000);

  const [toEscalate, toBreach] = await Promise.all([
    db
      .select()
      .from(correctiveMaintenances)
      .where(
        and(
          eq(correctiveMaintenances.severity, "Critical"),
          notInArray(correctiveMaintenances.status, DONE),
          isNull(correctiveMaintenances.escalatedAt),
          lte(correctiveMaintenances.createdAt, escalateBefore)
        )
      ),
    db
      .select()
      .from(correctiveMaintenances)
      .where(
        and(
          notInArray(correctiveMaintenances.status, DONE),
          isNotNull(correctiveMaintenances.dueDate),
          lte(correctiveMaintenances.dueDate, now),
          isNull(correctiveMaintenances.slaBreachNotifiedAt)
        )
      ),
  ]);
  if (toEscalate.length === 0 && toBreach.length === 0) return { escalated: 0, breached: 0 };

  const managers = await managerEmails();

  for (const t of toEscalate) {
    // Claim first so parallel runs don't double-send.
    const [claimed] = await db
      .update(correctiveMaintenances)
      .set({ escalatedAt: now })
      .where(and(eq(correctiveMaintenances.id, t.id), isNull(correctiveMaintenances.escalatedAt)))
      .returning({ id: correctiveMaintenances.id });
    if (!claimed) continue;
    const assignee = await userContact(t.assigneeId);
    const openFor = formatDuration((now.getTime() - t.createdAt.getTime()) / 60_000);
    await logActivity({ entityType: ENTITY, entityId: t.id, type: "Update", category: "Escalation", subject: `${t.ticketCode} escalated — Critical open for ${openFor}` });
    await notifyByEmail({
      entityType: ENTITY,
      entityId: t.id,
      to: [...new Set([...managers, ...(assignee ? [assignee.email] : [])])],
      subject: `ESCALATION: ${t.ticketCode} Critical incident open for ${openFor}`,
      body: `${t.ticketCode} — ${t.title}\nStatus: ${t.status}\nOwner: ${assignee?.name ?? "Unassigned"}\n\nThis Critical incident has been open longer than ${autoEscalateCriticalMinutes} minutes.`,
    });
  }

  for (const t of toBreach) {
    const [claimed] = await db
      .update(correctiveMaintenances)
      .set({ slaBreachNotifiedAt: now })
      .where(and(eq(correctiveMaintenances.id, t.id), isNull(correctiveMaintenances.slaBreachNotifiedAt)))
      .returning({ id: correctiveMaintenances.id });
    if (!claimed) continue;
    const assignee = await userContact(t.assigneeId);
    await logActivity({ entityType: ENTITY, entityId: t.id, type: "Update", category: "SLA Breach", subject: `${t.ticketCode} breached its SLA target` });
    await notifyByEmail({
      entityType: ENTITY,
      entityId: t.id,
      to: [...new Set([...(assignee ? [assignee.email] : []), ...managers])],
      subject: `SLA BREACHED: ${t.ticketCode} ${t.title}`,
      body: `${t.ticketCode} passed its SLA target (${formatForEmail(t.dueDate)}).\nPriority: ${t.severity}\nStatus: ${t.status}\nOwner: ${assignee?.name ?? "Unassigned"}`,
    });
  }

  return { escalated: toEscalate.length, breached: toBreach.length };
}
