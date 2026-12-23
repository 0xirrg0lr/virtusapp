import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, products, roles, sessions, teams, userProducts, users } from "@/db";
import { hashPassword, hashSessionToken, verifyPassword } from "@/lib/auth";
import { ApiError, badRequest, notFound, serialize } from "@/server/http";
import { normalizeAvatarDataUrl } from "@/server/pdf/logoNormalize";
import type { TeamMember } from "@/shared/types";
import { passwordChangeSchema, profileUpdateSchema, userCreateSchema, userUpdateSchema } from "@/shared/schemas";
import type { z } from "zod";

/** Public user columns — passwordHash and raw avatar bytes are never selected in lists. */
const publicColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  jobTitle: users.jobTitle,
  department: users.department,
  phone: users.phone,
  avatarColor: users.avatarColor,
  availability: users.availability,
  isActive: users.isActive,
  roleId: users.roleId,
  teamId: users.teamId,
  updatedAt: users.updatedAt,
};

function prepareAvatar(avatar: string | null | undefined): string | null | undefined {
  if (avatar === undefined) return undefined;
  if (avatar === null || avatar === "") return null;
  try {
    return normalizeAvatarDataUrl(avatar);
  } catch {
    throw badRequest("The profile picture can't be read: upload a PNG or JPEG image");
  }
}

/** Replace a user's Product Assigned list. */
async function setProducts(userId: number, productIds: number[]): Promise<void> {
  const ids = [...new Set(productIds)];
  if (ids.length) {
    const found = await db.select({ id: products.id }).from(products).where(inArray(products.id, ids));
    if (found.length !== ids.length) throw badRequest("One of the assigned products no longer exists");
  }
  await db.transaction(async (tx) => {
    await tx.delete(userProducts).where(eq(userProducts.userId, userId));
    if (ids.length) await tx.insert(userProducts).values(ids.map((productId) => ({ userId, productId })));
  });
}

async function ensureTeam(teamId: number | null | undefined): Promise<void> {
  if (!teamId) return;
  const [t] = await db.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).limit(1);
  if (!t) throw badRequest("That team no longer exists");
}

export async function listTeam(): Promise<TeamMember[]> {
  const [rows, assigned] = await Promise.all([
    db
      .select({
        ...publicColumns,
        hasAvatar: sql<boolean>`${users.avatar} is not null`,
        roleName: roles.name,
        roleSlug: roles.slug,
        teamName: teams.name,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .leftJoin(teams, eq(users.teamId, teams.id))
      .orderBy(asc(users.id)),
    db.select({ userId: userProducts.userId, productId: userProducts.productId }).from(userProducts),
  ]);
  return rows.map((u) => serialize({ ...u, productIds: assigned.filter((a) => a.userId === u.id).map((a) => a.productId) }));
}

export async function createUser(d: z.output<typeof userCreateSchema>) {
  const email = d.email.trim().toLowerCase();
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing.length > 0) throw new ApiError(409, "Email already exists");
  await ensureTeam(d.teamId);
  const jobTitle = d.jobTitle.trim();
  const avatar = prepareAvatar(d.avatar) ?? null;
  const [created] = await db
    .insert(users)
    .values({
      name: d.name.trim(),
      email,
      passwordHash: hashPassword(d.password),
      jobTitle,
      // Department & Group stay synced with Job Title.
      department: jobTitle,
      phone: d.phone ?? null,
      avatarColor: d.avatarColor,
      avatar,
      availability: d.availability,
      isActive: d.isActive,
      roleId: d.roleId,
      teamId: d.teamId ?? null,
    })
    .returning({ ...publicColumns, createdAt: users.createdAt });
  if (d.productIds) await setProducts(created.id, d.productIds);
  return serialize({ ...created, hasAvatar: Boolean(avatar) });
}

export async function updateUser(id: number, d: z.output<typeof userUpdateSchema>) {
  await ensureTeam(d.teamId);
  const jobTitle = d.jobTitle !== undefined ? d.jobTitle.trim() : undefined;
  const avatar = prepareAvatar(d.avatar);
  const patch = {
    updatedAt: new Date(),
    ...(d.name !== undefined && { name: d.name.trim() }),
    ...(jobTitle !== undefined && { jobTitle, department: jobTitle }),
    ...(d.phone !== undefined && { phone: d.phone }),
    ...(avatar !== undefined && { avatar }),
    ...(d.availability !== undefined && { availability: d.availability }),
    ...(d.isActive !== undefined && { isActive: d.isActive }),
    ...(d.roleId !== undefined && { roleId: d.roleId }),
    ...(d.teamId !== undefined && { teamId: d.teamId }),
    ...(d.password !== undefined && { passwordHash: hashPassword(d.password) }),
  };
  const [updated] = await db
    .update(users)
    .set(patch)
    .where(eq(users.id, id))
    .returning({ ...publicColumns, hasAvatar: sql<boolean>`${users.avatar} is not null` });
  if (!updated) throw notFound();
  if (d.productIds) await setProducts(id, d.productIds);
  return serialize(updated);
}

/** User profile picture (data URL), or null if none uploaded. */
export async function userAvatar(id: number): Promise<string | null> {
  const [row] = await db.select({ avatar: users.avatar }).from(users).where(eq(users.id, id)).limit(1);
  if (!row) throw notFound("User not found");
  return row.avatar;
}

export async function deleteUser(id: number, actorId: number): Promise<void> {
  if (id === actorId) throw badRequest("You cannot delete your own active session account");
  const [target] = await db
    .select({ id: users.id, isActive: users.isActive, roleSlug: roles.slug })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(eq(users.id, id))
    .limit(1);
  if (!target) throw notFound();
  // Never leave the system without an active Super Admin (Service Managers can also delete users).
  if (target.roleSlug === "super_admin" && target.isActive) {
    const others = await db
      .select({ id: users.id })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .where(and(eq(roles.slug, "super_admin"), eq(users.isActive, true), ne(users.id, id)))
      .limit(1);
    if (others.length === 0) throw new ApiError(409, "This is the last active Super Admin and cannot be deleted");
  }
  await db.delete(users).where(eq(users.id, id));
}

// ---- Self-service profile --------------------------------------------------

export async function updateOwnProfile(userId: number, d: z.output<typeof profileUpdateSchema>): Promise<{ name: string; hasAvatar: boolean }> {
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (d.firstName !== undefined) {
    const name = [d.firstName, d.lastName].filter(Boolean).join(" ").trim();
    if (name.length < 2) throw badRequest("Name must be at least 2 characters");
    patch.name = name;
  }
  const avatar = prepareAvatar(d.avatar);
  if (avatar !== undefined) patch.avatar = avatar;

  const [updated] = await db
    .update(users)
    .set(patch)
    .where(eq(users.id, userId))
    .returning({ name: users.name, hasAvatar: sql<boolean>`${users.avatar} is not null` });
  if (!updated) throw notFound("User not found");
  return updated;
}

export async function updateOwnName(userId: number, d: z.output<typeof profileUpdateSchema>): Promise<string> {
  return (await updateOwnProfile(userId, d)).name;
}

/** Change own password; keeps the current session and signs out all others. */
export async function changeOwnPassword(
  userId: number,
  d: z.output<typeof passwordChangeSchema>,
  currentRawToken: string | undefined
): Promise<void> {
  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1);
  if (!row || !verifyPassword(d.currentPassword, row.passwordHash)) throw badRequest("Current password is incorrect");
  if (d.currentPassword === d.newPassword) throw badRequest("New password must be different from the current one");

  await db.update(users).set({ passwordHash: hashPassword(d.newPassword), updatedAt: new Date() }).where(eq(users.id, userId));
  if (currentRawToken) {
    await db.delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.tokenHash, hashSessionToken(currentRawToken))));
  }
}
