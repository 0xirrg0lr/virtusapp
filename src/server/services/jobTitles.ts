// User Management → Job Titles: master list of job titles and their hierarchy tiers
// (BOD → GM → AGM → Manager → Leader → Member). Used by Users (Department & Group sync) and Teams.
import { asc, eq } from "drizzle-orm";
import { db, jobTitles, users } from "@/db";
import { ApiError, notFound, serialize } from "@/server/http";
import { DEFAULT_JOB_TITLES, JOB_TITLE_TIER_RANK, type JobTitleTier } from "@/shared/constants";
import { jobTitleSchema } from "@/shared/schemas";
import type { JobTitleRecord } from "@/shared/types";
import type { z } from "zod";

type JobTitleInput = z.output<typeof jobTitleSchema>;

function duplicateName(err: unknown, name: string | undefined): unknown {
  const e = err as { code?: string; cause?: { code?: string } };
  return (e?.code ?? e?.cause?.code) === "23505" ? new ApiError(409, `Job title "${name ?? ""}" already exists`) : err;
}

/** Insert the 8 standard Job Titles if the table is empty (or missing any defaults). */
export async function ensureDefaultJobTitles(): Promise<void> {
  const existing = await db.select({ name: jobTitles.name }).from(jobTitles);
  const have = new Set(existing.map((r) => r.name.toLowerCase()));
  const missing = DEFAULT_JOB_TITLES.filter((d) => !have.has(d.name.toLowerCase()));
  if (missing.length > 0) {
    await db
      .insert(jobTitles)
      .values(missing.map((d) => ({ name: d.name, hierarchyTier: d.hierarchyTier, rank: d.rank })))
      .onConflictDoNothing();
  }
}

export async function listJobTitles(): Promise<JobTitleRecord[]> {
  const rows = await db.select().from(jobTitles).orderBy(asc(jobTitles.rank), asc(jobTitles.name));
  return rows.map((r) => serialize({ ...r, hierarchyTier: r.hierarchyTier as JobTitleTier }));
}

export async function createJobTitle(d: JobTitleInput): Promise<JobTitleRecord> {
  const name = d.name.trim();
  const rank = JOB_TITLE_TIER_RANK[d.hierarchyTier];
  const [created] = await db
    .insert(jobTitles)
    .values({ name, hierarchyTier: d.hierarchyTier, rank })
    .returning()
    .catch((err) => {
      throw duplicateName(err, name);
    });
  return serialize({ ...created, hierarchyTier: created.hierarchyTier as JobTitleTier });
}

export async function updateJobTitle(id: number, d: Partial<JobTitleInput>): Promise<JobTitleRecord> {
  const [before] = await db.select().from(jobTitles).where(eq(jobTitles.id, id)).limit(1);
  if (!before) throw notFound("Job title not found");

  const name = d.name !== undefined ? d.name.trim() : before.name;
  const hierarchyTier = d.hierarchyTier ?? (before.hierarchyTier as JobTitleTier);
  const rank = JOB_TITLE_TIER_RANK[hierarchyTier];

  const [updated] = await db
    .update(jobTitles)
    .set({ name, hierarchyTier, rank, updatedAt: new Date() })
    .where(eq(jobTitles.id, id))
    .returning()
    .catch((err) => {
      throw duplicateName(err, name);
    });

  // Keep existing users' jobTitle and synced department up to date when a title is renamed.
  if (before.name !== name) {
    await db
      .update(users)
      .set({ jobTitle: name, department: name, updatedAt: new Date() })
      .where(eq(users.jobTitle, before.name));
  }
  return serialize({ ...updated, hierarchyTier: updated.hierarchyTier as JobTitleTier });
}

export async function deleteJobTitle(id: number): Promise<void> {
  const [row] = await db.select().from(jobTitles).where(eq(jobTitles.id, id)).limit(1);
  if (!row) throw notFound("Job title not found");
  const inUse = await db.select({ id: users.id }).from(users).where(eq(users.jobTitle, row.name)).limit(1);
  if (inUse.length > 0) {
    throw new ApiError(409, `Can't delete "${row.name}": at least one user currently holds this job title`);
  }
  await db.delete(jobTitles).where(eq(jobTitles.id, id));
}
