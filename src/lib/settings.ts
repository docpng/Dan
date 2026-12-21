import type { Env } from '../types';

/** Every editable store setting, with its default. Values are stored as strings in D1. */
export const SETTING_DEFAULTS = {
  store_name: 'South Florida Airboat Adventures',
  store_tagline: 'Official merch from the Everglades',
  parent_site_url: 'https://southfloridaairboatadventures.com',
  contact_email: '',
  contact_phone: '786-816-9850',
  announcement: 'Free shipping on orders over $75',
  // Shipping (all amounts in cents)
  shipping_flat_cents: '799',
  shipping_free_over_cents: '7500', // 0 = never free
  shipping_label: 'Standard shipping (USPS / UPS)',
  shipping_min_days: '3',
  shipping_max_days: '7',
  ship_countries: 'US',
  // Taxes are calculated by Stripe Tax. Requires Stripe Tax to be activated in the Stripe dashboard.
  stripe_automatic_tax: '1',
  // Inventory
  low_stock_threshold: '5',
  // Email (sent through Resend)
  email_from: 'SFAA Shop <orders@sfaa.shop>',
  admin_notify_email: '',
  // Optional features
  feature_discounts: '0',
  feature_bundles: '0',
  // Content
  policy_text:
    'Orders ship within 2 business days from South Florida. You will get an email with tracking as soon as your order ships.\n\nUnworn, unwashed items can be returned within 30 days of delivery. Contact us with your order number to start a return.',
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
export type Settings = Record<SettingKey, string>;

const CACHE_MS = 10_000;
let cache: { at: number; value: Settings } | null = null;

export async function getSettings(env: Env): Promise<Settings> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const value: Settings = { ...SETTING_DEFAULTS };
  for (const row of results) {
    if (row.key in SETTING_DEFAULTS) value[row.key as SettingKey] = row.value;
  }
  cache = { at: Date.now(), value };
  return value;
}

export async function saveSettings(env: Env, updates: Partial<Settings>): Promise<void> {
  const stmts = Object.entries(updates)
    .filter(([k]) => k in SETTING_DEFAULTS)
    .map(([k, v]) =>
      env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(
        k,
        v ?? ''
      )
    );
  if (stmts.length) await env.DB.batch(stmts);
  cache = null;
}

export const flag = (s: Settings, key: SettingKey) => s[key] === '1';
export const int = (s: Settings, key: SettingKey) => {
  const n = parseInt(s[key], 10);
  return Number.isFinite(n) ? n : parseInt(SETTING_DEFAULTS[key], 10) || 0;
};

/** Shipping for a given (post-discount) subtotal. */
export function shippingFor(s: Settings, subtotalCents: number): number {
  const freeOver = int(s, 'shipping_free_over_cents');
  if (freeOver > 0 && subtotalCents >= freeOver) return 0;
  return int(s, 'shipping_flat_cents');
}
