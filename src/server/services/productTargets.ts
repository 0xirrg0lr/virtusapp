// Products & Solutions → Targets: a product's target of the year in Rupiah, for Products and Services.
// Products achievement = manual "Recognize - Product" entered on the target + License prices of Recog
// Service Numbers in the period. Services achievement = Installation + Maintenance (PM + CM) prices
// of those Recog Service Numbers.
import { and, asc, eq, inArray, isNotNull, ne, type SQL } from "drizzle-orm";
import { db, productTargets, products, serviceNumbers, userProducts } from "@/db";
import { ApiError, notFound, serialize } from "@/server/http";
import { productTargetSchema } from "@/shared/schemas";
import { servicePrice } from "@/shared/serviceRules";
import type { ProductTargetItem } from "@/shared/types";
import type { z } from "zod";
import { parseDateOrNull } from "./common";

type TargetInput = z.output<typeof productTargetSchema>;

/** Calendar day (YYYY-MM-DD) of a stored date: periods and recognition dates are whole days. */
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Targets with their achievement; `productIds` limits them to those products (a user's own). */
export async function listTargets(productIds?: number[]): Promise<ProductTargetItem[]> {
  if (productIds && productIds.length === 0) return [];
  const only = productIds ? inArray(productTargets.productId, productIds) : undefined;
  const [rows, recognized, assigned] = await Promise.all([
    db
      .select({ target: productTargets, productName: products.name })
      .from(productTargets)
      .innerJoin(products, eq(productTargets.productId, products.id))
      .where(only)
      .orderBy(asc(productTargets.year), asc(products.name)),
    db
      .select()
      .from(serviceNumbers)
      .where(and(eq(serviceNumbers.recogStatus, "Recog"), isNotNull(serviceNumbers.recogDate), isNotNull(serviceNumbers.productId))),
    db.select({ productId: userProducts.productId, userId: userProducts.userId }).from(userProducts),
  ]);
  return rows.map(({ target, productName }) => {
    const from = day(target.startDate);
    const to = day(target.endDate);
    const inPeriod = recognized.filter((s) => s.productId === target.productId && day(s.recogDate!) >= from && day(s.recogDate!) <= to);
    const prices = inPeriod.map((s) => servicePrice(s));
    const recognizedProductsIdr = target.recognizedProductsIdr ?? 0;
    const serviceProductsIdr = prices.reduce((n, p) => n + p.products, 0);
    return serialize({
      ...target,
      productName,
      recognizedProductsIdr,
      serviceProductsIdr,
      achievedProductsIdr: recognizedProductsIdr + serviceProductsIdr,
      achievedServicesIdr: prices.reduce((n, p) => n + p.services, 0),
      recogServiceCount: inPeriod.length,
      userIds: assigned.filter((a) => a.productId === target.productId).map((a) => a.userId),
    });
  });
}

async function getTarget(id: number): Promise<ProductTargetItem> {
  const [row] = await db.select({ productId: productTargets.productId }).from(productTargets).where(eq(productTargets.id, id)).limit(1);
  if (!row) throw notFound("Target not found");
  return (await listTargets([row.productId])).find((t) => t.id === id)!;
}

async function ensureYearFree(productId: number, year: number, exceptId?: number): Promise<void> {
  const where: SQL[] = [eq(productTargets.productId, productId), eq(productTargets.year, year)];
  if (exceptId !== undefined) where.push(ne(productTargets.id, exceptId));
  const [taken] = await db.select({ id: productTargets.id }).from(productTargets).where(and(...where)).limit(1);
  if (taken) throw new ApiError(409, `This product already has a target for ${year}`);
}

async function ensureProduct(productId: number): Promise<void> {
  const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, productId)).limit(1);
  if (!p) throw notFound("Product not found");
}

export async function createTarget(d: TargetInput): Promise<ProductTargetItem> {
  await ensureProduct(d.productId);
  await ensureYearFree(d.productId, d.year);
  const [created] = await db
    .insert(productTargets)
    .values({
      productId: d.productId,
      year: d.year,
      startDate: parseDateOrNull(d.startDate)!,
      endDate: parseDateOrNull(d.endDate)!,
      targetProductsIdr: d.targetProductsIdr,
      recognizedProductsIdr: d.recognizedProductsIdr,
      targetServicesIdr: d.targetServicesIdr,
    })
    .returning();
  return getTarget(created.id);
}

export async function updateTarget(id: number, d: TargetInput): Promise<ProductTargetItem> {
  await ensureProduct(d.productId);
  await ensureYearFree(d.productId, d.year, id);
  const [updated] = await db
    .update(productTargets)
    .set({
      productId: d.productId,
      year: d.year,
      startDate: parseDateOrNull(d.startDate)!,
      endDate: parseDateOrNull(d.endDate)!,
      targetProductsIdr: d.targetProductsIdr,
      recognizedProductsIdr: d.recognizedProductsIdr,
      targetServicesIdr: d.targetServicesIdr,
      updatedAt: new Date(),
    })
    .where(eq(productTargets.id, id))
    .returning();
  if (!updated) throw notFound("Target not found");
  return getTarget(id);
}

export async function deleteTarget(id: number): Promise<void> {
  const deleted = await db.delete(productTargets).where(eq(productTargets.id, id)).returning({ id: productTargets.id });
  if (!deleted.length) throw notFound("Target not found");
}

/** Products assigned to a user (Team → Product Assigned). */
export async function productsOfUser(userId: number): Promise<number[]> {
  const rows = await db.select({ productId: userProducts.productId }).from(userProducts).where(eq(userProducts.userId, userId));
  return rows.map((r) => r.productId);
}
