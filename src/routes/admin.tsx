import { Hono } from 'hono';
import type { Context } from 'hono';
import {
  authConfigured,
  checkPassword,
  clearFailedLogins,
  endSession,
  lockoutRemaining,
  recordFailedLogin,
  requireAdmin,
  startSession,
} from '../lib/auth';
import { loadProductById, loadProducts } from '../lib/catalog';
import { formatAddress, sendShippedEmail } from '../lib/email';
import { getOrderItems, releaseStock } from '../lib/orders';
import { SETTING_DEFAULTS, type Settings, type SettingKey, flag, getSettings, int, saveSettings } from '../lib/settings';
import { CARRIERS, parseDbDate, parseIntOrNull, parseMoney, slugify, storeDay, toCsv } from '../lib/util';
import type { AppEnv, DiscountCode, Order } from '../types';
import { LoginPage } from '../views/admin/layout';
import {
  type DashboardData,
  type InventoryRow,
  Dashboard,
  DiscountsPage,
  InventoryPage,
  OrderDetail,
  OrdersList,
  ProductForm,
  ProductsList,
  SettingsPage,
} from '../views/admin/pages';

export const admin = new Hono<AppEnv>();
admin.use('/admin', requireAdmin);
admin.use('/admin/*', requireAdmin);

type C = Context<AppEnv>;
const base = async (c: C) => ({ s: await getSettings(c.env), path: new URL(c.req.url).pathname, flash: c.req.query('msg') });
const back = (c: C, to: string, msg: string) => c.redirect(`${to}${to.includes('?') ? '&' : '?'}msg=${msg}`, 303);

/** Turn "v.0.name" style form keys into an ordered list of row objects. */
function rows(form: FormData, prefix: string): Record<string, string>[] {
  const out = new Map<number, Record<string, string>>();
  for (const [key, value] of form.entries()) {
    const m = key.match(new RegExp(`^${prefix}\\.(\\d+)\\.(\\w+)$`));
    if (!m || typeof value !== 'string') continue;
    const i = Number(m[1]);
    if (!out.has(i)) out.set(i, {});
    out.get(i)![m[2]] = value;
  }
  return [...out.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
}

const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

/* ---------------------------------- Auth ---------------------------------- */

admin.get('/admin/login', (c) => c.html(<LoginPage configured={authConfigured(c.env)} />));

admin.post('/admin/login', async (c) => {
  if (!authConfigured(c.env)) return c.html(<LoginPage configured={false} />, 503);
  const wait = await lockoutRemaining(c);
  if (wait > 0) return c.html(<LoginPage configured error={`Too many attempts. Try again in ${Math.ceil(wait / 60)} minutes.`} />, 429);
  const form = await c.req.formData();
  if (!checkPassword(c.env, String(form.get('password') ?? ''))) {
    await recordFailedLogin(c);
    return c.html(<LoginPage configured error="Wrong password." />, 401);
  }
  await clearFailedLogins(c);
  await startSession(c);
  return c.redirect('/admin', 303);
});

admin.post('/admin/logout', (c) => {
  endSession(c);
  return c.redirect('/admin/login', 303);
});

/* -------------------------------- Dashboard ------------------------------- */

const SALE_STATUSES = "('paid','shipped','delivered')";

admin.get('/admin', async (c) => {
  const b = await base(c);
  const s = b.s;
  const db = c.env.DB;
  const [recentPaid, allTime, awaiting, low, recent, top] = await db.batch([
    db.prepare(`SELECT total_cents, paid_at FROM orders WHERE status IN ${SALE_STATUSES} AND paid_at >= datetime('now', '-31 days')`),
    db.prepare(`SELECT COALESCE(SUM(total_cents), 0) AS cents, COUNT(*) AS n FROM orders WHERE status IN ${SALE_STATUSES}`),
    db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'paid'"),
    db.prepare(
      `SELECT v.product_id, p.name AS product, v.name AS variant, v.sku, v.stock, COALESCE(v.low_stock_threshold, ?) AS threshold
       FROM variants v JOIN products p ON p.id = v.product_id
       WHERE p.type = 'standard' AND p.status = 'active' AND v.stock <= COALESCE(v.low_stock_threshold, ?)
       ORDER BY v.stock, p.name`
    ).bind(int(s, 'low_stock_threshold'), int(s, 'low_stock_threshold')),
    db.prepare("SELECT * FROM orders WHERE status <> 'expired' ORDER BY id DESC LIMIT 8"),
    db.prepare(
      `SELECT i.product_name AS name, SUM(i.qty) AS qty, SUM(i.qty * i.unit_price_cents) AS revenue
       FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.status IN ${SALE_STATUSES} AND o.paid_at >= datetime('now', '-30 days')
       GROUP BY i.product_name ORDER BY qty DESC LIMIT 5`
    ),
  ]);

  // Bucket recent sales by calendar day in the store's timezone.
  const now = new Date();
  const today = storeDay(now);
  const byDay = new Map<string, { cents: number; n: number }>();
  for (const r of recentPaid.results as { total_cents: number; paid_at: string }[]) {
    const day = storeDay(parseDbDate(r.paid_at)!);
    const cur = byDay.get(day) ?? { cents: 0, n: 0 };
    cur.cents += r.total_cents;
    cur.n += 1;
    byDay.set(day, cur);
  }
  const days: string[] = [];
  for (let i = 29; i >= 0; i--) days.push(storeDay(new Date(now.getTime() - i * 86400000)));
  const sum = (list: string[]) => list.reduce((acc, d) => ({ cents: acc.cents + (byDay.get(d)?.cents ?? 0), n: acc.n + (byDay.get(d)?.n ?? 0) }), { cents: 0, n: 0 });
  const week = sum(days.slice(-7));
  const month = sum(days);
  const all = allTime.results[0] as { cents: number; n: number };

  const d: DashboardData = {
    revenue: { today: byDay.get(today)?.cents ?? 0, week: week.cents, month: month.cents, all: all.cents },
    orders: { today: byDay.get(today)?.n ?? 0, week: week.n, month: month.n, all: all.n },
    awaitingShipment: (awaiting.results[0] as { n: number }).n,
    lowStock: low.results as DashboardData['lowStock'],
    recent: recent.results as Order[],
    topSellers: top.results as DashboardData['topSellers'],
    daily: days.map((day) => ({ day: day.slice(5), cents: byDay.get(day)?.cents ?? 0 })),
  };

  const setup: string[] = [];
  if (!c.env.STRIPE_SECRET_KEY) setup.push('Add your Stripe secret key (STRIPE_SECRET_KEY) so customers can check out.');
  if (!c.env.STRIPE_WEBHOOK_SECRET) setup.push('Add the Stripe webhook secret (STRIPE_WEBHOOK_SECRET) so paid orders are recorded.');
  if (!c.env.RESEND_API_KEY) setup.push('Add a Resend API key (RESEND_API_KEY) to send order emails.');
  if (!s.admin_notify_email) setup.push('Set an email for new-order notifications in Settings.');
  return c.html(<Dashboard {...b} d={d} setup={setup} />);
});

/* --------------------------------- Orders --------------------------------- */

const ORDER_FILTERS: Record<string, string> = {
  paid: "status = 'paid'",
  shipped: "status IN ('shipped','delivered')",
  completed: `status IN ${SALE_STATUSES}`,
  pending: "status = 'pending'",
  closed: "status IN ('cancelled','refunded','expired')",
  all: '1 = 1',
};
const PAGE_SIZE = 50;

admin.get('/admin/orders', async (c) => {
  const b = await base(c);
  const status = c.req.query('status') && ORDER_FILTERS[c.req.query('status')!] ? c.req.query('status')! : 'paid';
  const q = (c.req.query('q') ?? '').trim();
  const page = Math.max(1, parseInt(c.req.query('page') ?? '1', 10) || 1);
  const params: unknown[] = [];
  let where = ORDER_FILTERS[status];
  if (q) {
    where += ' AND (public_id = ? OR email LIKE ? OR customer_name LIKE ?)';
    params.push(q.replace(/^#/, '').toUpperCase(), `%${q}%`, `%${q}%`);
  }
  const { results } = await c.env.DB.prepare(`SELECT * FROM orders WHERE ${where} ORDER BY id ${status === 'paid' ? 'ASC' : 'DESC'} LIMIT ? OFFSET ?`)
    .bind(...params, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE)
    .all<Order>();
  return c.html(<OrdersList {...b} orders={results.slice(0, PAGE_SIZE)} status={status} q={q} page={page} hasMore={results.length > PAGE_SIZE} />);
});

async function getOrder(c: C) {
  const id = parseInt(c.req.param('id') ?? '', 10);
  return Number.isFinite(id) ? c.env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<Order>() : null;
}

admin.get('/admin/orders/:id{[0-9]+}', async (c) => {
  const b = await base(c);
  const order = await getOrder(c);
  if (!order) return c.notFound();
  return c.html(<OrderDetail {...b} order={order} items={await getOrderItems(c.env, order.id)} />);
});

admin.post('/admin/orders/:id{[0-9]+}/ship', async (c) => {
  const order = await getOrder(c);
  if (!order || !['paid', 'shipped'].includes(order.status)) return c.notFound();
  const form = await c.req.formData();
  const carrier = CARRIERS[str(form, 'carrier')] ? str(form, 'carrier') : 'other';
  const tracking = str(form, 'tracking_number').slice(0, 100) || null;
  await c.env.DB.prepare(
    `UPDATE orders SET status = 'shipped', carrier = ?, tracking_number = ?, shipped_at = COALESCE(shipped_at, datetime('now')),
     updated_at = datetime('now') WHERE id = ?`
  )
    .bind(carrier, tracking, order.id)
    .run();
  if (form.get('notify') === '1') {
    const updated = (await getOrder(c))!;
    const s = await getSettings(c.env);
    c.executionCtx.waitUntil(getOrderItems(c.env, order.id).then((items) => sendShippedEmail(c.env, s, updated, items)));
  }
  return back(c, `/admin/orders/${order.id}`, 'shipped');
});

admin.post('/admin/orders/:id{[0-9]+}/status', async (c) => {
  const order = await getOrder(c);
  if (!order) return c.notFound();
  const form = await c.req.formData();
  const status = str(form, 'status');
  if (!['paid', 'shipped', 'delivered', 'cancelled', 'refunded'].includes(status)) return back(c, `/admin/orders/${order.id}`, 'invalid');
  await c.env.DB.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(status, order.id).run();
  if (form.get('restock') === '1') await releaseStock(c.env, order.id);
  return back(c, `/admin/orders/${order.id}`, 'status');
});

admin.post('/admin/orders/:id{[0-9]+}/notes', async (c) => {
  const order = await getOrder(c);
  if (!order) return c.notFound();
  const form = await c.req.formData();
  await c.env.DB.prepare("UPDATE orders SET notes = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(str(form, 'notes').slice(0, 5000) || null, order.id)
    .run();
  return back(c, `/admin/orders/${order.id}`, 'saved');
});

/* -------------------------------- Products -------------------------------- */

admin.get('/admin/products', async (c) => {
  const b = await base(c);
  const products = await loadProducts(c.env, b.s, { order: "CASE p.status WHEN 'active' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, p.sort_order, p.id" });
  return c.html(<ProductsList {...b} products={products} />);
});

async function variantOptions(c: C, excludeProductId?: number) {
  const { results } = await c.env.DB.prepare(
    `SELECT v.id, p.name AS product, v.name AS variant FROM variants v JOIN products p ON p.id = v.product_id
     WHERE p.type = 'standard' AND p.id <> ? ORDER BY p.name, v.sort_order, v.id`
  )
    .bind(excludeProductId ?? 0)
    .all<{ id: number; product: string; variant: string }>();
  return results.map((r) => ({ id: r.id, label: r.variant === 'Default' ? r.product : `${r.product} \u2014 ${r.variant}` }));
}

admin.get('/admin/products/new', async (c) => {
  const b = await base(c);
  return c.html(<ProductForm {...b} p={null} variantOptions={[]} />);
});

admin.get('/admin/products/:id{[0-9]+}', async (c) => {
  const b = await base(c);
  const p = await loadProductById(c.env, b.s, Number(c.req.param('id')));
  if (!p) return c.notFound();
  return c.html(<ProductForm {...b} p={p} variantOptions={p.type === 'bundle' ? await variantOptions(c, p.id) : []} />);
});

interface ProductFields {
  name: string;
  slug: string;
  description: string;
  price_cents: number;
  compare_at_cents: number | null;
  status: string;
  sold_out_behavior: string;
  featured: number;
  sort_order: number;
  seo_title: string | null;
  seo_description: string | null;
}

function parseProduct(form: FormData): ProductFields | null {
  const name = str(form, 'name').slice(0, 120);
  const price = parseMoney(str(form, 'price'));
  const compareRaw = str(form, 'compare_at');
  const compare = compareRaw ? parseMoney(compareRaw) : null;
  const status = str(form, 'status');
  const behavior = str(form, 'sold_out_behavior');
  if (!name || price == null || (compareRaw && compare == null)) return null;
  if (!['active', 'draft', 'archived'].includes(status) || !['sold_out', 'hidden', 'backorder'].includes(behavior)) return null;
  return {
    name,
    slug: slugify(str(form, 'slug') || name),
    description: str(form, 'description').slice(0, 10000),
    price_cents: price,
    compare_at_cents: compare,
    status,
    sold_out_behavior: behavior,
    featured: form.get('featured') === '1' ? 1 : 0,
    sort_order: parseIntOrNull(str(form, 'sort_order')) ?? 100,
    seo_title: str(form, 'seo_title').slice(0, 70) || null,
    seo_description: str(form, 'seo_description').slice(0, 170) || null,
  };
}

function conflictMessage(err: unknown): string | null {
  const m = String((err as Error)?.message ?? err);
  if (m.includes('INSUFFICIENT_STOCK')) return 'stock_conflict';
  if (m.includes('variants.sku') || m.includes('variants_sku')) return 'sku_conflict';
  if (m.includes('products.slug')) return 'slug_conflict';
  return null;
}

admin.post('/admin/products', async (c) => {
  const form = await c.req.formData();
  const f = parseProduct(form);
  if (!f) return back(c, '/admin/products/new', 'invalid');
  const s = await getSettings(c.env);
  const type = flag(s, 'feature_bundles') && str(form, 'type') === 'bundle' ? 'bundle' : 'standard';
  const variants = rows(form, 'v').filter((v) => v.name?.trim() && v.delete !== '1');
  const slugRef = '(SELECT id FROM products WHERE slug = ?)';
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO products (slug, name, description, type, price_cents, compare_at_cents, status, sold_out_behavior, featured, sort_order, seo_title, seo_description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(f.slug, f.name, f.description, type, f.price_cents, f.compare_at_cents, f.status, f.sold_out_behavior, f.featured, f.sort_order, f.seo_title, f.seo_description),
      ...(variants.length ? variants : [{ name: 'Default' } as Record<string, string>]).slice(0, type === 'bundle' ? 1 : 100).map((v, i) =>
        c.env.DB.prepare(`INSERT INTO variants (product_id, name, sku, price_cents, stock, low_stock_threshold, sort_order) VALUES (${slugRef}, ?, ?, ?, ?, ?, ?)`).bind(
          f.slug,
          v.name.trim().slice(0, 80),
          v.sku?.trim() || null,
          parseMoney(v.price ?? ''),
          type === 'bundle' ? 0 : Math.max(0, parseIntOrNull(v.stock) ?? 0),
          parseIntOrNull(v.low),
          i
        )
      ),
    ]);
  } catch (err) {
    const msg = conflictMessage(err);
    if (msg) return back(c, '/admin/products/new', msg);
    throw err;
  }
  const row = await c.env.DB.prepare('SELECT id FROM products WHERE slug = ?').bind(f.slug).first<{ id: number }>();
  return back(c, `/admin/products/${row!.id}`, 'created');
});

admin.post('/admin/products/:id{[0-9]+}', async (c) => {
  const id = Number(c.req.param('id'));
  const s = await getSettings(c.env);
  const existing = await loadProductById(c.env, s, id);
  if (!existing) return c.notFound();
  const form = await c.req.formData();
  const f = parseProduct(form);
  const here = `/admin/products/${id}`;
  if (!f) return back(c, here, 'invalid');

  const db = c.env.DB;
  const stmts: D1PreparedStatement[] = [
    db.prepare(
      `UPDATE products SET slug = ?, name = ?, description = ?, price_cents = ?, compare_at_cents = ?, status = ?, sold_out_behavior = ?,
       featured = ?, sort_order = ?, seo_title = ?, seo_description = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(f.slug, f.name, f.description, f.price_cents, f.compare_at_cents, f.status, f.sold_out_behavior, f.featured, f.sort_order, f.seo_title, f.seo_description, id),
  ];

  const isBundle = existing.type === 'bundle';
  const existingIds = new Set(existing.variants.map((v) => v.id));
  const submitted = rows(form, 'v');
  const keep = submitted.filter((v) => v.delete !== '1' && v.name?.trim());
  if (!keep.length) return back(c, here, 'invalid');

  submitted.forEach((v, i) => {
    const vid = parseIntOrNull(v.id);
    if (vid && !existingIds.has(vid)) return; // not this product's variant
    if (vid && (v.delete === '1' || !v.name?.trim())) {
      stmts.push(db.prepare('DELETE FROM variants WHERE id = ? AND product_id = ?').bind(vid, id));
      return;
    }
    if (!v.name?.trim()) return;
    const price = v.price?.trim() ? parseMoney(v.price) : null;
    const low = parseIntOrNull(v.low ?? '');
    const sku = v.sku?.trim() || null;
    const name = v.name.trim().slice(0, 80);
    if (vid) {
      // Apply the change as a delta so orders placed while the page was open aren't overwritten.
      const delta = isBundle ? 0 : (parseIntOrNull(v.stock) ?? 0) - (parseIntOrNull(v.stock_orig) ?? 0);
      stmts.push(
        db.prepare('UPDATE variants SET name = ?, sku = ?, price_cents = ?, low_stock_threshold = ?, sort_order = ?, stock = stock + ? WHERE id = ? AND product_id = ?').bind(
          name,
          sku,
          price,
          low,
          i,
          delta,
          vid,
          id
        )
      );
    } else if (!isBundle) {
      stmts.push(
        db.prepare('INSERT INTO variants (product_id, name, sku, price_cents, stock, low_stock_threshold, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
          id,
          name,
          sku,
          price,
          Math.max(0, parseIntOrNull(v.stock) ?? 0),
          low,
          i
        )
      );
    }
  });

  // Image alt text and order.
  const imageIds = new Set(existing.images.map((i) => i.id));
  for (const img of rows(form, 'img')) {
    const iid = parseIntOrNull(img.id);
    if (!iid || !imageIds.has(iid)) continue;
    stmts.push(db.prepare('UPDATE product_images SET alt = ?, sort_order = ? WHERE id = ?').bind((img.alt ?? '').slice(0, 200), parseIntOrNull(img.sort) ?? 0, iid));
  }

  // Bundle contents.
  if (isBundle && flag(s, 'feature_bundles')) {
    const items = new Map<number, number>();
    for (const b of rows(form, 'b')) {
      const vid = parseIntOrNull(b.variant);
      const qty = parseIntOrNull(b.qty);
      if (vid && qty && qty > 0) items.set(vid, (items.get(vid) ?? 0) + qty);
    }
    stmts.push(db.prepare('DELETE FROM bundle_items WHERE bundle_id = ?').bind(id));
    for (const [vid, qty] of items) {
      stmts.push(
        db.prepare(
          "INSERT INTO bundle_items (bundle_id, variant_id, qty) SELECT ?, v.id, ? FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ? AND p.type = 'standard'"
        ).bind(id, qty, vid)
      );
    }
  }

  try {
    await db.batch(stmts);
  } catch (err) {
    const msg = conflictMessage(err);
    if (msg) return back(c, here, msg);
    throw err;
  }
  return back(c, here, 'saved');
});

admin.post('/admin/products/:id{[0-9]+}/delete', async (c) => {
  const id = Number(c.req.param('id'));
  const { results: images } = await c.env.DB.prepare('SELECT r2_key, thumb_key FROM product_images WHERE product_id = ?')
    .bind(id)
    .all<{ r2_key: string; thumb_key: string | null }>();
  await c.env.DB.prepare('DELETE FROM products WHERE id = ?').bind(id).run();
  const keys = images.flatMap((i) => [i.r2_key, i.thumb_key]).filter((k): k is string => !!k);
  if (keys.length) c.executionCtx.waitUntil(c.env.IMAGES.delete(keys));
  return back(c, '/admin/products', 'deleted');
});

/* --------------------------------- Images --------------------------------- */

const IMAGE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

admin.post('/admin/products/:id{[0-9]+}/images', async (c) => {
  const id = Number(c.req.param('id'));
  const here = `/admin/products/${id}`;
  const exists = await c.env.DB.prepare('SELECT id FROM products WHERE id = ?').bind(id).first();
  if (!exists) return c.notFound();
  const form = await c.req.formData();
  // The admin page resizes photos in the browser and sends "full" + "thumb" pairs.
  // Without JavaScript, plain "files" are stored as-is.
  const fulls = form.getAll('full').filter((f): f is File => f instanceof File);
  const thumbs = form.getAll('thumb').filter((f): f is File => f instanceof File);
  const plain = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  const dims = form.getAll('dims').map(String);
  const pairs = fulls.length ? fulls.map((f, i) => ({ full: f, thumb: thumbs[i] ?? null, dims: dims[i] })) : plain.map((f) => ({ full: f, thumb: null, dims: '' }));
  if (!pairs.length || pairs.some((p) => !IMAGE_TYPES[p.full.type] || p.full.size > MAX_IMAGE_BYTES)) {
    return c.req.header('accept')?.includes('application/json') ? c.json({ error: 'upload_failed' }, 400) : back(c, here, 'upload_failed');
  }
  const maxSort = await c.env.DB.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM product_images WHERE product_id = ?').bind(id).first<{ m: number }>();
  let sort = (maxSort?.m ?? -1) + 1;
  const stmts: D1PreparedStatement[] = [];
  for (const p of pairs) {
    const uid = crypto.randomUUID();
    const key = `products/${id}/${uid}.${IMAGE_TYPES[p.full.type]}`;
    await c.env.IMAGES.put(key, await p.full.arrayBuffer(), { httpMetadata: { contentType: p.full.type } });
    let thumbKey: string | null = null;
    if (p.thumb && IMAGE_TYPES[p.thumb.type]) {
      thumbKey = `products/${id}/${uid}-thumb.${IMAGE_TYPES[p.thumb.type]}`;
      await c.env.IMAGES.put(thumbKey, await p.thumb.arrayBuffer(), { httpMetadata: { contentType: p.thumb.type } });
    }
    const [w, h] = (p.dims || '').split('x').map((n) => parseInt(n, 10));
    stmts.push(
      c.env.DB.prepare('INSERT INTO product_images (product_id, r2_key, thumb_key, width, height, sort_order) VALUES (?, ?, ?, ?, ?, ?)').bind(
        id,
        key,
        thumbKey,
        Number.isFinite(w) ? w : null,
        Number.isFinite(h) ? h : null,
        sort++
      )
    );
  }
  stmts.push(c.env.DB.prepare("UPDATE products SET updated_at = datetime('now') WHERE id = ?").bind(id));
  await c.env.DB.batch(stmts);
  return c.req.header('accept')?.includes('application/json') ? c.json({ ok: true }) : back(c, here, 'uploaded');
});

admin.post('/admin/images/:id{[0-9]+}/delete', async (c) => {
  const img = await c.env.DB.prepare('SELECT * FROM product_images WHERE id = ?')
    .bind(Number(c.req.param('id')))
    .first<{ id: number; product_id: number; r2_key: string; thumb_key: string | null }>();
  if (!img) return c.notFound();
  await c.env.DB.prepare('DELETE FROM product_images WHERE id = ?').bind(img.id).run();
  c.executionCtx.waitUntil(c.env.IMAGES.delete([img.r2_key, ...(img.thumb_key ? [img.thumb_key] : [])]));
  return back(c, `/admin/products/${img.product_id}`, 'deleted');
});

/* -------------------------------- Inventory ------------------------------- */

async function inventoryRows(c: C, s: Settings, filter: string): Promise<InventoryRow[]> {
  const t = int(s, 'low_stock_threshold');
  const cond = filter === 'low' ? 'AND v.stock <= COALESCE(v.low_stock_threshold, ?1)' : filter === 'out' ? 'AND v.stock <= 0' : '';
  const { results } = await c.env.DB.prepare(
    `SELECT v.id AS variant_id, p.id AS product_id, p.name AS product, p.status, p.sold_out_behavior, v.name AS variant, v.sku, v.stock,
            COALESCE(v.low_stock_threshold, ?1) AS threshold, COALESCE(v.price_cents, p.price_cents) AS price
     FROM variants v JOIN products p ON p.id = v.product_id
     WHERE p.type = 'standard' ${cond}
     ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, p.sort_order, p.id, v.sort_order, v.id`
  )
    .bind(t)
    .all<InventoryRow>();
  return results;
}

admin.get('/admin/inventory', async (c) => {
  const b = await base(c);
  const filter = ['all', 'low', 'out'].includes(c.req.query('filter') ?? '') ? c.req.query('filter')! : 'all';
  return c.html(<InventoryPage {...b} rows={await inventoryRows(c, b.s, filter)} filter={filter} />);
});

admin.post('/admin/inventory', async (c) => {
  const filter = ['all', 'low', 'out'].includes(c.req.query('filter') ?? '') ? c.req.query('filter')! : 'all';
  const form = await c.req.formData();
  const stmts = rows(form, 'r')
    .map((r) => ({ id: parseIntOrNull(r.id), delta: (parseIntOrNull(r.stock) ?? 0) - (parseIntOrNull(r.orig) ?? 0) }))
    .filter((r) => r.id && r.delta !== 0)
    .map((r) => c.env.DB.prepare('UPDATE variants SET stock = stock + ? WHERE id = ?').bind(r.delta, r.id));
  try {
    if (stmts.length) await c.env.DB.batch(stmts);
  } catch (err) {
    const msg = conflictMessage(err);
    if (msg) return back(c, `/admin/inventory?filter=${filter}`, msg);
    throw err;
  }
  return back(c, `/admin/inventory?filter=${filter}`, 'saved');
});

/* -------------------------------- Discounts ------------------------------- */

admin.get('/admin/discounts', async (c) => {
  const b = await base(c);
  const { results } = await c.env.DB.prepare('SELECT * FROM discount_codes ORDER BY active DESC, id DESC').all<DiscountCode>();
  return c.html(<DiscountsPage {...b} codes={results} />);
});

admin.post('/admin/discounts', async (c) => {
  const form = await c.req.formData();
  const code = str(form, 'code').toUpperCase();
  const kind = str(form, 'kind') === 'fixed' ? 'fixed' : 'percent';
  const value = kind === 'fixed' ? parseMoney(str(form, 'value')) : parseIntOrNull(str(form, 'value'));
  const minRaw = str(form, 'min_subtotal');
  const min = minRaw ? parseMoney(minRaw) : 0;
  const maxUses = parseIntOrNull(str(form, 'max_uses'));
  const expires = str(form, 'expires_at');
  if (!/^[A-Z0-9_-]{3,32}$/.test(code) || !value || value <= 0 || (kind === 'percent' && value > 100) || min == null) {
    return back(c, '/admin/discounts', 'invalid');
  }
  try {
    await c.env.DB.prepare('INSERT INTO discount_codes (code, kind, value, min_subtotal_cents, max_uses, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(code, kind, value, min, maxUses && maxUses > 0 ? maxUses : null, /^\d{4}-\d{2}-\d{2}$/.test(expires) ? `${expires}T23:59:59-05:00` : null)
      .run();
  } catch (err) {
    if (String(err).includes('UNIQUE')) return back(c, '/admin/discounts', 'code_conflict');
    throw err;
  }
  return back(c, '/admin/discounts', 'saved');
});

admin.post('/admin/discounts/:id{[0-9]+}/toggle', async (c) => {
  await c.env.DB.prepare('UPDATE discount_codes SET active = 1 - active WHERE id = ?').bind(Number(c.req.param('id'))).run();
  return back(c, '/admin/discounts', 'saved');
});

admin.post('/admin/discounts/:id{[0-9]+}/delete', async (c) => {
  await c.env.DB.prepare('DELETE FROM discount_codes WHERE id = ?').bind(Number(c.req.param('id'))).run();
  return back(c, '/admin/discounts', 'deleted');
});

/* -------------------------------- Settings -------------------------------- */

const MONEY_SETTINGS: SettingKey[] = ['shipping_flat_cents', 'shipping_free_over_cents'];
const INT_SETTINGS: SettingKey[] = ['shipping_min_days', 'shipping_max_days', 'low_stock_threshold'];
const BOOL_SETTINGS: SettingKey[] = ['stripe_automatic_tax', 'feature_discounts', 'feature_bundles'];

admin.get('/admin/settings', async (c) => {
  const b = await base(c);
  const key = c.env.STRIPE_SECRET_KEY ?? '';
  const system = [
    { label: 'Stripe secret key', ok: !!key, detail: key ? (key.startsWith('sk_live_') || key.startsWith('rk_live_') ? 'Live mode' : 'Test mode') : 'Checkout is disabled until this is set.' },
    { label: 'Stripe webhook secret', ok: !!c.env.STRIPE_WEBHOOK_SECRET, detail: `Webhook URL: ${c.env.SITE_URL.replace(/\/$/, '')}/api/stripe/webhook` },
    { label: 'Resend API key', ok: !!c.env.RESEND_API_KEY, detail: 'Needed for order confirmation and shipping emails.' },
    { label: 'Site URL', ok: !!c.env.SITE_URL, detail: c.env.SITE_URL },
  ];
  return c.html(<SettingsPage {...b} system={system} />);
});

admin.post('/admin/settings', async (c) => {
  const form = await c.req.formData();
  const updates: Partial<Settings> = {};
  for (const key of Object.keys(SETTING_DEFAULTS) as SettingKey[]) {
    const all = form.getAll(key).map(String);
    if (!all.length) continue;
    let value = all[all.length - 1].trim(); // checkbox wins over its hidden "0"
    if (MONEY_SETTINGS.includes(key)) {
      const cents = parseMoney(value || '0');
      if (cents == null) return back(c, '/admin/settings', 'invalid');
      value = String(cents);
    } else if (INT_SETTINGS.includes(key)) {
      const n = parseIntOrNull(value);
      if (n == null || n < 0) return back(c, '/admin/settings', 'invalid');
      value = String(n);
    } else if (BOOL_SETTINGS.includes(key)) {
      value = value === '1' ? '1' : '0';
    }
    updates[key] = value.slice(0, 5000);
  }
  await saveSettings(c.env, updates);
  return back(c, '/admin/settings', 'saved');
});

/* ---------------------------------- CSV ----------------------------------- */

admin.get('/admin/export/orders.csv', async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT * FROM orders WHERE status <> 'expired' ORDER BY id DESC`).all<Order>();
  const { results: items } = await c.env.DB.prepare(
    `SELECT order_id, product_name, variant_name, sku, qty FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE status <> 'expired')`
  ).all<{ order_id: number; product_name: string; variant_name: string; sku: string | null; qty: number }>();
  const byOrder = new Map<number, string[]>();
  for (const i of items) {
    const label = `${i.qty}x ${i.product_name}${i.variant_name !== 'Default' ? ` (${i.variant_name})` : ''}`;
    byOrder.set(i.order_id, [...(byOrder.get(i.order_id) ?? []), label]);
  }
  const csv = toCsv(
    ['Order', 'Created (UTC)', 'Paid (UTC)', 'Status', 'Customer', 'Email', 'Phone', 'Ship to', 'Address', 'Items', 'Subtotal', 'Discount', 'Discount code', 'Shipping', 'Tax', 'Total', 'Carrier', 'Tracking'],
    results.map((o) => [
      o.public_id,
      o.created_at,
      o.paid_at,
      o.status,
      o.customer_name,
      o.email,
      o.phone,
      o.shipping_name,
      formatAddress(o.shipping_address).join(', '),
      (byOrder.get(o.id) ?? []).join('; '),
      (o.subtotal_cents / 100).toFixed(2),
      (o.discount_cents / 100).toFixed(2),
      o.discount_code,
      (o.shipping_cents / 100).toFixed(2),
      (o.tax_cents / 100).toFixed(2),
      (o.total_cents / 100).toFixed(2),
      o.carrier ? CARRIERS[o.carrier]?.label ?? o.carrier : '',
      o.tracking_number,
    ])
  );
  return c.body(csv, 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="sfaa-orders-${storeDay(new Date())}.csv"`,
  });
});

admin.get('/admin/export/inventory.csv', async (c) => {
  const s = await getSettings(c.env);
  const rowsAll = await inventoryRows(c, s, 'all');
  const csv = toCsv(
    ['Product', 'Variant', 'SKU', 'Price', 'Stock', 'Low alert at', 'Status', 'When sold out'],
    rowsAll.map((r) => [r.product, r.variant, r.sku, (r.price / 100).toFixed(2), r.stock, r.threshold, r.status, r.sold_out_behavior])
  );
  return c.body(csv, 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="sfaa-inventory-${storeDay(new Date())}.csv"`,
  });
});
