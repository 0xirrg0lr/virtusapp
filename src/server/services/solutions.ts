// Products & Solutions → Solutions: a solution (optional parent product, name, description,
// lifecycle status Active / EOL / EOS) is saved first; its categories are then added to it.
import { and, asc, eq, sql } from "drizzle-orm";
import { db, products, serviceNumbers, solutionCategories, solutions } from "@/db";
import { ApiError, badRequest, definedFields, notFound, serialize } from "@/server/http";
import type { SolutionItem } from "@/shared/types";
import { solutionCreateSchema } from "@/shared/schemas";
import type { z } from "zod";
import { moveToRecycleBin } from "./recycleBin";

type CreateInput = z.output<typeof solutionCreateSchema>;

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return (e?.code ?? e?.cause?.code) === "23505";
}

async function ensureProduct(productId: number | null | undefined): Promise<void> {
  if (!productId) return;
  const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, productId)).limit(1);
  if (!p) throw badRequest("The chosen parent product no longer exists");
}

export async function listSolutions(): Promise<SolutionItem[]> {
  const [rows, categories, serviceCounts] = await Promise.all([
    db
      .select({ solution: solutions, productName: products.name })
      .from(solutions)
      .leftJoin(products, eq(solutions.productId, products.id))
      .orderBy(asc(solutions.name)),
    db.select().from(solutionCategories).orderBy(asc(solutionCategories.name)),
    db
      .select({ solutionId: serviceNumbers.solutionId, count: sql<number>`count(*)::int` })
      .from(serviceNumbers)
      .groupBy(serviceNumbers.solutionId),
  ]);
  const services = new Map(serviceCounts.map((r) => [r.solutionId, r.count]));
  return rows.map(({ solution: s, productName }) =>
    serialize({
      ...s,
      productName: productName ?? null,
      categories: categories.filter((c) => c.solutionId === s.id).map(({ id, name }) => ({ id, name })),
      serviceCount: services.get(s.id) ?? 0,
    })
  );
}

export async function getSolution(id: number): Promise<SolutionItem> {
  const item = (await listSolutions()).find((s) => s.id === id);
  if (!item) throw notFound("Solution not found");
  return item;
}

export async function createSolution(d: CreateInput): Promise<SolutionItem> {
  await ensureProduct(d.productId);
  const [created] = await db
    .insert(solutions)
    .values({ productId: d.productId ?? null, name: d.name, description: d.description, status: d.status })
    .returning()
    .catch((err) => {
      throw isUniqueViolation(err) ? new ApiError(409, `Solution ${d.name} already exists`) : err;
    });
  return getSolution(created.id);
}

export async function updateSolution(id: number, d: Partial<CreateInput>): Promise<SolutionItem> {
  if (d.productId !== undefined) await ensureProduct(d.productId);
  const [updated] = await db
    .update(solutions)
    .set({ updatedAt: new Date(), ...definedFields(d, ["productId", "name", "description", "status"] as const) })
    .where(eq(solutions.id, id))
    .returning()
    .catch((err) => {
      throw isUniqueViolation(err) ? new ApiError(409, `Solution ${d.name} already exists`) : err;
    });
  if (!updated) throw notFound("Solution not found");
  return getSolution(id);
}

/** Moves the solution (with its categories) to the Recycle Bin; Service Numbers keep their other fields. */
export async function deleteSolution(id: number, actorId: number | null = null): Promise<void> {
  await moveToRecycleBin("solution", id, actorId);
}

// ---- Categories ---------------------------------------------------------------------

async function categoryOf(solutionId: number, categoryId: number) {
  const [row] = await db
    .select()
    .from(solutionCategories)
    .where(and(eq(solutionCategories.id, categoryId), eq(solutionCategories.solutionId, solutionId)))
    .limit(1);
  if (!row) throw notFound("Category not found");
  return row;
}

const duplicateCategory = (name: string) => new ApiError(409, `Category ${name} already exists in this solution`);

export async function addCategory(solutionId: number, name: string): Promise<SolutionItem> {
  await getSolution(solutionId);
  await db
    .insert(solutionCategories)
    .values({ solutionId, name })
    .catch((err) => {
      throw isUniqueViolation(err) ? duplicateCategory(name) : err;
    });
  return getSolution(solutionId);
}

export async function renameCategory(solutionId: number, categoryId: number, name: string): Promise<SolutionItem> {
  await categoryOf(solutionId, categoryId);
  await db
    .update(solutionCategories)
    .set({ name })
    .where(eq(solutionCategories.id, categoryId))
    .catch((err) => {
      throw isUniqueViolation(err) ? duplicateCategory(name) : err;
    });
  return getSolution(solutionId);
}

/** Removes a category; Service Numbers that used it keep their solution, without a category. */
export async function deleteCategory(solutionId: number, categoryId: number): Promise<SolutionItem> {
  await categoryOf(solutionId, categoryId);
  await db.delete(solutionCategories).where(eq(solutionCategories.id, categoryId));
  return getSolution(solutionId);
}
