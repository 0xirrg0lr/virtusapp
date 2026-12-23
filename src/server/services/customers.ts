import { and, asc, desc, eq, getTableColumns, sql } from "drizzle-orm";
import {
  businessPartners,
  customerContacts,
  customers,
  db,
  partnerContacts,
  products,
  serviceNumbers,
  solutionCategories,
  solutions,
  users,
} from "@/db";
import { normalizeLogoDataUrl } from "@/server/pdf/logoNormalize";
import { ApiError, badRequest, notFound, serialize } from "@/server/http";
import type { CustomerItem, CustomerLicense, PartnerItem } from "@/shared/types";
import { customerContactSchema, customerCreateSchema, partnerContactSchema, partnerCreateSchema } from "@/shared/schemas";
import { normalizeServiceTypes, serviceStatusOf } from "@/shared/serviceRules";
import type { z } from "zod";
import { getCommentCounts, nextSequence } from "./common";
import { findNameClash, nameTakenMessage, tidyName, type CompanyTable } from "./companyNames";
import { moveToRecycleBin } from "./recycleBin";
import { licenseTypeOf } from "./serviceView";

type CustomerInput = z.output<typeof customerCreateSchema>;
type CustomerContactInput = z.output<typeof customerContactSchema>;
type PartnerInput = z.output<typeof partnerCreateSchema>;
type PartnerContactInput = z.output<typeof partnerContactSchema>;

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

/**
 * Keep `customers.contactName / contactEmail / contactPhone / address` in step with the primary
 * contact (or first contact) in `customer_contacts` so emails, CM reports and lists stay accurate.
 */
async function syncCustomerPrimaryContact(customerId: number): Promise<void> {
  const rows = await db
    .select()
    .from(customerContacts)
    .where(eq(customerContacts.customerId, customerId))
    .orderBy(desc(customerContacts.isPrimary), asc(customerContacts.id));
  const primary = rows[0] ?? null;
  await db
    .update(customers)
    .set({
      contactName: primary?.name ?? "",
      contactEmail: primary?.email ?? "",
      contactPhone: primary?.phone ?? null,
      address: primary?.address ?? null,
      updatedAt: new Date(),
    })
    .where(eq(customers.id, customerId));
}

/** Every customer's purchased services (Service Numbers), newest first, for the History tab. */
async function licensesByCustomer(): Promise<Map<number, CustomerLicense[]>> {
  const rows = await db
    .select({
      customerId: serviceNumbers.customerId,
      serviceId: serviceNumbers.id,
      serviceNumber: serviceNumbers.serviceNumber,
      pid: serviceNumbers.pid,
      serviceTitle: serviceNumbers.title,
      serviceTypes: serviceNumbers.serviceTypes,
      priceIdr: serviceNumbers.priceIdr,
      startDate: serviceNumbers.startDate,
      endDate: serviceNumbers.endDate,
      recogStatus: serviceNumbers.recogStatus,
      recogDate: serviceNumbers.recogDate,
      picName: users.name,
      productName: products.name,
      solutionName: solutions.name,
      solutionCategoryName: solutionCategories.name,
      licenseType: serviceNumbers.licenseType,
      licenseQty: serviceNumbers.licenseQty,
    })
    .from(serviceNumbers)
    .leftJoin(products, eq(serviceNumbers.productId, products.id))
    .leftJoin(solutions, eq(serviceNumbers.solutionId, solutions.id))
    .leftJoin(solutionCategories, eq(serviceNumbers.solutionCategoryId, solutionCategories.id))
    .leftJoin(users, eq(serviceNumbers.picUserId, users.id))
    .orderBy(desc(serviceNumbers.createdAt));
  const map = new Map<number, CustomerLicense[]>();
  for (const { customerId, serviceTypes, startDate, endDate, recogStatus, recogDate, licenseType, licenseQty, ...r } of rows) {
    const list = map.get(customerId) ?? [];
    list.push({
      ...r,
      serviceTypes: normalizeServiceTypes(serviceTypes),
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      recogStatus,
      recogDate: recogDate ? recogDate.toISOString() : null,
      serviceStatus: serviceStatusOf({ endDate, recogStatus }),
      licenseType: licenseTypeOf(licenseType),
      licenseQty: licenseQty ?? 0,
    });
    map.set(customerId, list);
  }
  return map;
}

/**
 * Customers with their service count, contacts, and (when `withLicenses`) purchased service history.
 */
export async function listCustomers(withLicenses = true): Promise<CustomerItem[]> {
  const [rows, contactRows, srvCounts, commentMap, licenseMap] = await Promise.all([
    db
      .select({
        item: listedColumns,
        hasLogo: sql<boolean>`${customers.logo} is not null`,
      })
      .from(customers)
      .orderBy(desc(customers.createdAt)),
    db.select().from(customerContacts).orderBy(desc(customerContacts.isPrimary), asc(customerContacts.id)),
    db
      .select({ customerId: serviceNumbers.customerId, count: sql<number>`count(*)::int` })
      .from(serviceNumbers)
      .groupBy(serviceNumbers.customerId),
    getCommentCounts("customer"),
    withLicenses ? licensesByCustomer() : new Map<number, CustomerLicense[]>(),
  ]);
  const srvMap = new Map(srvCounts.map((s) => [s.customerId, s.count]));
  const contactsByCustomer = new Map<number, typeof contactRows>();
  for (const c of contactRows) {
    const list = contactsByCustomer.get(c.customerId) ?? [];
    list.push(c);
    contactsByCustomer.set(c.customerId, list);
  }
  return rows.map(({ item, hasLogo }) =>
    serialize({
      ...item,
      hasLogo,
      serviceCount: srvMap.get(item.id) ?? 0,
      commentCount: commentMap.get(item.id) ?? 0,
      contacts: contactsByCustomer.get(item.id) ?? [],
      licenses: licenseMap.get(item.id) ?? [],
    })
  );
}

export async function getCustomer(id: number, withLicenses = true): Promise<CustomerItem> {
  const item = (await listCustomers(withLicenses)).find((c) => c.id === id);
  if (!item) throw notFound("Customer not found");
  return item;
}

export async function createCustomer(d: CustomerInput, _actorId?: number) {
  const logo = prepareLogo(d.logo);
  const name = await freeName("customers", d.name);
  const seq = await nextSequence(customers.id);
  const contactName = d.contactName?.trim() || "";
  const contactEmail = d.contactEmail?.trim() || "";
  const contactPhone = d.contactPhone?.trim() || null;
  const address = d.address?.trim() || null;
  const [created] = await db
    .insert(customers)
    .values({
      id: seq,
      code: `CUST-${String(seq).padStart(3, "0")}`,
      name,
      industry: d.industry,
      tier: d.tier,
      status: d.status,
      contactName,
      contactEmail,
      contactPhone,
      address,
      logo,
    })
    .returning(listedColumns);

  // If contact details were supplied on create (e.g. API clients), record them as the primary contact.
  if (contactName || contactEmail) {
    await db.insert(customerContacts).values({
      customerId: created.id,
      name: contactName || name,
      email: contactEmail,
      phone: contactPhone,
      address,
      isPrimary: true,
    });
  }
  return getCustomer(created.id);
}

export async function updateCustomer(id: number, d: Partial<CustomerInput>) {
  const logo = d.logo !== undefined ? prepareLogo(d.logo) : undefined;
  const name = d.name !== undefined ? await freeName("customers", d.name, id) : undefined;
  const [updated] = await db
    .update(customers)
    .set({
      ...(name !== undefined && { name }),
      ...(d.industry !== undefined && { industry: d.industry }),
      ...(d.tier !== undefined && { tier: d.tier }),
      ...(d.status !== undefined && { status: d.status }),
      ...(logo !== undefined && { logo }),
      updatedAt: new Date(),
    })
    .where(eq(customers.id, id))
    .returning({ id: customers.id });
  if (!updated) throw notFound();

  // If a caller patches contact fields directly on the customer, keep the primary contact in sync.
  if (d.contactName !== undefined || d.contactEmail !== undefined || d.contactPhone !== undefined || d.address !== undefined) {
    const [existingPrimary] = await db
      .select()
      .from(customerContacts)
      .where(eq(customerContacts.customerId, id))
      .orderBy(desc(customerContacts.isPrimary), asc(customerContacts.id))
      .limit(1);
    if (existingPrimary) {
      await db
        .update(customerContacts)
        .set({
          ...(d.contactName !== undefined && { name: d.contactName?.trim() || existingPrimary.name }),
          ...(d.contactEmail !== undefined && { email: d.contactEmail?.trim() || existingPrimary.email }),
          ...(d.contactPhone !== undefined && { phone: d.contactPhone?.trim() || null }),
          ...(d.address !== undefined && { address: d.address?.trim() || null }),
          updatedAt: new Date(),
        })
        .where(eq(customerContacts.id, existingPrimary.id));
    } else if (d.contactName || d.contactEmail) {
      await db.insert(customerContacts).values({
        customerId: id,
        name: d.contactName?.trim() || name || "Primary Contact",
        email: d.contactEmail?.trim() || "",
        phone: d.contactPhone?.trim() || null,
        address: d.address?.trim() || null,
        isPrimary: true,
      });
    }
    await syncCustomerPrimaryContact(id);
  }
  return getCustomer(id);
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

// ---- Customer Contacts -----------------------------------------------------

async function ensureCustomerExists(customerId: number): Promise<void> {
  const [c] = await db.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId)).limit(1);
  if (!c) throw notFound("Customer not found");
}

export async function addCustomerContact(customerId: number, d: CustomerContactInput): Promise<CustomerItem> {
  await ensureCustomerExists(customerId);
  const existing = await db.select({ id: customerContacts.id }).from(customerContacts).where(eq(customerContacts.customerId, customerId));
  const isPrimary = d.isPrimary || existing.length === 0;
  if (isPrimary) {
    await db.update(customerContacts).set({ isPrimary: false }).where(eq(customerContacts.customerId, customerId));
  }
  await db.insert(customerContacts).values({
    customerId,
    name: d.name.trim(),
    email: d.email.trim(),
    phone: d.phone?.trim() || null,
    address: d.address?.trim() || null,
    isPrimary,
  });
  await syncCustomerPrimaryContact(customerId);
  return getCustomer(customerId);
}

export async function updateCustomerContact(customerId: number, contactId: number, d: Partial<CustomerContactInput>): Promise<CustomerItem> {
  const [contact] = await db
    .select()
    .from(customerContacts)
    .where(and(eq(customerContacts.id, contactId), eq(customerContacts.customerId, customerId)))
    .limit(1);
  if (!contact) throw notFound("Contact not found");

  if (d.isPrimary) {
    await db.update(customerContacts).set({ isPrimary: false }).where(eq(customerContacts.customerId, customerId));
  }
  await db
    .update(customerContacts)
    .set({
      ...(d.name !== undefined && { name: d.name.trim() }),
      ...(d.email !== undefined && { email: d.email.trim() }),
      ...(d.phone !== undefined && { phone: d.phone?.trim() || null }),
      ...(d.address !== undefined && { address: d.address?.trim() || null }),
      ...(d.isPrimary !== undefined && { isPrimary: d.isPrimary }),
      updatedAt: new Date(),
    })
    .where(eq(customerContacts.id, contactId));
  await syncCustomerPrimaryContact(customerId);
  return getCustomer(customerId);
}

export async function deleteCustomerContact(customerId: number, contactId: number): Promise<CustomerItem> {
  const deleted = await db
    .delete(customerContacts)
    .where(and(eq(customerContacts.id, contactId), eq(customerContacts.customerId, customerId)))
    .returning({ id: customerContacts.id, isPrimary: customerContacts.isPrimary });
  if (!deleted.length) throw notFound("Contact not found");
  if (deleted[0].isPrimary) {
    const [next] = await db
      .select({ id: customerContacts.id })
      .from(customerContacts)
      .where(eq(customerContacts.customerId, customerId))
      .orderBy(asc(customerContacts.id))
      .limit(1);
    if (next) await db.update(customerContacts).set({ isPrimary: true }).where(eq(customerContacts.id, next.id));
  }
  await syncCustomerPrimaryContact(customerId);
  return getCustomer(customerId);
}

// ---- Business Partners -----------------------------------------------------

async function syncPartnerPrimaryContact(partnerId: number): Promise<void> {
  const rows = await db
    .select()
    .from(partnerContacts)
    .where(eq(partnerContacts.partnerId, partnerId))
    .orderBy(desc(partnerContacts.isPrimary), asc(partnerContacts.id));
  const primary = rows[0] ?? null;
  await db
    .update(businessPartners)
    .set({
      contactName: primary?.name ?? "",
      contactEmail: primary?.email ?? "",
      escalationEmail: primary?.escalationEmail ?? null,
      contactPhone: primary?.phone ?? null,
      updatedAt: new Date(),
    })
    .where(eq(businessPartners.id, partnerId));
}

export async function listPartners(): Promise<PartnerItem[]> {
  const [rows, contactRows] = await Promise.all([
    db.select().from(businessPartners).orderBy(desc(businessPartners.createdAt)),
    db.select().from(partnerContacts).orderBy(desc(partnerContacts.isPrimary), asc(partnerContacts.id)),
  ]);
  const contactsByPartner = new Map<number, typeof contactRows>();
  for (const c of contactRows) {
    const list = contactsByPartner.get(c.partnerId) ?? [];
    list.push(c);
    contactsByPartner.set(c.partnerId, list);
  }
  return rows.map((p) => serialize({ ...p, contacts: contactsByPartner.get(p.id) ?? [] }));
}

export async function getPartner(id: number): Promise<PartnerItem> {
  const item = (await listPartners()).find((p) => p.id === id);
  if (!item) throw notFound("Business partner not found");
  return item;
}

export async function createPartner(d: PartnerInput) {
  const name = await freeName("business_partners", d.name);
  const seq = await nextSequence(businessPartners.id);
  const contactName = d.contactName?.trim() || "";
  const contactEmail = d.contactEmail?.trim() || "";
  const contactPhone = d.contactPhone?.trim() || null;
  const escalationEmail = d.escalationEmail?.trim() || null;
  const [created] = await db
    .insert(businessPartners)
    .values({
      id: seq,
      code: `PTR-${String(seq).padStart(3, "0")}`,
      name,
      partnerType: d.partnerType,
      tier: d.tier,
      specialization: d.specialization,
      contactName,
      contactEmail,
      contactPhone,
      escalationEmail,
      address: d.address?.trim() || null,
      status: d.status,
    })
    .returning();

  if (contactName || contactEmail) {
    await db.insert(partnerContacts).values({
      partnerId: created.id,
      name: contactName || name,
      email: contactEmail,
      escalationEmail,
      phone: contactPhone,
      isPrimary: true,
    });
  }
  return getPartner(created.id);
}

export async function updatePartner(id: number, d: Partial<PartnerInput>) {
  const name = d.name !== undefined ? await freeName("business_partners", d.name, id) : undefined;
  const [updated] = await db
    .update(businessPartners)
    .set({
      ...(name !== undefined && { name }),
      ...(d.partnerType !== undefined && { partnerType: d.partnerType }),
      ...(d.tier !== undefined && { tier: d.tier }),
      ...(d.specialization !== undefined && { specialization: d.specialization }),
      ...(d.address !== undefined && { address: d.address?.trim() || null }),
      ...(d.status !== undefined && { status: d.status }),
      updatedAt: new Date(),
    })
    .where(eq(businessPartners.id, id))
    .returning({ id: businessPartners.id });
  if (!updated) throw notFound();

  if (d.contactName !== undefined || d.contactEmail !== undefined || d.contactPhone !== undefined || d.escalationEmail !== undefined) {
    const [existingPrimary] = await db
      .select()
      .from(partnerContacts)
      .where(eq(partnerContacts.partnerId, id))
      .orderBy(desc(partnerContacts.isPrimary), asc(partnerContacts.id))
      .limit(1);
    if (existingPrimary) {
      await db
        .update(partnerContacts)
        .set({
          ...(d.contactName !== undefined && { name: d.contactName?.trim() || existingPrimary.name }),
          ...(d.contactEmail !== undefined && { email: d.contactEmail?.trim() || existingPrimary.email }),
          ...(d.escalationEmail !== undefined && { escalationEmail: d.escalationEmail?.trim() || null }),
          ...(d.contactPhone !== undefined && { phone: d.contactPhone?.trim() || null }),
          updatedAt: new Date(),
        })
        .where(eq(partnerContacts.id, existingPrimary.id));
    } else if (d.contactName || d.contactEmail) {
      await db.insert(partnerContacts).values({
        partnerId: id,
        name: d.contactName?.trim() || name || "Primary Contact",
        email: d.contactEmail?.trim() || "",
        escalationEmail: d.escalationEmail?.trim() || null,
        phone: d.contactPhone?.trim() || null,
        isPrimary: true,
      });
    }
    await syncPartnerPrimaryContact(id);
  }
  return getPartner(id);
}

/** Moves the record to the Recycle Bin (restorable for RECYCLE_BIN_DAYS). */
export async function deletePartner(id: number, actorId: number | null = null): Promise<void> {
  await moveToRecycleBin("partner", id, actorId);
}

// ---- Partner Contacts ------------------------------------------------------

async function ensurePartnerExists(partnerId: number): Promise<void> {
  const [p] = await db.select({ id: businessPartners.id }).from(businessPartners).where(eq(businessPartners.id, partnerId)).limit(1);
  if (!p) throw notFound("Business partner not found");
}

export async function addPartnerContact(partnerId: number, d: PartnerContactInput): Promise<PartnerItem> {
  await ensurePartnerExists(partnerId);
  const existing = await db.select({ id: partnerContacts.id }).from(partnerContacts).where(eq(partnerContacts.partnerId, partnerId));
  const isPrimary = d.isPrimary || existing.length === 0;
  if (isPrimary) {
    await db.update(partnerContacts).set({ isPrimary: false }).where(eq(partnerContacts.partnerId, partnerId));
  }
  await db.insert(partnerContacts).values({
    partnerId,
    name: d.name.trim(),
    email: d.email.trim(),
    escalationEmail: d.escalationEmail?.trim() || null,
    phone: d.phone?.trim() || null,
    isPrimary,
  });
  await syncPartnerPrimaryContact(partnerId);
  return getPartner(partnerId);
}

export async function updatePartnerContact(partnerId: number, contactId: number, d: Partial<PartnerContactInput>): Promise<PartnerItem> {
  const [contact] = await db
    .select()
    .from(partnerContacts)
    .where(and(eq(partnerContacts.id, contactId), eq(partnerContacts.partnerId, partnerId)))
    .limit(1);
  if (!contact) throw notFound("Contact not found");

  if (d.isPrimary) {
    await db.update(partnerContacts).set({ isPrimary: false }).where(eq(partnerContacts.partnerId, partnerId));
  }
  await db
    .update(partnerContacts)
    .set({
      ...(d.name !== undefined && { name: d.name.trim() }),
      ...(d.email !== undefined && { email: d.email.trim() }),
      ...(d.escalationEmail !== undefined && { escalationEmail: d.escalationEmail?.trim() || null }),
      ...(d.phone !== undefined && { phone: d.phone?.trim() || null }),
      ...(d.isPrimary !== undefined && { isPrimary: d.isPrimary }),
      updatedAt: new Date(),
    })
    .where(eq(partnerContacts.id, contactId));
  await syncPartnerPrimaryContact(partnerId);
  return getPartner(partnerId);
}

export async function deletePartnerContact(partnerId: number, contactId: number): Promise<PartnerItem> {
  const deleted = await db
    .delete(partnerContacts)
    .where(and(eq(partnerContacts.id, contactId), eq(partnerContacts.partnerId, partnerId)))
    .returning({ id: partnerContacts.id, isPrimary: partnerContacts.isPrimary });
  if (!deleted.length) throw notFound("Contact not found");
  if (deleted[0].isPrimary) {
    const [next] = await db
      .select({ id: partnerContacts.id })
      .from(partnerContacts)
      .where(eq(partnerContacts.partnerId, partnerId))
      .orderBy(asc(partnerContacts.id))
      .limit(1);
    if (next) await db.update(partnerContacts).set({ isPrimary: true }).where(eq(partnerContacts.id, next.id));
  }
  await syncPartnerPrimaryContact(partnerId);
  return getPartner(partnerId);
}
