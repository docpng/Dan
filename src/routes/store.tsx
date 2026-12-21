import { Hono } from 'hono';
import { loadProductBySlug, loadStorefront } from '../lib/catalog';
import { sendOrderEmails } from '../lib/email';
import {
  OutOfStockError,
  cancelPendingCheckout,
  createPendingOrder,
  expireOrder,
  getOrderBySession,
  getOrderItems,
  markOrderPaid,
  normalizeCartInput,
  priceCart,
  releaseStock,
  startCheckout,
} from '../lib/orders';
import { getSettings } from '../lib/settings';
import { type CheckoutSession, verifyWebhook } from '../lib/stripe';
import type { AppEnv, Env, Order } from '../types';
import { CartPage, HomePage, NotFoundPage, OrderStatusPage, PolicyPage, ProductPage, SuccessPage } from '../views/store/pages';

export const store = new Hono<AppEnv>();

const site = (env: Env) => env.SITE_URL.replace(/\/$/, '');

// Short edge cache for public HTML so the store stays fast but stock changes show up quickly.
const PUBLIC_HTML_CACHE = 'public, max-age=0, s-maxage=30, stale-while-revalidate=60';

store.get('/', async (c) => {
  const s = await getSettings(c.env);
  const products = await loadStorefront(c.env, s);
  c.header('Cache-Control', PUBLIC_HTML_CACHE);
  return c.html(<HomePage s={s} siteUrl={site(c.env)} products={products} />);
});

store.get('/products/:slug', async (c) => {
  const s = await getSettings(c.env);
  const p = await loadProductBySlug(c.env, s, c.req.param('slug'));
  if (!p || !p.variants.length) return c.html(<NotFoundPage s={s} siteUrl={site(c.env)} />, 404);
  c.header('Cache-Control', PUBLIC_HTML_CACHE);
  return c.html(<ProductPage s={s} siteUrl={site(c.env)} p={p} />);
});

store.get('/cart', async (c) => {
  const s = await getSettings(c.env);
  return c.html(<CartPage s={s} siteUrl={site(c.env)} />);
});

store.get('/checkout/success', async (c) => {
  const s = await getSettings(c.env);
  const sessionId = c.req.query('session_id') ?? '';
  const order = sessionId.startsWith('cs_') ? await getOrderBySession(c.env, sessionId) : null;
  const items = order ? await getOrderItems(c.env, order.id) : [];
  c.header('Cache-Control', 'no-store');
  return c.html(<SuccessPage s={s} siteUrl={site(c.env)} order={order} items={items} />);
});

store.get('/order-status', async (c) => {
  const s = await getSettings(c.env);
  return c.html(<OrderStatusPage s={s} siteUrl={site(c.env)} orderNo={c.req.query('order') ?? ''} />);
});

store.post('/order-status', async (c) => {
  const s = await getSettings(c.env);
  const form = await c.req.formData();
  const orderNo = String(form.get('order') ?? '').trim().replace(/^#/, '').toUpperCase();
  const email = String(form.get('email') ?? '').trim();
  const order = await c.env.DB.prepare(
    "SELECT * FROM orders WHERE public_id = ? AND email = ? COLLATE NOCASE AND status NOT IN ('pending', 'expired')"
  )
    .bind(orderNo, email)
    .first<Order>();
  c.header('Cache-Control', 'no-store');
  if (!order) {
    return c.html(
      <OrderStatusPage s={s} siteUrl={site(c.env)} orderNo={orderNo} email={email} error="We couldn't find an order with that number and email." />,
      404
    );
  }
  const items = await getOrderItems(c.env, order.id);
  return c.html(<OrderStatusPage s={s} siteUrl={site(c.env)} order={order} items={items} />);
});

store.get('/shipping-returns', async (c) => {
  const s = await getSettings(c.env);
  c.header('Cache-Control', PUBLIC_HTML_CACHE);
  return c.html(<PolicyPage s={s} siteUrl={site(c.env)} />);
});

store.get('/robots.txt', (c) =>
  c.text(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nDisallow: /cart\nDisallow: /checkout/\n\nSitemap: ${site(c.env)}/sitemap.xml\n`)
);

store.get('/sitemap.xml', async (c) => {
  const s = await getSettings(c.env);
  const products = await loadStorefront(c.env, s);
  const base = site(c.env);
  const urls = [
    { loc: `${base}/`, lastmod: undefined as string | undefined },
    { loc: `${base}/shipping-returns`, lastmod: undefined },
    ...products.map((p) => ({ loc: `${base}/products/${p.slug}`, lastmod: p.updated_at.slice(0, 10) })),
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`)
    .join('\n')}\n</urlset>\n`;
  return c.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
});

// Product photos from R2. Keys include a random id, so they can be cached forever.
store.get('/images/:key{.+}', async (c) => {
  const obj = await c.env.IMAGES.get(c.req.param('key'));
  if (!obj) return c.notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('ETag', obj.httpEtag);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  return new Response(obj.body, { headers });
});

// Neutral placeholder for products without photos.
store.get('/placeholder/:id{[0-9]+\\.svg}', (c) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16211b"/><stop offset="1" stop-color="#0b0f0c"/></linearGradient></defs><rect width="600" height="600" fill="url(#g)"/><g fill="none" stroke="#04945f" stroke-width="6" opacity=".55"><path d="M300 170 430 300 300 430 170 300Z"/><path d="M230 330c30-18 50-18 70 0s40 18 70 0" stroke-linecap="round"/></g><text x="300" y="490" fill="#5d6f64" font-family="Georgia,serif" font-size="22" text-anchor="middle" letter-spacing="4">PHOTO COMING SOON</text></svg>`;
  return c.body(svg, 200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
});

/* ------------------------------- JSON API -------------------------------- */

store.post('/api/cart', async (c) => {
  const s = await getSettings(c.env);
  const body = await c.req.json().catch(() => ({}));
  const cart = await priceCart(c.env, s, normalizeCartInput(body.items), body.code);
  c.header('Cache-Control', 'no-store');
  return c.json({
    ...cart,
    discountCode: cart.discountCode ? { code: cart.discountCode.code } : null,
  });
});

store.post('/api/checkout', async (c) => {
  const s = await getSettings(c.env);
  const body = await c.req.json().catch(() => ({}));
  const cart = await priceCart(c.env, s, normalizeCartInput(body.items), body.code);
  if (!cart.lines.length) return c.json({ error: 'Your cart is empty.' }, 400);
  if (!cart.ok) return c.json({ error: 'Some items in your cart are no longer available in that quantity.', cart }, 409);
  if (body.code && cart.discountError) return c.json({ error: cart.discountError }, 400);

  let order: { id: number; publicId: string };
  try {
    order = await createPendingOrder(c.env, cart);
  } catch (err) {
    if (err instanceof OutOfStockError) return c.json({ error: 'Sorry, something in your cart just sold out. Please review your cart.' }, 409);
    console.error('createPendingOrder failed', err);
    return c.json({ error: 'Could not start checkout. Please try again.' }, 500);
  }

  try {
    const url = await startCheckout(c.env, s, cart, order);
    return c.json({ url });
  } catch (err) {
    console.error('Stripe checkout failed', err);
    await releaseStock(c.env, order.id);
    await c.env.DB.prepare("UPDATE orders SET status = 'cancelled', notes = ? WHERE id = ?")
      .bind(`Checkout could not start: ${(err as Error).message}`.slice(0, 500), order.id)
      .run();
    return c.json({ error: 'Payment is temporarily unavailable. Please try again in a few minutes.' }, 502);
  }
});

store.post('/api/checkout/cancel', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = String(body.order ?? '').toUpperCase();
  if (/^[A-Z0-9]{8}$/.test(id)) await cancelPendingCheckout(c.env, id);
  return c.json({ ok: true });
});

export async function onOrderPaid(env: Env, order: Order) {
  const s = await getSettings(env);
  const items = await getOrderItems(env, order.id);
  await sendOrderEmails(env, s, order, items);
}

store.post('/api/stripe/webhook', async (c) => {
  const payload = await c.req.text();
  if (!(await verifyWebhook(c.env, payload, c.req.header('stripe-signature') ?? null))) {
    return c.text('Invalid signature', 400);
  }
  const event = JSON.parse(payload) as { type: string; data: { object: any } };
  const obj = event.data.object;

  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const paid = await markOrderPaid(c.env, obj as CheckoutSession);
      if (paid) c.executionCtx.waitUntil(onOrderPaid(c.env, paid));
      break;
    }
    case 'checkout.session.expired':
    case 'checkout.session.async_payment_failed':
      await expireOrder(c.env, obj.id);
      break;
    case 'charge.refunded': {
      // Full refunds made in the Stripe dashboard mark the order refunded.
      // Stock is not returned automatically; use "Restock" on the order if the items came back.
      if (obj.payment_intent && obj.amount_refunded >= obj.amount) {
        await c.env.DB.prepare(
          "UPDATE orders SET status = 'refunded', updated_at = datetime('now') WHERE stripe_payment_intent = ? AND status NOT IN ('refunded')"
        )
          .bind(obj.payment_intent)
          .run();
      }
      break;
    }
  }
  return c.json({ received: true });
});
