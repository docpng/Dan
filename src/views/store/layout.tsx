import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import type { Settings } from '../../lib/settings';

export interface Meta {
  title: string;
  description?: string;
  canonical?: string; // absolute URL
  image?: string; // absolute URL
  type?: 'website' | 'product';
  noindex?: boolean;
  jsonLd?: object | object[];
}

const ICONS = {
  bag: 'M6 7h12l-1 13H7L6 7Zm3 0a3 3 0 0 1 6 0',
  truck: 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-.01M17 19a2 2 0 1 0 0-.01',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  return: 'M4 9h11a5 5 0 0 1 0 10H8M4 9l4-4M4 9l4 4',
  star: 'm12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3Z',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
} as const;

export function Icon({ name, size = 20 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

const jsonLdScript = (data: object | object[]) =>
  raw(`<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`);

export function Layout({ s, meta, children, siteUrl, scripts = [] }: { s: Settings; meta: Meta; children: Child; siteUrl: string; scripts?: string[] }) {
  const title = meta.title.includes(s.store_name) ? meta.title : `${meta.title} | ${s.store_name} Shop`;
  const description = meta.description ?? `${s.store_tagline}. Shirts, hats and gear from ${s.store_name}.`;
  return (
    <>
      {raw('<!DOCTYPE html>')}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title}</title>
          <meta name="description" content={description} />
          {meta.canonical && <link rel="canonical" href={meta.canonical} />}
          {meta.noindex && <meta name="robots" content="noindex" />}
          <meta property="og:site_name" content={`${s.store_name} Shop`} />
          <meta property="og:title" content={title} />
          <meta property="og:description" content={description} />
          <meta property="og:type" content={meta.type ?? 'website'} />
          {meta.canonical && <meta property="og:url" content={meta.canonical} />}
          {meta.image && <meta property="og:image" content={meta.image} />}
          <meta name="twitter:card" content={meta.image ? 'summary_large_image' : 'summary'} />
          <meta name="theme-color" content="#0b0f0c" />
          <link rel="icon" href="/assets/logo.svg" type="image/svg+xml" />
          <link rel="preload" href="/assets/fonts/lora-latin.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
          <link rel="stylesheet" href="/assets/store.css?v=1" />
          {meta.jsonLd && jsonLdScript(meta.jsonLd)}
        </head>
        <body>
          <a class="skip" href="#main">
            Skip to content
          </a>
          {s.announcement && <div class="announce">{s.announcement}</div>}
          <header class="site-header">
            <div class="wrap header-inner">
              <a href="/" class="brand" aria-label={`${s.store_name} Shop home`}>
                <img src="/assets/logo.svg" alt="" width="44" height="44" />
                <span>
                  <strong>SFAA</strong> Shop
                </span>
              </a>
              <nav class="nav" aria-label="Main">
                <a href="/#shop">Shop</a>
                <a href="/order-status">Order status</a>
                <a href="/shipping-returns">Shipping &amp; returns</a>
                <a href={s.parent_site_url} class="nav-ext">
                  Book a tour
                </a>
              </nav>
              <a href="/cart" class="cart-link" aria-label="Cart">
                <Icon name="bag" size={22} />
                <span class="cart-count" data-cart-count hidden>
                  0
                </span>
              </a>
            </div>
          </header>
          <main id="main">{children}</main>
          <footer class="site-footer">
            <div class="wrap footer-inner">
              <div>
                <div class="eyebrow">{s.store_name}</div>
                <p class="muted">{s.store_tagline}.</p>
                {s.contact_phone && (
                  <p>
                    <a href={`tel:${s.contact_phone.replace(/[^\d+]/g, '')}`}>{s.contact_phone}</a>
                  </p>
                )}
                {s.contact_email && (
                  <p>
                    <a href={`mailto:${s.contact_email}`}>{s.contact_email}</a>
                  </p>
                )}
              </div>
              <nav class="footer-nav" aria-label="Footer">
                <a href="/#shop">Shop all</a>
                <a href="/order-status">Order status</a>
                <a href="/shipping-returns">Shipping &amp; returns</a>
                <a href={s.parent_site_url}>Airboat tours</a>
              </nav>
            </div>
            <div class="wrap footer-base muted">
              &copy; {new Date().getFullYear()} {s.store_name}. Secure checkout by Stripe.
            </div>
          </footer>
          <div class="toast" role="status" aria-live="polite" data-toast hidden></div>
          <script src="/assets/store.js?v=1" defer></script>
          {scripts.map((src) => (
            <script src={src} defer></script>
          ))}
        </body>
      </html>
    </>
  );
}
