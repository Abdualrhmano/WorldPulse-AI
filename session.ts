/**
 * Signed-cookie admin sessions (HMAC-SHA256). No server-side session table is needed; a token carries
 * {uid, exp} and is verified with a timing-safe comparison. The signing secret is SESSION_SECRET or,
 * when unset, a random secret generated once and kept in system_settings (never in source code).
 * Cookie: HttpOnly, SameSite=Strict (CSRF defence), Secure behind HTTPS, path-scoped to the site.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { adminUsers } from "@/db/schema";
import { getRaw, setRaw } from "@/server/services/settings";

const COOKIE = "wp_admin";
const TTL_SECONDS = 8 * 3600;
let secretCache: string | null = null;

async function secret(): Promise<string> {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 24) return process.env.SESSION_SECRET;
  if (secretCache) return secretCache;
  let s = await getRaw<string | null>("session_secret", null);
  if (!s) {
    s = randomBytes(32).toString("hex");
    await setRaw("session_secret", s);
  }
  secretCache = s;
  return s;
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const sign = (payload: string, key: string) => createHmac("sha256", key).update(payload).digest("base64url");

export async function createSessionToken(uid: number): Promise<string> {
  const payload = b64(JSON.stringify({ uid, exp: Math.floor(Date.now() / 1000) + TTL_SECONDS }));
  return `${payload}.${sign(payload, await secret())}`;
}

export async function verifySessionToken(token: string | undefined): Promise<number | null> {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = sign(payload, await secret());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const { uid, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof uid === "number" && typeof exp === "number" && exp > Date.now() / 1000 ? uid : null;
  } catch {
    return null;
  }
}

export async function setSessionCookie(uid: number) {
  const h = await headers();
  const secure = h.get("x-forwarded-proto") === "https" || (process.env.SITE_URL ?? "").startsWith("https://");
  (await cookies()).set(COOKIE, await createSessionToken(uid), { httpOnly: true, sameSite: "strict", secure, path: "/", maxAge: TTL_SECONDS });
}

export async function clearSessionCookie() {
  (await cookies()).delete(COOKIE);
}

export async function getAdmin() {
  const uid = await verifySessionToken((await cookies()).get(COOKIE)?.value);
  if (!uid) return null;
  const [u] = await db.select({ id: adminUsers.id, email: adminUsers.email, role: adminUsers.role }).from(adminUsers).where(eq(adminUsers.id, uid)).limit(1);
  return u ?? null;
}

/** Use at the top of every admin page and every admin server action. */
export async function requireAdmin() {
  const admin = await getAdmin();
  if (!admin) redirect("/en/admin/login");
  return admin;
}

/* ----------------------------------------------------- login rate limiting */
const attempts = new Map<string, { n: number; first: number }>();
export function loginAllowed(key: string): boolean {
  const e = attempts.get(key);
  if (!e || Date.now() - e.first > 15 * 60000) return true;
  return e.n < 5;
}
export function loginFailed(key: string) {
  const e = attempts.get(key);
  if (!e || Date.now() - e.first > 15 * 60000) attempts.set(key, { n: 1, first: Date.now() });
  else e.n++;
}
export function loginSucceeded(key: string) {
  attempts.delete(key);
}
