import { desc, eq, getTableColumns, sql } from "drizzle-orm";
import { businessPartners, customers, db, products, serviceNumbers, solutionCategories, solutions, users } from "@/db";
import { normalizeLogoDataUrl } from "@/server/pdf/logoNormalize";
import { ApiError, badRequest, notFound, serialize } from "@/server/http";
import type { CustomerItem, CustomerLicense, PartnerItem } from "@/shared/types";
import { customerCreateSchema, partnerCreateSchema } from "@/shared/schemas";
import { serviceStatusOf } from "@/shared/serviceRules";
import type { z } from "zod";
import { getCommentCounts, nextSequence } from "./common";
import { findNameClash, nameTakenMessage, tidyName, type CompanyTable } from "./companyNames";
import { moveToRecycleBin } from "./recycleBin";
import { licenseTypeOf } from "./serviceView";

type CustomerInput = z.output<typeof customerCreateSchema>;
type PartnerInput = z.output<typeof partnerCreateSchema>;

/** The name to store, after making sure no other customer (or partner) already has it: 409 otherwise. */
async function freeName(kind: CompanyTable, name: string, exceptId?: number): Promise<string> {
  const tidy = tidyName(name);
  const clash = await findNameClash(kind, tidy, exceptId);
  if (clash) throw new ApiError(409, nameTakenMessage(kind, clash));
  return tidy;
}

// ---- Customers -------------------------------------------------------------

/** Every customer column except the logo itself (lists stay small; the logo is served on its own). */
const { logo: _logo, ...listedColumns } = getTableColumns(customers);

/** Validate and normalize the logo (PNG logos are auto-trimmed into a fixed 600 × 240 canvas). */
function prepareLogo(logo: string): string {
  try {
    return normalizeLogoDataUrl(logo);
  } catch {
    throw badRequest("The logo picture can't be read: upload a PNG or JPEG file");
  }
}

/** Every customer's products and licenses, from their Service Numbers (newest first). */
async function licensesByCustomer(): Promise<Map<number, CustomerLicense[]>> {
  const rows = await db
    .select({
      customerId: serviceNumbers.customerId,
      serviceId: serviceNumbers.id,
      serviceNumber: serviceNumbers.serviceNumber,
      serviceTitle: serviceNumbers.title,
      endDate: serviceNumbers.endDate,
      recogStatus: serviceNumbers.recogStatus,
      productName: products.name,
      productSku: products.sku,
      solutionName: solutions.name,
      solutionCategoryName: solutionCategories.name,
      licenseType: serviceNumbers.licenseType,
      licenseQty: serviceNumbers.licenseQty,
    })
    .from(serviceNumbers)
    .leftJoin(products, eq(serviceNumbers.productId, products.id))
    .leftJoin(solutions, eq(serviceNumbers.solutionId, solutions.id))
    .leftJoin(solutionCategories, eq(serviceNumbers.solutionCategoryId, solutionCategories.id))
    .orderBy(desc(serviceNumbers.createdAt));
  const map = new Map<number, CustomerLicense[]>();
  for (const { customerId, endDate, recogStatus, licenseType, licenseQty, ...r } of rows) {
    const list = map.get(customerId) ?? [];
    list.push({
      ...r,
      serviceStatus: serviceStatusOf({ endDate, recogStatus }),
      licenseType: licenseTypeOf(licenseType),
      licenseQty: licenseQty ?? 0,
    });
    map.set(customerId, list);
  }
  return map;
}

/**
 * Customers with their service count; `withLicenses` adds the products and licenses from their
 * Service Numbers (only for people who may see Service Numbers).
 */
export async function listCustomers(withLicenses = true): Promise<CustomerItem[]> {
  const [rows, srvCounts, commentMap, licenseMap] = await Promise.all([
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
    withLicenses ? licensesByCustomer() : new Map<number, CustomerLicense[]>(),
  ]);
  const srvMap = new Map(srvCounts.map((s) => [s.customerId, s.count]));
  return rows.map(({ item, ...refs }) =>
    serialize({
      ...item,
      ...refs,
      serviceCount: srvMap.get(item.id) ?? 0,
      commentCount: commentMap.get(item.id) ?? 0,
      licenses: licenseMap.get(item.id) ?? [],
    })
  );
}

export async function createCustomer(d: CustomerInput, actorId: number) {
  const logo = prepareLogo(d.logo);
  const name = await freeName("customers", d.name);
  const seq = await nextSequence(customers.id);
  const [created] = await db
    .insert(customers)
    .values({
      id: seq,
      code: `CUST-${String(seq).padStart(3, "0")}`,
      name,
      industry: d.industry,
      tier: d.tier,
      status: d.status,
      contactName: d.contactName,
      contactEmail: d.contactEmail,
      contactPhone: d.contactPhone ?? null,
      address: d.address ?? null,
      notes: d.notes ?? null,
      logo,
      managerId: d.managerId ?? actorId,
    })
    .returning(listedColumns);
  return serialize({ ...created, hasLogo: true });
}

export async function updateCustomer(id: number, d: Partial<CustomerInput>) {
  const logo = d.logo !== undefined ? prepareLogo(d.logo) : undefined;
  const name = d.name !== undefined ? await freeName("customers", d.name, id) : undefined;
  const [updated] = await db
    .update(customers)
    .set({ ...d, ...(logo !== undefined && { logo }), ...(name !== undefined && { name }), updatedAt: new Date() })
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
  const name = await freeName("business_partners", d.name);
  const seq = await nextSequence(businessPartners.id);
  const [created] = await db
    .insert(businessPartners)
    .values({
      id: seq,
      code: `PTR-${String(seq).padStart(3, "0")}`,
      name,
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
  const name = d.name !== undefined ? await freeName("business_partners", d.name, id) : undefined;
  const [updated] = await db
    .update(businessPartners)
    .set({ ...d, ...(name !== undefined && { name }), escalationEmail: d.escalationEmail === "" ? null : d.escalationEmail, updatedAt: new Date() })
    .where(eq(businessPartners.id, id))
    .returning();
  if (!updated) throw notFound();
  return serialize(updated);
}

/** Moves the record to the Recycle Bin (restorable for RECYCLE_BIN_DAYS). */
export async function deletePartner(id: number, actorId: number | null = null): Promise<void> {
  await moveToRecycleBin("partner", id, actorId);
}
