import { cookies } from "next/headers";
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { authRateLimits, companies, companyMembers, verificationCodes, passwordResetTokens, sessions, users, workspaces } from "@/db/schema";
import type { WorkspaceData } from "@/lib/jobflow";

export const SESSION_COOKIE = "jobflow_session";
export const SESSION_REMEMBER_DAYS = 30;
export const SESSION_SHORT_DAYS = 1;
export const VERIFICATION_CODE_TTL_MINUTES = 10;
export const RESET_TOKEN_TTL_MINUTES = 30;
const PASSWORD_MAX_BYTES = 72;

export interface AuthUser { id: string; firstName: string; email: string; emailVerified: boolean; companyId: string; }
export interface AuthCompany { id: string; name: string; businessType: string | null; companySize: string | null; }
export interface AuthContext { session: typeof sessions.$inferSelect; user: AuthUser; company: AuthCompany; }
export class AuthError extends Error { constructor(message: string, public status = 400, public code?: string, public extras: Record<string, unknown> = {}) { super(message); this.name = "AuthError"; } }
export class RateLimitError extends Error { constructor(message: string, public retryAfterSeconds: number) { super(message); this.name = "RateLimitError"; } }

export const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const getSessionSecret = () => {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) return configured;
  // Arena injects SESSION_SECRET as an empty string in some deployments, and
  // Next.js will not let a dotenv file override an existing (even empty)
  // process variable. Rather than taking the whole auth system down, derive a
  // stable secret from the database connection string, which is already
  // server-side only, and make the misconfiguration loud in the logs.
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    if (!warnedAboutSessionSecret) {
      warnedAboutSessionSecret = true;
      console.warn("[AUTH] SESSION_SECRET is empty; deriving a stable secret from DATABASE_URL. Set a dedicated SESSION_SECRET in the environment to remove this warning.");
    }
    return createHmac("sha256", "jobflow-session-secret").update(databaseUrl).digest("hex");
  }
  if (process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET is required");
  return "jobflow-development-only-session-secret";
};
let warnedAboutSessionSecret = false;
export const hashSecret = (value: string) => createHmac("sha256", getSessionSecret()).update(value).digest("hex");
export const randomToken = () => randomBytes(48).toString("base64url");
export const passwordByteLength = (value: string) => new TextEncoder().encode(value).length;
export async function hashPassword(password: string) { return bcrypt.hash(password, 12); }
export async function verifyPassword(password: string, passwordHash: string) { return bcrypt.compare(password, passwordHash); }
export function isPasswordPolicyValid(password: string) { return password.length >= 8 && passwordByteLength(password) <= PASSWORD_MAX_BYTES; }
export function getClientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "127.0.0.1";
  return ip;
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  try { return new URL(origin).host === host; } catch { return false; }
}
export function methodNotAllowed() { return Response.json({ success: false, error: "Method not allowed", code: "METHOD_NOT_ALLOWED" }, { status: 405 }); }

export function jsonError(error: unknown, fallback = "Wystąpił problem. Spróbuj ponownie.") {
  if (error instanceof AuthError) return Response.json({ success: false, error: error.message, code: error.code, ...error.extras }, { status: error.status, headers: { "Cache-Control": "no-store" } });
  if (error instanceof RateLimitError) return Response.json({ success: false, error: error.message, code: "RATE_LIMITED", retryAfterSeconds: error.retryAfterSeconds }, { status: 429, headers: { "Cache-Control": "no-store" } });
  console.error("[jobflow-auth]", error);
  return Response.json({ success: false, error: fallback, code: "SERVER_ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
}

export async function rateLimit(options: { request: Request; action: string; limit: number; windowSeconds: number; scope?: string }) {
  const { request, action, limit, windowSeconds, scope = "" } = options;
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const rawKey = `${scope}|${getClientIp(request)}`;
  const key = hashSecret(rawKey).slice(0, 64);
  const [row] = await db.insert(authRateLimits).values({ key, action, windowStart, count: 1 }).onConflictDoUpdate({ target: [authRateLimits.key, authRateLimits.action, authRateLimits.windowStart], set: { count: sql`${authRateLimits.count} + 1`, updatedAt: new Date() } }).returning();
  if (Math.random() < 0.02) await db.delete(authRateLimits).where(lt(authRateLimits.windowStart, new Date(now - 86400000)));
  if (row.count > limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((windowStart.getTime() + windowMs - now) / 1000));
    throw new RateLimitError("Za dużo prób. Spróbuj ponownie za chwilę.", retryAfterSeconds);
  }
  return row;
}

export async function createSession(userId: string, companyId: string, remember: boolean, request?: Request) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + (remember ? SESSION_REMEMBER_DAYS : SESSION_SHORT_DAYS) * 86400000);
  const [session] = await db.insert(sessions).values({ userId, companyId, tokenHash: hashSecret(token), expiresAt }).returning();
  const secure = request ? (request.headers.get("x-forwarded-proto") === "https" || new URL(request.url).protocol === "https:") : process.env.NODE_ENV === "production";
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/", secure, ...(remember ? { maxAge: SESSION_REMEMBER_DAYS * 86400 } : {}) });
  return { session, token, expiresAt };
}
export async function clearSessionCookie() { (await cookies()).delete(SESSION_COOKIE); }
export async function revokeSessionByToken(token: string) { await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, hashSecret(token))); }
export async function revokeAllUserSessions(userId: string) { await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt))); }

export async function getAuthContext(): Promise<AuthContext | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const [row] = await db.select({ session: sessions, user: users, membership: companyMembers, company: companies }).from(sessions).innerJoin(users, eq(sessions.userId, users.id)).innerJoin(companyMembers, and(eq(companyMembers.userId, users.id), eq(companyMembers.companyId, sessions.companyId))).innerJoin(companies, eq(companies.id, companyMembers.companyId)).where(and(eq(sessions.tokenHash, hashSecret(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date()))).limit(1);
  if (!row || !row.user.emailVerified) return null;
  return { session: row.session, user: { id: row.user.id, firstName: row.user.firstName, email: row.user.email, emailVerified: row.user.emailVerified, companyId: row.company.id }, company: { id: row.company.id, name: row.company.name, businessType: row.company.businessType, companySize: row.company.companySize } };
}
export async function requireAuth(): Promise<AuthContext> {
  const auth = await getAuthContext();
  if (!auth) throw new AuthError("Wymagane zalogowanie.", 401, "UNAUTHENTICATED");
  return auth;
}

export function publicUser(user: AuthUser) { return { id: user.id, firstName: user.firstName, email: user.email, emailVerified: user.emailVerified, companyId: user.companyId }; }

export async function createVerificationCode(userId: string) {
  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const expiresAt = new Date(Date.now() + VERIFICATION_CODE_TTL_MINUTES * 60_000);
  const token = await db.transaction(async tx => {
    await tx.update(verificationCodes).set({ usedAt: new Date() }).where(and(eq(verificationCodes.userId, userId), isNull(verificationCodes.usedAt)));
    const [created] = await tx.insert(verificationCodes).values({ userId, codeHash: hashSecret(code), expiresAt }).returning();
    return created;
  });
  return { code, expiresAt, token };
}

export async function consumeVerificationCode(userId: string, code: string) {
  const outcome = await db.transaction(async tx => {
    const [record] = await tx.select().from(verificationCodes)
      .where(and(eq(verificationCodes.userId, userId), isNull(verificationCodes.usedAt), gt(verificationCodes.expiresAt, new Date())))
      .orderBy(desc(verificationCodes.createdAt)).limit(1).for("update");
    if (!record) return "expired" as const;
    if (record.attempts >= 5) {
      await tx.update(verificationCodes).set({ usedAt: new Date(), attempts: record.attempts + 1 }).where(eq(verificationCodes.id, record.id));
      return "locked" as const;
    }
    await tx.update(verificationCodes).set({ attempts: record.attempts + 1 }).where(eq(verificationCodes.id, record.id));
    const expected = Buffer.from(record.codeHash, "utf8");
    const actual = Buffer.from(hashSecret(code.trim()), "utf8");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return "invalid" as const;
    await tx.update(verificationCodes).set({ usedAt: new Date() }).where(eq(verificationCodes.id, record.id));
    await tx.update(users).set({ emailVerified: true, updatedAt: new Date() }).where(eq(users.id, userId));
    return "success" as const;
  });
  if (outcome === "expired") throw new AuthError("This verification code has expired. Please request a new code.", 400, "CODE_EXPIRED");
  if (outcome === "invalid") throw new AuthError("Invalid verification code.", 400, "INVALID_CODE");
  if (outcome === "locked") throw new AuthError("Too many attempts. Please request a new verification code.", 429, "TOO_MANY_CODE_ATTEMPTS");
  return true;
}
export async function createPasswordResetToken(userId: string) {
  await db.update(passwordResetTokens).set({ usedAt: new Date() }).where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)));
  const token = randomToken();
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 60000);
  await db.insert(passwordResetTokens).values({ userId, tokenHash: hashSecret(token), expiresAt });
  return { token, expiresAt };
}
export async function consumePasswordResetToken(token: string) {
  const [record] = await db.select().from(passwordResetTokens).where(eq(passwordResetTokens.tokenHash, hashSecret(token))).limit(1);
  if (!record || record.usedAt || record.expiresAt <= new Date()) throw new AuthError("Link do resetowania hasła jest nieprawidłowy lub wygasł.", 400, "INVALID_RESET_TOKEN");
  await db.update(passwordResetTokens).set({ usedAt: new Date() }).where(eq(passwordResetTokens.id, record.id));
  return record.userId;
}
export async function updatePassword(userId: string, password: string) {
  const passwordHash = await hashPassword(password);
  await db.transaction(async tx => {
    await tx.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, userId));
    await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  });
}

export function validWorkspace(value: unknown): value is WorkspaceData {
  if (!value || typeof value !== "object") return false;
  const v = value as WorkspaceData;
  if (v.version !== 1 || !isUuid(v.id) || !v.profile || v.profile.workspaceId !== v.id || typeof v.profile.firstName !== "string" || typeof v.profile.companyName !== "string" || typeof v.profile.email !== "string" || !v.settings || Number.isNaN(Date.parse(v.updatedAt))) return false;
  const collections = [v.jobs, v.customers, v.workers, v.messages, v.notifications];
  if (!collections.every(list => Array.isArray(list) && list.length <= 10000 && list.every(item => item && item.workspaceId === v.id && typeof item.id === "string"))) return false;
  return v.jobs.every(j => typeof j.description === "string" && typeof j.date === "string" && ["New", "Waiting for customer", "Scheduled", "On the way", "In progress", "Completed", "Cancelled"].includes(j.status) && [j.notes, j.materials, j.photos].every(list => Array.isArray(list) && list.every(item => item.workspaceId === v.id))) && v.messages.every(m => Array.isArray(m.messages) && m.messages.every(item => item.workspaceId === v.id));
}
export async function getWorkspaceForAuth(auth: AuthContext) { return getWorkspaceByCompanyId(auth.company.id); }
export async function getWorkspaceByCompanyId(companyId: string) {
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, companyId)).limit(1);
  return workspace || null;
}
