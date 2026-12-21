import type { Env } from '../types';
import { hmacHex, timingSafeEqual } from './util';

/** Encode nested params the way Stripe's form API expects: a[b][0][c]=v */
export function encodeForm(params: Record<string, unknown>): string {
  const out: string[] = [];
  const walk = (prefix: string, value: unknown) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((v, i) => walk(`${prefix}[${i}]`, v));
    else if (typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(prefix ? `${prefix}[${k}]` : k, v);
    else out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
  };
  walk('', params);
  return out.join('&');
}

export class StripeError extends Error {
  constructor(message: string, public status: number, public body: unknown) {
    super(message);
  }
}

async function stripe<T = any>(env: Env, method: 'GET' | 'POST', path: string, params?: Record<string, unknown>, idempotencyKey?: string): Promise<T> {
  if (!env.STRIPE_SECRET_KEY) throw new StripeError('STRIPE_SECRET_KEY is not configured', 500, null);
  const base = env.STRIPE_API_BASE || 'https://api.stripe.com';
  const headers: Record<string, string> = { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` };
  let url = `${base}/v1/${path}`;
  let body: string | undefined;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = params ? encodeForm(params) : '';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  } else if (params) {
    url += `?${encodeForm(params)}`;
  }
  const res = await fetch(url, { method, headers, body });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new StripeError(json?.error?.message ?? `Stripe request failed (${res.status})`, res.status, json);
  return json as T;
}

export interface CheckoutSession {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  client_reference_id: string | null;
  metadata: Record<string, string>;
  payment_intent: string | null;
  amount_subtotal: number | null;
  amount_total: number | null;
  expires_at: number;
  total_details?: { amount_discount?: number; amount_shipping?: number; amount_tax?: number } | null;
  customer_details?: {
    email?: string | null;
    name?: string | null;
    phone?: string | null;
    address?: Record<string, string | null> | null;
  } | null;
  // Newer API versions put shipping here; older ones use shipping_details.
  collected_information?: { shipping_details?: { name?: string | null; address?: Record<string, string | null> | null } | null } | null;
  shipping_details?: { name?: string | null; address?: Record<string, string | null> | null } | null;
}

export const createCheckoutSession = (env: Env, params: Record<string, unknown>, idempotencyKey: string) =>
  stripe<CheckoutSession>(env, 'POST', 'checkout/sessions', params, idempotencyKey);

export const retrieveCheckoutSession = (env: Env, id: string) => stripe<CheckoutSession>(env, 'GET', `checkout/sessions/${encodeURIComponent(id)}`);

export const expireCheckoutSession = (env: Env, id: string) =>
  stripe<CheckoutSession>(env, 'POST', `checkout/sessions/${encodeURIComponent(id)}/expire`);

export const createCoupon = (env: Env, params: Record<string, unknown>) => stripe<{ id: string }>(env, 'POST', 'coupons', params);

export async function verifyWebhook(env: Env, payload: string, header: string | null, toleranceSec = 300): Promise<boolean> {
  if (!env.STRIPE_WEBHOOK_SECRET || !header) return false;
  const parts = header.split(',').map((p) => p.split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length) return false;
  const ts = parseInt(t, 10);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > toleranceSec) return false;
  const expected = await hmacHex(env.STRIPE_WEBHOOK_SECRET, `${t}.${payload}`);
  return sigs.some((s) => timingSafeEqual(s, expected));
}
