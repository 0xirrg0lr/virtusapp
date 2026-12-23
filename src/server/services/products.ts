// Products & Solutions → Products: master list of products (name, logo, description, status).
// Solutions, Service Numbers, targets and users' Product Assigned point at it.
import { asc, eq, getTableColumns, sql } from "drizzle-orm";
import { db, productTargets, products, serviceNumbers, userProducts, users } from "@/db";
import { ApiError, badRequest, definedFields, notFound, serialize } from "@/server/http";
import { normalizeLogoDataUrl } from "@/server/pdf/logoNormalize";
import type { ProductItem } from "@/shared/types";
import { productCreateSchema } from "@/shared/schemas";
import type { z } from "zod";
import { moveToRecycleBin } from "./recycleBin";

type CreateInput = z.output<typeof productCreateSchema>;

const count = sql<number>`count(*)::int`;
const { logo: _logo, ...listedColumns } = getTableColumns(products);

function duplicateName(err: unknown, name: string): unknown {
  const e = err as { code?: string; cause?: { code?: string } };
  return (e?.code ?? e?.cause?.code) === "23505" ? new ApiError(409, `Product "${name}" already exists`) : err;
}

function prepareLogo(logo: string | null | undefined): string | null | undefined {
  if (logo === undefined) return undefined;
  if (logo === null || logo === "") return null;
  try {
    return normalizeLogoDataUrl(logo);
  } catch {
    throw badRequest("The product logo can't be read: upload a PNG or JPEG file");
  }
}

export async function listProducts(): Promise<ProductItem[]> {
  const [rows, serviceCounts, assigned, targetCounts] = await Promise.all([
    db
      .select({ item: listedColumns, hasLogo: sql<boolean>`${products.logo} is not null` })
      .from(products)
      .orderBy(asc(products.name)),
    db.select({ productId: serviceNumbers.productId, count }).from(serviceNumbers).groupBy(serviceNumbers.productId),
    db
      .select({ productId: userProducts.productId, id: users.id, name: users.name })
      .from(userProducts)
      .innerJoin(users, eq(userProducts.userId, users.id))
      .orderBy(asc(users.name)),
    db.select({ productId: productTargets.productId, count }).from(productTargets).groupBy(productTargets.productId),
  ]);
  const services = new Map(serviceCounts.map((r) => [r.productId, r.count]));
  const targets = new Map(targetCounts.map((r) => [r.productId, r.count]));
  return rows.map(({ item, hasLogo }) =>
    serialize({
      ...item,
      hasLogo,
      serviceCount: services.get(item.id) ?? 0,
      targetCount: targets.get(item.id) ?? 0,
      assignedUsers: assigned.filter((a) => a.productId === item.id).map(({ id, name }) => ({ id, name })),
    })
  );
}

export async function createProduct(d: CreateInput) {
  const name = d.name.trim();
  const logo = prepareLogo(d.logo) ?? null;
  const [created] = await db
    .insert(products)
    .values({ name, description: d.description, status: d.status, logo })
    .returning(listedColumns)
    .catch((err) => {
      throw duplicateName(err, name);
    });
  return serialize({ ...created, hasLogo: Boolean(logo) });
}

export async function updateProduct(id: number, d: Partial<CreateInput>) {
  const name = d.name?.trim();
  const logo = prepareLogo(d.logo);
  const [updated] = await db
    .update(products)
    .set({
      updatedAt: new Date(),
      ...definedFields(d, ["description", "status"] as const),
      ...(name !== undefined && { name }),
      ...(logo !== undefined && { logo }),
    })
    .where(eq(products.id, id))
    .returning({ ...listedColumns, hasLogo: sql<boolean>`${products.logo} is not null` })
    .catch((err) => {
      throw duplicateName(err, name ?? "");
    });
  if (!updated) throw notFound();
  return serialize(updated);
}

/** The product's logo (data URL), or null when it has none. */
export async function productLogo(id: number): Promise<string | null> {
  const [row] = await db.select({ logo: products.logo }).from(products).where(eq(products.id, id)).limit(1);
  if (!row) throw notFound("Product not found");
  return row.logo;
}

/** Moves the product (with its targets and assignments) to the Recycle Bin. */
export async function deleteProduct(id: number, actorId: number | null = null): Promise<void> {
  await moveToRecycleBin("product", id, actorId);
}
