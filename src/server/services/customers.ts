import { desc, eq, getTableColumns, sql } from "drizzle-orm";
import { businessPartners, customers, db, serviceNumbers, users } from "@/db";
import { decodeImage, parseDataUrl } from "@/server/pdf/images";
import { badRequest, notFound, serialize } from "@/server/http";
import type { CustomerItem, PartnerItem } from "@/shared/types";
import { customerCreateSchema, partnerCreateSchema } from "@/shared/schemas";
import type { z } from "zod";
import { getCommentCounts, nextSequence } from "./common";
import { moveToRecycleBin } from "./recycleBin";

type CustomerInput = z.output<typeof customerCreateSchema>;
type PartnerInput = z.output<typeof partnerCreateSchema>;

// ---- Customers -------------------------------------------------------------

/** Every customer column except the logo itself (lists stay small; the logo is served on its own). */
const { logo: _logo, ...listedColumns } = getTableColumns(customers);

/** The logo must be a picture reports can print (PNG / JPEG that decodes). */
function checkLogo(logo: string): void {
  const parsed = parseDataUrl(logo);
  try {
    if (!parsed) throw new Error();
    decodeImage(parsed.bytes);
  } catch {
    throw badRequest("The logo picture can't be read: upload a PNG or JPEG file");
  }
}

export async function listCustomers(): Promise<CustomerItem[]> {
  const [rows, srvCounts, commentMap] = await Promise.all([
    db
      .select({
        item: listedColumns,
        hasLogo: sql<boolean>`${customers.logo} is not null`,
        managerName: users.name,
        managerJobTitle: users.jobTitle,
        managerAvatarColor: users.avatarColor,
      })
      .from(customers)
      .leftJoin(users, eq(customers.managerId, users.id))
      .orderBy(desc(customers.createdAt)),
    db
      .select({ customerId: serviceNumbers.customerId, count: sql<number>`count(*)::int` })
      .from(serviceNumbers)
      .groupBy(serviceNumbers.customerId),
    getCommentCounts("customer"),
  ]);
  const srvMap = new Map(srvCounts.map((s) => [s.customerId, s.count]));
  return rows.map(({ item, ...refs }) =>
    serialize({ ...item, ...refs, serviceCount: srvMap.get(item.id) ?? 0, commentCount: commentMap.get(item.id) ?? 0 })
  );
}

export async function createCustomer(d: CustomerInput, actorId: number) {
  checkLogo(d.logo);
  const seq = await nextSequence(customers.id);
  const [created] = await db
    .insert(customers)
    .values({
      id: seq,
      code: `CUST-${String(seq).padStart(3, "0")}`,
      name: d.name,
      industry: d.industry,
      tier: d.tier,
      status: d.status,
      contactName: d.contactName,
      contactEmail: d.contactEmail,
      contactPhone: d.contactPhone ?? null,
      address: d.address ?? null,
      notes: d.notes ?? null,
      logo: d.logo,
      managerId: d.managerId ?? actorId,
    })
    .returning(listedColumns);
  return serialize({ ...created, hasLogo: true });
}

export async function updateCustomer(id: number, d: Partial<CustomerInput>) {
  if (d.logo !== undefined) checkLogo(d.logo);
  const [updated] = await db
    .update(customers)
    .set({ ...d, updatedAt: new Date() })
    .where(eq(customers.id, id))
    .returning({ ...listedColumns, hasLogo: sql<boolean>`${customers.logo} is not null` });
  if (!updated) throw notFound();
  return serialize(updated);
}

/** The customer's logo (data URL), or null when it has none. */
export async function customerLogo(id: number): Promise<string | null> {
  const [row] = await db.select({ logo: customers.logo }).from(customers).where(eq(customers.id, id)).limit(1);
  if (!row) throw notFound("Customer not found");
  return row.logo;
}

/** Moves the record to the Recycle Bin (restorable for RECYCLE_BIN_DAYS). */
export async function deleteCustomer(id: number, actorId: number | null = null): Promise<void> {
  await moveToRecycleBin("customer", id, actorId);
}

// ---- Business partners -----------------------------------------------------

export async function listPartners(): Promise<PartnerItem[]> {
  const rows = await db.select().from(businessPartners).orderBy(desc(businessPartners.createdAt));
  return rows.map(serialize);
}

export async function createPartner(d: PartnerInput) {
  const seq = await nextSequence(businessPartners.id);
  const [created] = await db
    .insert(businessPartners)
    .values({
      id: seq,
      code: `PTR-${String(seq).padStart(3, "0")}`,
      name: d.name,
      partnerType: d.partnerType,
      tier: d.tier,
      specialization: d.specialization,
      contactName: d.contactName,
      contactEmail: d.contactEmail,
      contactPhone: d.contactPhone ?? null,
      escalationEmail: d.escalationEmail || null,
      address: d.address ?? null,
      status: d.status,
      notes: d.notes ?? null,
    })
    .returning();
  return serialize(created);
}

export async function updatePartner(id: number, d: Partial<PartnerInput>) {
  const [updated] = await db
    .update(businessPartners)
    .set({ ...d, escalationEmail: d.escalationEmail === "" ? null : d.escalationEmail, updatedAt: new Date() })
    .where(eq(businessPartners.id, id))
    .returning();
  if (!updated) throw notFound();
  return serialize(updated);
}

/** Moves the record to the Recycle Bin (restorable for RECYCLE_BIN_DAYS). */
export async function deletePartner(id: number, actorId: number | null = null): Promise<void> {
  await moveToRecycleBin("partner", id, actorId);
}
