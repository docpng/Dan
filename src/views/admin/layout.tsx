import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import type { Settings } from '../../lib/settings';
import { flag } from '../../lib/settings';

export const FLASH: Record<string, { text: string; kind?: 'error' }> = {
  saved: { text: 'Saved.' },
  created: { text: 'Product created. Add photos and variants below.' },
  deleted: { text: 'Deleted.' },
  uploaded: { text: 'Photos uploaded.' },
  shipped: { text: 'Order marked as shipped.' },
  status: { text: 'Order updated.' },
  restocked: { text: 'Items returned to stock.' },
  stock_conflict: { text: 'Stock changed while you were editing (an order came in). Nothing was saved; review the numbers and try again.', kind: 'error' },
  sku_conflict: { text: 'That SKU is already used by another variant.', kind: 'error' },
  slug_conflict: { text: 'That URL slug is already used by another product.', kind: 'error' },
  invalid: { text: 'Some fields are invalid. Check prices and required fields.', kind: 'error' },
  code_conflict: { text: 'That discount code already exists.', kind: 'error' },
  upload_failed: { text: 'Upload failed. Use JPG, PNG or WebP images under 10 MB.', kind: 'error' },
};

const NAV = [
  { href: '/admin', label: 'Dashboard', match: (p: string) => p === '/admin' },
  { href: '/admin/orders', label: 'Orders', match: (p: string) => p.startsWith('/admin/orders') },
  { href: '/admin/products', label: 'Products', match: (p: string) => p.startsWith('/admin/products') },
  { href: '/admin/inventory', label: 'Inventory', match: (p: string) => p.startsWith('/admin/inventory') },
];

export function AdminLayout({
  s,
  title,
  path,
  flash,
  children,
  actions,
}: {
  s: Settings;
  title: string;
  path: string;
  flash?: string;
  children: Child;
  actions?: Child;
}) {
  const nav = [
    ...NAV,
    ...(flag(s, 'feature_discounts') ? [{ href: '/admin/discounts', label: 'Discounts', match: (p: string) => p.startsWith('/admin/discounts') }] : []),
    { href: '/admin/settings', label: 'Settings', match: (p: string) => p.startsWith('/admin/settings') },
  ];
  const f = flash ? FLASH[flash] : undefined;
  return (
    <>
      {raw('<!DOCTYPE html>')}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="robots" content="noindex, nofollow" />
          <title>{title} &middot; SFAA Shop Admin</title>
          <link rel="icon" href="/assets/logo.svg" type="image/svg+xml" />
          <link rel="stylesheet" href="/assets/admin.css?v=1" />
        </head>
        <body>
          <div class="admin">
            <aside class="side">
              <a href="/admin" class="side-brand">
                <img src="/assets/logo.svg" alt="" width="34" height="34" />
                <span>
                  SFAA Shop
                  <small>Admin</small>
                </span>
              </a>
              <nav>
                {nav.map((n) => (
                  <a href={n.href} class={n.match(path) ? 'is-active' : ''}>
                    {n.label}
                  </a>
                ))}
              </nav>
              <div class="side-foot">
                <a href="/" target="_blank" rel="noopener">
                  View store &#8599;
                </a>
                <form method="post" action="/admin/logout">
                  <button class="link">Log out</button>
                </form>
              </div>
            </aside>
            <main class="content">
              <header class="page-head">
                <h1>{title}</h1>
                {actions && <div class="page-actions">{actions}</div>}
              </header>
              {f && <div class={`flash${f.kind === 'error' ? ' flash-error' : ''}`}>{f.text}</div>}
              {children}
            </main>
          </div>
          <script src="/assets/admin.js?v=1" defer></script>
        </body>
      </html>
    </>
  );
}

export function LoginPage({ error, configured }: { error?: string; configured: boolean }) {
  return (
    <>
      {raw('<!DOCTYPE html>')}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="robots" content="noindex, nofollow" />
          <title>Log in &middot; SFAA Shop Admin</title>
          <link rel="icon" href="/assets/logo.svg" type="image/svg+xml" />
          <link rel="stylesheet" href="/assets/admin.css?v=1" />
        </head>
        <body class="login-body">
          <form method="post" action="/admin/login" class="login card">
            <img src="/assets/logo.svg" alt="" width="56" height="56" />
            <h1>SFAA Shop Admin</h1>
            {!configured && (
              <p class="flash flash-error">
                Admin login is not configured. Set the <code>ADMIN_PASSWORD</code> and <code>SESSION_SECRET</code> (16+ characters) secrets with Wrangler.
              </p>
            )}
            {error && <p class="flash flash-error">{error}</p>}
            <label>
              Password
              <input type="password" name="password" required autofocus autocomplete="current-password" />
            </label>
            <button class="btn btn-primary">Log in</button>
          </form>
        </body>
      </html>
    </>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <span class={`status status-${status}`}>{status}</span>;
}
