import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv, Env } from '../types';
import { hmacHex, timingSafeEqual } from './util';

const COOKIE = 'sfaa_admin';
const SESSION_HOURS = 12;
const MAX_ATTEMPTS = 8;
const LOCK_WINDOW_SEC = 15 * 60;

export function authConfigured(env: Env) {
  return !!env.ADMIN_PASSWORD && !!env.SESSION_SECRET && env.SESSION_SECRET.length >= 16;
}

async function sign(env: Env, exp: number) {
  // Including a hash of the password means changing it logs out every session.
  return hmacHex(env.SESSION_SECRET!, `admin:${exp}:${await hmacHex(env.SESSION_SECRET!, env.ADMIN_PASSWORD!)}`);
}

export async function isAuthed(c: Context<AppEnv>): Promise<boolean> {
  if (!authConfigured(c.env)) return false;
  const raw = getCookie(c, COOKIE);
  if (!raw) return false;
  const [expStr, sig] = raw.split('.');
  const exp = parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp < Date.now() / 1000 || !sig) return false;
  return timingSafeEqual(sig, await sign(c.env, exp));
}

export async function startSession(c: Context<AppEnv>) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600;
  setCookie(c, COOKIE, `${exp}.${await sign(c.env, exp)}`, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Strict',
    path: '/',
    maxAge: SESSION_HOURS * 3600,
  });
}

export function endSession(c: Context<AppEnv>) {
  deleteCookie(c, COOKIE, { path: '/' });
}

function clientIp(c: Context<AppEnv>) {
  return c.req.header('cf-connecting-ip') ?? 'local';
}

/** Returns seconds remaining in lockout, or 0 if the IP may try. */
export async function lockoutRemaining(c: Context<AppEnv>): Promise<number> {
  const row = await c.env.DB.prepare('SELECT count, first_at FROM login_attempts WHERE ip = ?')
    .bind(clientIp(c))
    .first<{ count: number; first_at: number }>();
  if (!row) return 0;
  const now = Math.floor(Date.now() / 1000);
  if (now - row.first_at > LOCK_WINDOW_SEC) return 0;
  return row.count >= MAX_ATTEMPTS ? LOCK_WINDOW_SEC - (now - row.first_at) : 0;
}

export async function recordFailedLogin(c: Context<AppEnv>) {
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `INSERT INTO login_attempts (ip, count, first_at) VALUES (?1, 1, ?2)
     ON CONFLICT(ip) DO UPDATE SET
       count = CASE WHEN ?2 - first_at > ?3 THEN 1 ELSE count + 1 END,
       first_at = CASE WHEN ?2 - first_at > ?3 THEN ?2 ELSE first_at END`
  )
    .bind(clientIp(c), now, LOCK_WINDOW_SEC)
    .run();
}

export async function clearFailedLogins(c: Context<AppEnv>) {
  await c.env.DB.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(clientIp(c)).run();
}

export function checkPassword(env: Env, attempt: string) {
  return !!env.ADMIN_PASSWORD && timingSafeEqual(attempt, env.ADMIN_PASSWORD);
}

/** Require a session for every admin route except the login page. Also blocks cross-site POSTs. */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.header('X-Frame-Options', 'DENY');
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex, nofollow');
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('origin');
    if (origin && origin !== new URL(c.req.url).origin) return c.text('Cross-site request blocked', 403);
  }
  const path = new URL(c.req.url).pathname;
  if (path === '/admin/login') return next();
  if (!(await isAuthed(c))) return c.redirect('/admin/login');
  return next();
};
