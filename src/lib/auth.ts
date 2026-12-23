import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { and, eq, gt } from "drizzle-orm";
import { db, roles, sessions, users } from "@/db";
import { hasPermission, PermissionKey } from "./rbac";
import { getSessionTimeoutMinutes } from "./sessionPolicy";

export const SESSION_COOKIE_NAME = "virtus_session";
const SESSION_TTL_DAYS = 7;

/**
 * Whether the session cookie gets the `Secure` flag. Defaults to on in production.
 * Set COOKIE_SECURE="false" only for a self-hosted server reached over plain HTTP
 * (e.g. http://<lan-ip>:3000), where browsers would otherwise drop the cookie.
 */
export function sessionCookieSecure(): boolean {
  const override = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (override === "true" || override === "false") return override === "true";
  return process.env.NODE_ENV === "production";
}

export interface AuthenticatedUser {
  id: number;
  name: string;
  email: string;
  jobTitle: string;
  department: string;
  phone: string | null;
  avatarColor: string;
  hasAvatar: boolean;
  updatedAt: string;
  availability: string;
  isActive: boolean;
  roleId: number;
  roleName: string;
  roleSlug: string;
  permissions: string[];
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, "hex");
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function hashSessionToken(rawToken: string): string {
  const secret = process.env.SESSION_SECRET ?? "virtusms-local-session-secret";
  return crypto.createHmac("sha256", secret).update(rawToken).digest("hex");
}

export async function createSession(userId: number): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await db.insert(sessions).values({
    tokenHash,
    userId,
    expiresAt,
  });

  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
  return { rawToken, expiresAt };
}

export async function destroySessionByRawToken(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}

/**
 * The browser signs out exactly after the idle timeout; the server allows a little more, because the
 * browser reports activity at most once a minute.
 */
const IDLE_GRACE_MS = 2 * 60_000;

/** Sessions still active: not expired, and used within the idle timeout. */
async function activeSince(): Promise<Date> {
  return new Date(Date.now() - (await getSessionTimeoutMinutes()) * 60_000 - IDLE_GRACE_MS);
}

/** Record activity on a session (keep-alive). False when it has already expired. */
export async function touchSession(rawToken: string | undefined): Promise<boolean> {
  if (!rawToken) return false;
  const updated = await db
    .update(sessions)
    .set({ lastSeenAt: new Date() })
    .where(and(eq(sessions.tokenHash, hashSessionToken(rawToken)), gt(sessions.expiresAt, new Date()), gt(sessions.lastSeenAt, await activeSince())))
    .returning({ id: sessions.id });
  return updated.length > 0;
}

export async function getUserFromRawToken(rawToken: string | undefined): Promise<AuthenticatedUser | null> {
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);
  const since = await activeSince();
  const rows = await db
    .select({
      user: users,
      role: roles,
      session: sessions,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date()), gt(sessions.lastSeenAt, since)))
    .limit(1);

  if (rows.length === 0) return null;
  const { user, role } = rows[0];
  if (!user.isActive) return null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    jobTitle: user.jobTitle,
    department: user.department,
    phone: user.phone,
    avatarColor: user.avatarColor,
    hasAvatar: Boolean(user.avatar),
    updatedAt: user.updatedAt.toISOString(),
    availability: user.availability,
    isActive: user.isActive,
    roleId: role.id,
    roleName: role.name,
    roleSlug: role.slug,
    permissions: Array.isArray(role.permissions) ? role.permissions : [],
  };
}

export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return getUserFromRawToken(token);
}

export async function requireApiAuth(
  permission?: PermissionKey
): Promise<{ user: AuthenticatedUser } | { error: NextResponse }> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      error: NextResponse.json({ error: "Authentication required" }, { status: 401 }),
    };
  }
  if (permission && !hasPermission(user.permissions, permission)) {
    return {
      error: NextResponse.json(
        { error: `Missing permission: ${permission}` },
        { status: 403 }
      ),
    };
  }
  return { user };
}
