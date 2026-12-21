import type { DiscountCode, Env, Order, OrderItem } from '../types';
import { loadVariantsForCart, primaryImage } from './catalog';
import { type Settings, flag, int, shippingFor } from './settings';
import { type CheckoutSession, createCheckoutSession, createCoupon, expireCheckoutSession, retrieveCheckoutSession } from './stripe';
import { randomId } from './util';

export const MAX_QTY_PER_LINE = 25;
export const MAX_LINES = 30;

export interface CartInput {
  variantId: number;
  qty: number;
}

export interface CartLine {
  variantId: number;
  productId: number;
  slug: string;
  name: string;
  variantName: string;
  sku: string | null;
  image: string;
  unitPrice: number;
  qty: number;
  lineTotal: number;
  available: number | null; // null = unlimited (backorder)
  backorder: boolean;
  error?: string;
}

export interface PricedCart {
  lines: CartLine[];
  removed: number[]; // variant ids that no longer exist / aren't sold
  subtotal: number;
  discount: number;
  discountCode: DiscountCode | null;
  discountError: string | null;
  shipping: number;
  freeShippingOver: number;
  total: number; // before tax (Stripe adds tax)
  ok: boolean;
}

export function normalizeCartInput(raw: unknown): CartInput[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<number, number>();
  for (const item of raw.slice(0, MAX_LINES)) {
    const id = Number((item as any)?.variantId);
    const qty = Math.floor(Number((item as any)?.qty));
    if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(qty) || qty <= 0) continue;
    merged.set(id, Math.min(MAX_QTY_PER_LINE, (merged.get(id) ?? 0) + qty));
  }
  return [...merged].map(([variantId, qty]) => ({ variantId, qty }));
}

export async function findDiscount(env: Env, code: string): Promise<DiscountCode | null> {
  if (!code.trim()) return null;
  return env.DB.prepare('SELECT * FROM discount_codes WHERE code = ? COLLATE NOCASE').bind(code.trim()).first<DiscountCode>();
}

export function validateDiscount(d: DiscountCode | null, subtotal: number): string | null {
  if (!d || !d.active) return 'That code is not valid.';
  if (d.expires_at && new Date(d.expires_at).getTime() < Date.now()) return 'That code has expired.';
  if (d.max_uses != null && d.uses >= d.max_uses) return 'That code has been fully redeemed.';
  if (subtotal < d.min_subtotal_cents) return `That code needs a subtotal of at least $${(d.min_subtotal_cents / 100).toFixed(2)}.`;
  return null;
}

export function discountAmount(d: DiscountCode, subtotal: number): number {
  if (d.kind === 'percent') return Math.min(subtotal, Math.round((subtotal * Math.min(100, d.value)) / 100));
  return Math.min(subtotal, d.value);
}

export async function priceCart(env: Env, s: Settings, items: CartInput[], code?: string | null): Promise<PricedCart> {
  const found = await loadVariantsForCart(
    env,
    s,
    items.map((i) => i.variantId)
  );
  const lines: CartLine[] = [];
  const removed: number[] = [];
  for (const item of items) {
    const hit = found.get(item.variantId);
    if (!hit || hit.product.status !== 'active') {
      removed.push(item.variantId);
      continue;
    }
    const { product, variant } = hit;
    const available = variant.available === Infinity ? null : variant.available;
    let error: string | undefined;
    if (!variant.purchasable) error = 'Sold out';
    else if (available != null && item.qty > available) error = `Only ${available} left`;
    lines.push({
      variantId: variant.id,
      productId: product.id,
      slug: product.slug,
      name: product.name,
      variantName: variant.name,
      sku: variant.sku,
      image: primaryImage(product).thumb,
      unitPrice: variant.price,
      qty: item.qty,
      lineTotal: variant.price * item.qty,
      available,
      backorder: available == null && Math.max(0, variant.stock) < item.qty,
      error,
    });
  }
  const subtotal = lines.reduce((n, l) => n + l.lineTotal, 0);

  let discountCode: DiscountCode | null = null;
  let discountError: string | null = null;
  let discount = 0;
  if (code && flag(s, 'feature_discounts')) {
    const d = await findDiscount(env, code);
    discountError = validateDiscount(d, subtotal);
    if (!discountError && d) {
      discountCode = d;
      discount = discountAmount(d, subtotal);
    }
  }

  const shipping = lines.length ? shippingFor(s, subtotal - discount) : 0;
  return {
    lines,
    removed,
    subtotal,
    discount,
    discountCode,
    discountError,
    shipping,
    freeShippingOver: int(s, 'shipping_free_over_cents'),
    total: subtotal - discount + shipping,
    ok: lines.length > 0 && lines.every((l) => !l.error),
  };
}

/** Stock deductions for a cart, with bundles expanded into their component variants. */
async function reservationsFor(env: Env, cart: PricedCart): Promise<Map<number, number>> {
  const res = new Map<number, number>();
  const bundleProductIds = new Set<number>();
  const { results: types } = await env.DB.prepare(
    `SELECT id, type FROM products WHERE id IN (${cart.lines.map(() => '?').join(',')})`
  )
    .bind(...cart.lines.map((l) => l.productId))
    .all<{ id: number; type: string }>();
  for (const t of types) if (t.type === 'bundle') bundleProductIds.add(t.id);

  for (const line of cart.lines) {
    if (!bundleProductIds.has(line.productId)) {
      res.set(line.variantId, (res.get(line.variantId) ?? 0) + line.qty);
      continue;
    }
    const { results: comps } = await env.DB.prepare('SELECT variant_id, qty FROM bundle_items WHERE bundle_id = ?')
      .bind(line.productId)
      .all<{ variant_id: number; qty: number }>();
    for (const c of comps) res.set(c.variant_id, (res.get(c.variant_id) ?? 0) + c.qty * line.qty);
  }
  return res;
}

export class OutOfStockError extends Error {}

/**
 * Insert a pending order and deduct its stock in one transaction. If any item would oversell,
 * the database trigger aborts and nothing is written.
 */
export async function createPendingOrder(env: Env, cart: PricedCart): Promise<{ id: number; publicId: string }> {
  const publicId = randomId(8);
  const reservations = await reservationsFor(env, cart);
  const orderRef = '(SELECT id FROM orders WHERE public_id = ?)';
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO orders (public_id, status, stock_reserved, subtotal_cents, discount_cents, shipping_cents, total_cents, discount_code)
       VALUES (?, 'pending', 1, ?, ?, ?, ?, ?)`
    ).bind(publicId, cart.subtotal, cart.discount, cart.shipping, cart.total, cart.discountCode?.code ?? null),
    ...cart.lines.map((l) =>
      env.DB.prepare(
        `INSERT INTO order_items (order_id, product_id, variant_id, product_name, variant_name, sku, unit_price_cents, qty)
         VALUES (${orderRef}, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(publicId, l.productId, l.variantId, l.name, l.variantName, l.sku, l.unitPrice, l.qty)
    ),
    ...[...reservations].flatMap(([variantId, qty]) => [
      env.DB.prepare(`INSERT INTO order_reservations (order_id, variant_id, qty) VALUES (${orderRef}, ?, ?)`).bind(publicId, variantId, qty),
      env.DB.prepare('UPDATE variants SET stock = stock - ? WHERE id = ?').bind(qty, variantId),
    ]),
  ];
  try {
    await env.DB.batch(stmts);
  } catch (err) {
    if (String((err as Error)?.message ?? err).includes('INSUFFICIENT_STOCK')) throw new OutOfStockError('Some items just sold out.');
    throw err;
  }
  const row = await env.DB.prepare('SELECT id FROM orders WHERE public_id = ?').bind(publicId).first<{ id: number }>();
  return { id: row!.id, publicId };
}

/** Return an order's reserved stock to inventory. Safe to call more than once. */
export async function releaseStock(env: Env, orderId: number): Promise<boolean> {
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE variants SET stock = stock + (SELECT r.qty FROM order_reservations r WHERE r.order_id = ?1 AND r.variant_id = variants.id)
       WHERE id IN (SELECT variant_id FROM order_reservations WHERE order_id = ?1)
         AND (SELECT stock_reserved FROM orders WHERE id = ?1) = 1`
    ).bind(orderId),
    env.DB.prepare("UPDATE orders SET stock_reserved = 0, updated_at = datetime('now') WHERE id = ? AND stock_reserved = 1").bind(orderId),
  ]);
  return (results[1].meta.changes ?? 0) > 0;
}

async function stripeCouponFor(env: Env, d: DiscountCode): Promise<string> {
  if (d.stripe_coupon_id) return d.stripe_coupon_id;
  const coupon = await createCoupon(env, {
    name: d.code.toUpperCase(),
    duration: 'once',
    ...(d.kind === 'percent' ? { percent_off: Math.min(100, d.value) } : { amount_off: d.value, currency: 'usd' }),
    metadata: { discount_code_id: d.id },
  });
  await env.DB.prepare('UPDATE discount_codes SET stripe_coupon_id = ? WHERE id = ?').bind(coupon.id, d.id).run();
  return coupon.id;
}

function absoluteImage(env: Env, path: string): string | undefined {
  // Stripe can only show real, publicly reachable images (not the SVG placeholders).
  if (!path.startsWith('/images/')) return undefined;
  return new URL(path, env.SITE_URL).toString();
}

/** Create the Stripe Checkout session for a pending order. */
export async function startCheckout(env: Env, s: Settings, cart: PricedCart, order: { id: number; publicId: string }): Promise<string> {
  const site = env.SITE_URL.replace(/\/$/, '');
  const autoTax = flag(s, 'stripe_automatic_tax');
  const taxBehavior = autoTax ? { tax_behavior: 'exclusive' } : {};
  const countries = s.ship_countries
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c));
  const minDays = int(s, 'shipping_min_days');
  const maxDays = int(s, 'shipping_max_days');

  const params: Record<string, unknown> = {
    mode: 'payment',
    client_reference_id: order.publicId,
    metadata: { order_id: order.publicId },
    payment_intent_data: { metadata: { order_id: order.publicId } },
    success_url: `${site}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site}/cart?cancelled=${order.publicId}`,
    expires_at: Math.floor(Date.now() / 1000) + 31 * 60, // Stripe's minimum is 30 minutes
    line_items: cart.lines.map((l) => {
      const image = absoluteImage(env, l.image);
      return {
        quantity: l.qty,
        price_data: {
          currency: 'usd',
          unit_amount: l.unitPrice,
          ...taxBehavior,
          product_data: {
            name: l.variantName === 'Default' ? l.name : `${l.name} (${l.variantName})`,
            ...(image ? { images: [image] } : {}),
            metadata: { variant_id: l.variantId, sku: l.sku ?? '' },
          },
        },
      };
    }),
    shipping_address_collection: { allowed_countries: countries.length ? countries : ['US'] },
    shipping_options: [
      {
        shipping_rate_data: {
          type: 'fixed_amount',
          display_name: cart.shipping === 0 ? 'Free shipping' : s.shipping_label || 'Shipping',
          fixed_amount: { amount: cart.shipping, currency: 'usd' },
          ...taxBehavior,
          ...(minDays > 0 && maxDays >= minDays
            ? { delivery_estimate: { minimum: { unit: 'business_day', value: minDays }, maximum: { unit: 'business_day', value: maxDays } } }
            : {}),
        },
      },
    ],
    phone_number_collection: { enabled: true },
    automatic_tax: { enabled: autoTax },
  };
  if (cart.discountCode) params.discounts = [{ coupon: await stripeCouponFor(env, cart.discountCode) }];

  const session = await createCheckoutSession(env, params, `checkout-${order.publicId}`);
  await env.DB.prepare("UPDATE orders SET stripe_session_id = ?, updated_at = datetime('now') WHERE id = ?").bind(session.id, order.id).run();
  if (!session.url) throw new Error('Stripe did not return a checkout URL');
  return session.url;
}

export async function getOrderBySession(env: Env, sessionId: string) {
  return env.DB.prepare('SELECT * FROM orders WHERE stripe_session_id = ?').bind(sessionId).first<Order>();
}

export async function getOrderItems(env: Env, orderId: number) {
  const { results } = await env.DB.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').bind(orderId).all<OrderItem>();
  return results;
}

function shippingFromSession(session: CheckoutSession) {
  const ship = session.collected_information?.shipping_details ?? session.shipping_details ?? null;
  return { name: ship?.name ?? session.customer_details?.name ?? null, address: ship?.address ?? session.customer_details?.address ?? null };
}

/**
 * Record a completed, paid checkout. Returns the order if this call moved it to "paid"
 * (so callers send emails exactly once), or null if it was already handled.
 */
export async function markOrderPaid(env: Env, session: CheckoutSession): Promise<Order | null> {
  if (session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') return null;
  const order = await getOrderBySession(env, session.id);
  if (!order) return null;
  const ship = shippingFromSession(session);
  const td = session.total_details ?? {};
  const note = order.stock_reserved ? null : 'Payment arrived after this order\u2019s stock hold was released. Check inventory before shipping.';
  const res = await env.DB.prepare(
    `UPDATE orders SET status = 'paid', paid_at = datetime('now'), updated_at = datetime('now'),
       email = ?, customer_name = ?, phone = ?, shipping_name = ?, shipping_address = ?,
       stripe_payment_intent = ?, subtotal_cents = COALESCE(?, subtotal_cents), discount_cents = ?, shipping_cents = ?,
       tax_cents = ?, total_cents = COALESCE(?, total_cents),
       notes = CASE WHEN ? IS NULL THEN notes ELSE COALESCE(notes || char(10), '') || ? END
     WHERE id = ? AND status IN ('pending', 'expired', 'cancelled')`
  )
    .bind(
      session.customer_details?.email ?? null,
      session.customer_details?.name ?? null,
      session.customer_details?.phone ?? null,
      ship.name,
      ship.address ? JSON.stringify(ship.address) : null,
      session.payment_intent,
      session.amount_subtotal,
      td.amount_discount ?? 0,
      td.amount_shipping ?? 0,
      td.amount_tax ?? 0,
      session.amount_total,
      note,
      note,
      order.id
    )
    .run();
  if (!res.meta.changes) return null;
  if (order.discount_code) {
    await env.DB.prepare('UPDATE discount_codes SET uses = uses + 1 WHERE code = ? COLLATE NOCASE').bind(order.discount_code).run();
  }
  return env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(order.id).first<Order>();
}

/** Checkout expired or payment failed: free the stock and close the order. */
export async function expireOrder(env: Env, sessionId: string): Promise<void> {
  const order = await getOrderBySession(env, sessionId);
  if (!order || order.status !== 'pending') return;
  await releaseStock(env, order.id);
  await env.DB.prepare("UPDATE orders SET status = 'expired', updated_at = datetime('now') WHERE id = ? AND status = 'pending'").bind(order.id).run();
}

/** Customer clicked "back" on Stripe's page: expire the session now so stock frees up immediately. */
export async function cancelPendingCheckout(env: Env, publicId: string): Promise<void> {
  const order = await env.DB.prepare("SELECT * FROM orders WHERE public_id = ? AND status = 'pending'").bind(publicId).first<Order>();
  if (!order?.stripe_session_id) return;
  try {
    const session = await expireCheckoutSession(env, order.stripe_session_id);
    if (session.status === 'expired') await expireOrder(env, order.stripe_session_id);
  } catch {
    // Already completed or expired on Stripe's side; the webhook/cron will reconcile.
  }
}

/**
 * Cron safety net: reconcile pending orders older than 35 minutes against Stripe.
 * Recovers paid orders whose webhook never arrived and releases abandoned stock holds.
 */
export async function reconcilePendingOrders(env: Env, onPaid: (o: Order) => Promise<void>): Promise<void> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM orders WHERE status = 'pending' AND created_at < datetime('now', '-35 minutes') ORDER BY id LIMIT 50"
  ).all<Order>();
  for (const order of results) {
    try {
      if (!order.stripe_session_id) {
        // Never reached Stripe (session creation failed).
        await releaseStock(env, order.id);
        await env.DB.prepare("UPDATE orders SET status = 'expired', updated_at = datetime('now') WHERE id = ?").bind(order.id).run();
        continue;
      }
      const session = await retrieveCheckoutSession(env, order.stripe_session_id);
      if (session.status === 'complete') {
        const paid = await markOrderPaid(env, session);
        if (paid) await onPaid(paid);
      } else if (session.status === 'expired') {
        await expireOrder(env, session.id);
      }
    } catch (err) {
      console.error('reconcile failed', order.public_id, err);
    }
  }
}
