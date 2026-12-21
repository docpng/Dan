import { Hono } from 'hono';
import { getSettings } from './lib/settings';
import { reconcilePendingOrders } from './lib/orders';
import { admin } from './routes/admin';
import { onOrderPaid, store } from './routes/store';
import type { AppEnv, Env } from './types';
import { NotFoundPage } from './views/store/pages';

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  // Redirect www to the bare domain so search engines see one canonical host.
  const url = new URL(c.req.url);
  if (url.hostname.startsWith('www.')) {
    url.hostname = url.hostname.slice(4);
    return c.redirect(url.toString(), 301);
  }
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (url.protocol === 'https:') c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
});

app.route('/', admin);
app.route('/', store);

app.notFound(async (c) => {
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'Not found' }, 404);
  const s = await getSettings(c.env);
  return c.html(<NotFoundPage s={s} siteUrl={c.env.SITE_URL.replace(/\/$/, '')} />, 404);
});

app.onError((err, c) => {
  console.error(err);
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'Something went wrong.' }, 500);
  return c.text('Something went wrong. Please try again.', 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      Promise.all([
        reconcilePendingOrders(env, (order) => onOrderPaid(env, order)),
        env.DB.prepare('DELETE FROM login_attempts WHERE first_at < ?').bind(Math.floor(Date.now() / 1000) - 86400).run(),
      ])
    );
  },
} satisfies ExportedHandler<Env>;
