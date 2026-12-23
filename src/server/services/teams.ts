// User Management → Teams: teams structured by Job Title hierarchy
// (BOD → GM → AGM → Manager → Leader → Members).
import { asc, eq, inArray } from "drizzle-orm";
import { db, teams, users } from "@/db";
import { ApiError, badRequest, definedFields, notFound, serialize } from "@/server/http";
import { teamSchema } from "@/shared/schemas";
import type { TeamItem, TeamSlotUser } from "@/shared/types";
import type { z } from "zod";

type TeamInput = z.output<typeof teamSchema>;

function duplicateName(err: unknown, name: string | undefined): unknown {
  const e = err as { code?: string; cause?: { code?: string } };
  return (e?.code ?? e?.cause?.code) === "23505" ? new ApiError(409, `Team ${name ?? ""} already exists`) : err;
}

async function ensureUsersExist(ids: Array<number | null | undefined>): Promise<void> {
  const unique = [...new Set(ids.filter((x): x is number => typeof x === "number" && x > 0))];
  if (!unique.length) return;
  const found = await db.select({ id: users.id }).from(users).where(inArray(users.id, unique));
  if (found.length !== unique.length) throw badRequest("One of the selected users no longer exists");
}

async function syncTeamMembers(teamId: number, memberIds: number[]): Promise<void> {
  const unique = [...new Set(memberIds)];
  await ensureUsersExist(unique);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ teamId: null, updatedAt: new Date() }).where(eq(users.teamId, teamId));
    if (unique.length) {
      await tx.update(users).set({ teamId, updatedAt: new Date() }).where(inArray(users.id, unique));
    }
  });
}

export async function listTeams(): Promise<TeamItem[]> {
  const [rows, allUsers] = await Promise.all([
    db.select().from(teams).orderBy(asc(teams.name)),
    db
      .select({ id: users.id, name: users.name, jobTitle: users.jobTitle, teamId: users.teamId })
      .from(users)
      .orderBy(asc(users.name)),
  ]);
  const byId = new Map<number, TeamSlotUser>(allUsers.map((u) => [u.id, { id: u.id, name: u.name, jobTitle: u.jobTitle }]));
  const slot = (id: number | null) => (id ? byId.get(id) ?? null : null);

  return rows.map((t) =>
    serialize({
      ...t,
      bod: slot(t.bodUserId),
      gm: slot(t.gmUserId),
      agm: slot(t.agmUserId),
      manager: slot(t.managerUserId),
      leader: slot(t.leaderUserId),
      members: allUsers
        .filter((m) => m.teamId === t.id)
        .map(({ id, name, jobTitle }) => ({ id, name, jobTitle })),
    })
  );
}

async function getTeam(id: number): Promise<TeamItem> {
  const item = (await listTeams()).find((t) => t.id === id);
  if (!item) throw notFound("Team not found");
  return item;
}

export async function createTeam(d: TeamInput): Promise<TeamItem> {
  await ensureUsersExist([d.bodUserId, d.gmUserId, d.agmUserId, d.managerUserId, d.leaderUserId, ...(d.memberIds ?? [])]);
  const [created] = await db
    .insert(teams)
    .values({
      name: d.name,
      description: d.description,
      bodUserId: d.bodUserId ?? null,
      gmUserId: d.gmUserId ?? null,
      agmUserId: d.agmUserId ?? null,
      managerUserId: d.managerUserId ?? null,
      leaderUserId: d.leaderUserId ?? null,
    })
    .returning()
    .catch((err) => {
      throw duplicateName(err, d.name);
    });
  if (d.memberIds) await syncTeamMembers(created.id, d.memberIds);
  return getTeam(created.id);
}

export async function updateTeam(id: number, d: Partial<TeamInput>): Promise<TeamItem> {
  await ensureUsersExist([d.bodUserId, d.gmUserId, d.agmUserId, d.managerUserId, d.leaderUserId, ...(d.memberIds ?? [])]);
  const [updated] = await db
    .update(teams)
    .set({
      updatedAt: new Date(),
      ...definedFields(d, ["name", "description", "bodUserId", "gmUserId", "agmUserId", "managerUserId", "leaderUserId"] as const),
    })
    .where(eq(teams.id, id))
    .returning()
    .catch((err) => {
      throw duplicateName(err, d.name);
    });
  if (!updated) throw notFound("Team not found");
  if (d.memberIds !== undefined) await syncTeamMembers(id, d.memberIds);
  return getTeam(id);
}

/** Deletes the team; its members stay, without a team. */
export async function deleteTeam(id: number): Promise<void> {
  const deleted = await db.delete(teams).where(eq(teams.id, id)).returning({ id: teams.id });
  if (!deleted.length) throw notFound("Team not found");
}
