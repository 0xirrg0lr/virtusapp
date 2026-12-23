// What a service number's Service Type does once it is saved ("auto assign to the menu"):
//
//   Installation → a new Implementation project (Kickoff), led by the service's PIC
//   Preventive   → the service's Preventive record (PMR-…) with its PM-amount visits planned,
//                  spread over the contract: Preventive 1..N
//   Corrective   → the service's Corrective record (CMR-…) with CM-amount tabs; a tab becomes a
//                  ticket only when someone logs it (a ticket is an incident with an SLA clock)
//
// Customer, Partner, Product and PIC come from the service. Only types that were *newly* ticked are
// assigned, and a menu that already has a record for this service is left alone, so saving a service
// again never creates duplicates. This is the service workflow doing its job, so it runs whatever
// other permissions the person saving the service has.
import { eq } from "drizzle-orm";
import { db, implementations, serviceNumbers } from "@/db";
import { IMPLEMENTATION_DEFAULT_MILESTONES, isUnlimitedCm, type ServiceType } from "@/shared/constants";
import { implementationCreateSchema } from "@/shared/schemas";
import { spreadVisitDates } from "@/shared/serviceRules";
import type { ServiceAssignment } from "@/shared/types";
import type { z } from "zod";
import { createImplementation } from "./implementations";
import { ensureRecord } from "./maintenanceRecords";
import { planVisits } from "./preventive";

type ServiceRow = typeof serviceNumbers.$inferSelect;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

function implementationInput(s: ServiceRow, now: Date): z.output<typeof implementationCreateSchema> {
  const stamp = Date.now();
  return {
    title: clip(`Installation — ${s.title}`, 180),
    description: `Installation for service number ${s.serviceNumber} (${s.title}). Added automatically from the service number.`,
    status: "Kickoff",
    projectType: "Other",
    progressPct: 0,
    // The service going live is the natural deadline; a service that already started has none until the lead sets one.
    targetGoLive: s.startDate.getTime() > now.getTime() ? s.startDate.toISOString() : null,
    blockers: null,
    milestones: IMPLEMENTATION_DEFAULT_MILESTONES.map((title, i) => ({ id: `ms-${stamp}-${i}`, title, completed: false })),
    customerId: s.customerId,
    partnerId: s.partnerId,
    serviceNumberId: s.id,
    productId: s.productId,
    leadUserId: null,
  };
}

/**
 * Add the saved service to the menus of the types in `added` (the newly ticked ones).
 * Never throws: a failure becomes a note so the service itself is still saved.
 */
export async function assignToMenus(
  service: ServiceRow,
  added: readonly ServiceType[],
  actorId: number
): Promise<{ assigned: ServiceAssignment[]; notes: string[] }> {
  const assigned: ServiceAssignment[] = [];
  const notes: string[] = [];
  if (added.length === 0) return { assigned, notes };

  const now = new Date();
  if (service.endDate.getTime() <= now.getTime()) {
    notes.push(`${service.serviceNumber} has already expired, so nothing was added to the Implementation, Preventive or Corrective menu.`);
    return { assigned, notes };
  }

  if (added.includes("Installation")) {
    try {
      const [existing] = await db
        .select({ code: implementations.projectCode })
        .from(implementations)
        .where(eq(implementations.serviceNumberId, service.id))
        .limit(1);
      if (existing) {
        notes.push(`${service.serviceNumber} already has implementation ${existing.code}, so no new project was created.`);
      } else {
        const created = await createImplementation(implementationInput(service, now), actorId);
        assigned.push({ menu: "Implementation", code: created.projectCode });
      }
    } catch (err) {
      console.error("Service number → Implementation failed", err);
      notes.push(`The Implementation project could not be created: ${reason(err)}`);
    }
  }

  if (added.includes("Preventive")) {
    try {
      const { record, created } = await ensureRecord("preventive", service);
      if (created) {
        const count = service.pmCount ?? 0;
        const from = new Date(Math.max(now.getTime(), service.startDate.getTime()));
        const visits = await planVisits(record, service, spreadVisitDates(from, service.endDate, count), 1, count, actorId);
        assigned.push({ menu: "Preventive", code: `${record.recordCode} (${visits.length} visit${visits.length === 1 ? "" : "s"})` });
      } else {
        notes.push(`${service.serviceNumber} already has Preventive record ${record.recordCode}; its visits follow the PM amount.`);
      }
    } catch (err) {
      console.error("Service number → Preventive failed", err);
      notes.push(`The Preventive record could not be created: ${reason(err)}`);
    }
  }

  if (added.includes("Corrective")) {
    try {
      const { record, created } = await ensureRecord("corrective", service);
      if (created) {
        const count = service.cmCount ?? 0;
        const tickets = isUnlimitedCm(service.cmOption) ? "unlimited tickets" : `${count} ticket${count === 1 ? "" : "s"}`;
        assigned.push({ menu: "Corrective", code: `${record.recordCode} (${tickets})` });
      } else {
        notes.push(`${service.serviceNumber} already has Corrective record ${record.recordCode}.`);
      }
    } catch (err) {
      console.error("Service number → Corrective failed", err);
      notes.push(`The Corrective record could not be created: ${reason(err)}`);
    }
  }

  return { assigned, notes };
}
