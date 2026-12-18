import { and, desc, eq, gt, lte, ne, type SQL } from "drizzle-orm";
import { businessPartners, customers, db, products, serviceNumbers, solutionCategories, solutions, users } from "@/db";
import { ApiError, badRequest, definedFields, notFound, serialize } from "@/server/http";
import { isUnlimitedCm, type LicenseType, type RecogStatus, type ServiceStatus, type ServiceType } from "@/shared/constants";
import { serviceCreateSchema } from "@/shared/schemas";
import { expiringHorizon, normalizeServiceTypes, servicePrice, serviceStatusOf } from "@/shared/serviceRules";
import type { ServiceItem, ServiceSaveResponse } from "@/shared/types";
import type { z } from "zod";
import { parseDateOrNull } from "./common";
import { checkAmountsAgainstRecords, syncRecordStatuses } from "./maintenanceRecords";
import { syncPreventiveVisits } from "./preventive";
import { moveToRecycleBin } from "./recycleBin";
import { assignToMenus } from "./serviceAssignments";
import { presentService as present } from "./serviceView";

type CreateInput = z.output<typeof serviceCreateSchema>;

const normalizeNumber = (n: string) => n.trim().toUpperCase();

interface Breakdown {
  licensePriceIdr: number;
  installPriceIdr: number;
  pmPriceIdr: number;
  pmCount: number;
  cmPriceIdr: number;
  cmCount: number;
}

/**
 * The price breakdown to store: parts of unticked types are cleared, a ticked PM / CM needs an amount
 * of at least 1 (except CM Option Unlimited, which has no CM amount), and the total Price Service =
 * License + Installation + Maintenance (PM + CM).
 */
function priceBreakdown(types: ServiceType[], v: Breakdown, cmUnlimited: boolean): Breakdown & { priceIdr: number } {
  const has = (t: ServiceType) => types.includes(t);
  const parts: Breakdown = {
    licensePriceIdr: v.licensePriceIdr,
    installPriceIdr: has("Installation") ? v.installPriceIdr : 0,
    pmPriceIdr: has("Preventive") ? v.pmPriceIdr : 0,
    pmCount: has("Preventive") ? v.pmCount : 0,
    cmPriceIdr: has("Corrective") ? v.cmPriceIdr : 0,
    cmCount: has("Corrective") && !cmUnlimited ? v.cmCount : 0,
  };
  if (has("Preventive") && parts.pmCount < 1) throw badRequest("Enter the PM amount (how many preventive visits): at least 1");
  if (has("Corrective") && !cmUnlimited && parts.cmCount < 1) {
    throw badRequest("Enter the CM amount (how many corrective tickets): at least 1, or choose CM Option Unlimited");
  }
  return { ...parts, priceIdr: servicePrice({ serviceTypes: types, ...parts }).total };
}

interface License {
  licenseQty: number;
  licenseType: LicenseType | null;
}

/**
 * The license to store. Nothing entered = no license. Otherwise it belongs to the service's Product and
 * needs its type and a Qty of at least 1; a License price alone needs the Product too (it counts toward
 * that product's Products target).
 */
function licenseFields(v: { licenseQty: number; licenseType: LicenseType | null; licensePriceIdr: number }, productId: number | null | undefined): License {
  const qty = v.licenseQty || 0;
  const type = v.licenseType ?? null;
  if (!qty && !type && !v.licensePriceIdr) return { licenseQty: 0, licenseType: null };
  if (!productId) throw badRequest("Choose the Product the license is for");
  if (!qty && !type) return { licenseQty: 0, licenseType: null };
  if (!type) throw badRequest("Choose the License Type: Perpetual, Subscription, Trial or NFR");
  if (qty < 1) throw badRequest("Enter the License Qty: at least 1");
  return { licenseQty: qty, licenseType: type };
}

function contractDate(value: string, label: string): Date {
  const date = parseDateOrNull(value);
  if (!date) throw badRequest(`${label} is not a valid date`);
  return date;
}

function checkPeriod(start: Date, end: Date): void {
  if (end.getTime() < start.getTime()) throw badRequest("End Date must be on or after the Start Date");
}

/** Recog needs the date the revenue was recognized; Not Recog has none. */
function recognition(status: RecogStatus, date: string | Date | null | undefined): { recogStatus: RecogStatus; recogDate: Date | null } {
  if (status !== "Recog") return { recogStatus: "Not Recog", recogDate: null };
  const when = date instanceof Date ? date : parseDateOrNull(date ?? "");
  if (!when) throw badRequest("Enter the Recog Date: when the revenue was recognized");
  return { recogStatus: "Recog", recogDate: when };
}

/** A category has to belong to the chosen solution. */
async function checkSolution(solutionId: number | null | undefined, categoryId: number | null | undefined): Promise<void> {
  if (!categoryId) return;
  if (!solutionId) throw badRequest("Choose the solution the category belongs to");
  const [category] = await db
    .select({ solutionId: solutionCategories.solutionId })
    .from(solutionCategories)
    .where(eq(solutionCategories.id, categoryId))
    .limit(1);
  if (!category || category.solutionId !== solutionId) throw badRequest("That category is not part of the chosen solution");
}

/** Turns the database's unique-number violation (two saves racing each other) into the same friendly 409. */
function duplicateNumber(err: unknown, serviceNumber: string): unknown {
  const e = err as { code?: string; cause?: { code?: string } };
  return (e?.code ?? e?.cause?.code) === "23505" ? new ApiError(409, `Service number ${serviceNumber} already exists`) : err;
}

async function ensureNumberFree(serviceNumber: string, exceptId?: number): Promise<void> {
  const [taken] = await db
    .select({ id: serviceNumbers.id })
    .from(serviceNumbers)
    .where(
      exceptId === undefined
        ? eq(serviceNumbers.serviceNumber, serviceNumber)
        : and(eq(serviceNumbers.serviceNumber, serviceNumber), ne(serviceNumbers.id, exceptId))
    )
    .limit(1);
  if (taken) throw new ApiError(409, `Service number ${serviceNumber} already exists`);
}

export async function listServiceNumbers(): Promise<ServiceItem[]> {
  const rows = await db
    .select({
      item: serviceNumbers,
      customerName: customers.name,
      customerEmail: customers.contactEmail,
      partnerName: businessPartners.name,
      productName: products.name,
      solutionName: solutions.name,
      solutionCategoryName: solutionCategories.name,
      picName: users.name,
      picAvatarColor: users.avatarColor,
    })
    .from(serviceNumbers)
    .leftJoin(customers, eq(serviceNumbers.customerId, customers.id))
    .leftJoin(businessPartners, eq(serviceNumbers.partnerId, businessPartners.id))
    .leftJoin(products, eq(serviceNumbers.productId, products.id))
    .leftJoin(solutions, eq(serviceNumbers.solutionId, solutions.id))
    .leftJoin(solutionCategories, eq(serviceNumbers.solutionCategoryId, solutionCategories.id))
    .leftJoin(users, eq(serviceNumbers.picUserId, users.id))
    .orderBy(desc(serviceNumbers.createdAt));
  return rows.map(({ item, ...refs }) => serialize({ ...present(item), ...refs }));
}

export async function createServiceNumber(d: CreateInput, actorId: number): Promise<ServiceSaveResponse> {
  const number = normalizeNumber(d.serviceNumber);
  const start = contractDate(d.startDate, "Start Date");
  const end = contractDate(d.endDate, "End Date");
  checkPeriod(start, end);
  await ensureNumberFree(number);
  const types = normalizeServiceTypes(d.serviceTypes);
  const price = priceBreakdown(types, d, isUnlimitedCm(d.cmOption));
  const license = licenseFields({ ...d, licenseType: d.licenseType ?? null }, d.productId);
  const recog = recognition(d.recogStatus, d.recogDate);
  await checkSolution(d.solutionId, d.solutionCategoryId);

  const [created] = await db
    .insert(serviceNumbers)
    .values({
      serviceNumber: number,
      pid: d.pid?.trim() || null,
      title: d.title,
      serviceTypes: types,
      slaTier: d.slaTier,
      cmOption: d.cmOption,
      // Every new service is Active unless it is already Recog (Closed) or its contract is short or over.
      status: serviceStatusOf({ endDate: end, recogStatus: recog.recogStatus }),
      ...price,
      ...license,
      startDate: start,
      endDate: end,
      customerId: d.customerId,
      partnerId: d.partnerId ?? null,
      productId: d.productId ?? null,
      solutionId: d.solutionId ?? null,
      solutionCategoryId: d.solutionCategoryId ?? null,
      ...recog,
      picUserId: d.picUserId ?? actorId,
      notes: d.notes ?? null,
    })
    .returning()
    .catch((err) => {
      throw duplicateNumber(err, number);
    });

  const { assigned, notes } = await assignToMenus(created, types, actorId);
  return { item: serialize(present(created)), assigned, notes };
}

export async function updateServiceNumber(id: number, d: Partial<CreateInput>, actorId: number): Promise<ServiceSaveResponse> {
  const [before] = await db.select().from(serviceNumbers).where(eq(serviceNumbers.id, id)).limit(1);
  if (!before) throw notFound();

  const start = d.startDate !== undefined ? contractDate(d.startDate, "Start Date") : before.startDate;
  const end = d.endDate !== undefined ? contractDate(d.endDate, "End Date") : before.endDate;
  checkPeriod(start, end);
  const number = d.serviceNumber !== undefined ? normalizeNumber(d.serviceNumber) : undefined;
  if (number !== undefined && number !== before.serviceNumber) await ensureNumberFree(number, id);
  const types = d.serviceTypes !== undefined ? normalizeServiceTypes(d.serviceTypes) : undefined;
  const effectiveTypes = types ?? normalizeServiceTypes(before.serviceTypes);
  const was = present(before);
  const cmUnlimited = isUnlimitedCm(d.cmOption ?? before.cmOption);
  const price = priceBreakdown(
    effectiveTypes,
    {
      licensePriceIdr: d.licensePriceIdr ?? was.licensePriceIdr,
      installPriceIdr: d.installPriceIdr ?? was.installPriceIdr,
      pmPriceIdr: d.pmPriceIdr ?? was.pmPriceIdr,
      pmCount: d.pmCount ?? was.pmCount,
      cmPriceIdr: d.cmPriceIdr ?? was.cmPriceIdr,
      cmCount: d.cmCount ?? was.cmCount,
    },
    cmUnlimited
  );
  const license = licenseFields(
    {
      licenseQty: d.licenseQty ?? was.licenseQty,
      licenseType: d.licenseType !== undefined ? d.licenseType : was.licenseType,
      licensePriceIdr: price.licensePriceIdr,
    },
    d.productId !== undefined ? d.productId : before.productId
  );
  await checkAmountsAgainstRecords(id, effectiveTypes, price.pmCount, price.cmCount, cmUnlimited);
  const recog =
    d.recogStatus !== undefined || d.recogDate !== undefined
      ? recognition(d.recogStatus ?? (before.recogStatus as RecogStatus), d.recogDate !== undefined ? d.recogDate : before.recogDate)
      : null;
  // A new solution drops the old one's category unless a category comes with it.
  const solutionId = d.solutionId !== undefined ? d.solutionId : before.solutionId;
  const categoryId =
    d.solutionCategoryId !== undefined ? d.solutionCategoryId : d.solutionId !== undefined && d.solutionId !== before.solutionId ? null : before.solutionCategoryId;
  await checkSolution(solutionId, categoryId);

  const patch = {
    updatedAt: new Date(),
    ...definedFields(d, ["title", "slaTier", "cmOption", "customerId", "partnerId", "productId", "picUserId", "notes"] as const),
    ...(number !== undefined && { serviceNumber: number }),
    ...(d.pid !== undefined && { pid: d.pid?.trim() || null }),
    ...(types !== undefined && { serviceTypes: types }),
    ...(recog ?? {}),
    solutionId: solutionId ?? null,
    solutionCategoryId: categoryId ?? null,
    ...price,
    ...license,
    startDate: start,
    endDate: end,
    status: serviceStatusOf({ endDate: end, recogStatus: recog?.recogStatus ?? before.recogStatus }),
  };
  const [updated] = await db
    .update(serviceNumbers)
    .set(patch)
    .where(eq(serviceNumbers.id, id))
    .returning()
    .catch((err) => {
      throw duplicateNumber(err, number ?? before.serviceNumber);
    });
  if (!updated) throw notFound();

  // Recog closes the service's Corrective / Preventive records (PO/Closed); undoing it reopens them.
  if (updated.recogStatus !== before.recogStatus) await syncRecordStatuses(id, updated.recogStatus);

  // Only types that were just ticked are assigned; the ones already saved are left as they are.
  const had = new Set(normalizeServiceTypes(before.serviceTypes));
  const newlyTicked = (types ?? []).filter((t) => !had.has(t));
  const { assigned, notes } = await assignToMenus(updated, newlyTicked, actorId);
  // A changed PM amount adds or removes planned visits on the existing Preventive record.
  if (had.has("Preventive") && effectiveTypes.includes("Preventive") && price.pmCount !== was.pmCount) {
    try {
      const sync = await syncPreventiveVisits(updated, actorId);
      if (sync.added.length) assigned.push({ menu: "Preventive", code: `${sync.added.length} more visit${sync.added.length === 1 ? "" : "s"} (${sync.added.map((v) => v.planCode).join(", ")})` });
      notes.push(...sync.notes);
    } catch (err) {
      console.error("PM amount sync failed", err);
      notes.push(`The Preventive visits could not be updated to the new PM amount: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { item: serialize(present(updated)), assigned, notes };
}

/** Moves the record to the Recycle Bin (restorable for RECYCLE_BIN_DAYS). */
export async function deleteServiceNumber(id: number, actorId: number | null = null): Promise<void> {
  await moveToRecycleBin("service", id, actorId);
}

/**
 * Writes the status each service should have today (Closed when Recog, otherwise Active → Expiring Soon
 * → Expired) into the table. The list and the dashboard already work it out live; this keeps the stored
 * column right for exports and queries. Run by the scheduler every minute. Returns how many rows changed.
 */
export async function syncServiceStatuses(now: Date = new Date()): Promise<number> {
  const horizon = expiringHorizon(now);
  const recog = eq(serviceNumbers.recogStatus, "Recog");
  const notRecog = ne(serviceNumbers.recogStatus, "Recog");
  const move = async (status: ServiceStatus, when: SQL | undefined) =>
    (await db.update(serviceNumbers).set({ status }).where(and(when, ne(serviceNumbers.status, status))).returning({ id: serviceNumbers.id })).length;
  const counts = await Promise.all([
    move("Closed", recog),
    move("Expired", and(notRecog, lte(serviceNumbers.endDate, now))),
    move("Expiring Soon", and(notRecog, gt(serviceNumbers.endDate, now), lte(serviceNumbers.endDate, horizon))),
    move("Active", and(notRecog, gt(serviceNumbers.endDate, horizon))),
  ]);
  return counts.reduce((sum, n) => sum + n, 0);
}
