# SFAA Shop

The merch store for South Florida Airboat Adventures, at **sfaa.shop**.

It is a single Cloudflare Worker, and all store data lives in your own Cloudflare account:

| Piece | What it does |
|---|---|
| **Worker** (`src/`) | Server-rendered storefront (fast, SEO-friendly) and the `/admin` panel |
| **D1** (database) | Products, variants, stock, orders, discount codes, settings |
| **R2** (storage) | Product photos |
| **Stripe Checkout** | Takes the payment, collects the shipping address, calculates sales tax |
| **Resend** | Order confirmation, new-order alert, and "your order shipped" emails |

There is no other third-party CMS or service. The admin panel is part of the Worker.

## What's included

**Storefront**
- Home page with featured products and the full catalog. Product pages have a photo gallery, size/option pickers and stock messages ("Only 3 left").
- The cart is saved in the browser. Checkout goes to Stripe's hosted page, which supports Apple Pay, Google Pay and cards.
- Pages for order status lookup (order number + email) and shipping & returns.
- SEO: server-rendered HTML, per-product title and meta description, canonical URLs, Open Graph tags, Product and Breadcrumb structured data, `sitemap.xml`, `robots.txt`.
- Colors and fonts match the main site. The brand green (`#04945F`) and the Lora serif are self-hosted. To change colors, edit the variables at the top of `public/assets/store.css`.

**Admin panel** (`/admin`, one password)
- **Dashboard:** sales today, 7 days, 30 days and all time; a daily sales chart; orders waiting to ship; low-stock list; top sellers; recent orders.
- **Products:** create, edit, archive and delete products. Each product has a price, a sale ("compare-at") price, a description, SEO fields and a URL slug. Photos are resized automatically in the browser before upload.
- **Variants:** one row per size or color, each with its own SKU, optional price override, stock count and low-stock alert level.
- **When sold out:** each product can be set to show "Sold out" (the default), hide from the store, or keep selling as a backorder.
- **Inventory:** every variant on one page, with +/- buttons and bulk save, and filters for low and out-of-stock items.
- **Orders:** filter by status and search. Order pages have customer and shipping details, a copy-address button and a Stripe payment link. "Mark shipped" saves the carrier and tracking number and emails the customer. You can also change the status, return items to stock, and keep internal notes.
- **CSV export** for orders and inventory.
- **Settings:** shipping rate, free-shipping threshold, tax on/off, contact details, announcement bar, email addresses, policy text. A system status panel shows which secrets are set.
- **Optional features**, off until you turn them on in Settings:
  - **Discount codes:** percent or dollar amount, minimum order, usage limit, expiry date.
  - **Bundles:** a product made of other products. Its stock is drawn from the component items.

**How inventory stays accurate**
- Stock is held when a customer clicks Checkout, so two people can't buy the last hat. A database trigger refuses any sale that would oversell, and the whole cart fails together.
- If a customer abandons the Stripe page or presses Back, the held stock is released. Back releases it immediately. An abandoned page releases it when the Stripe session expires, about 30 minutes later.
- A cron job runs every 30 minutes. It recovers any paid order whose Stripe webhook was missed, and releases stale stock holds.
- Admin stock edits are applied as changes (+2 / -1), not overwrites. An order placed while the edit page was open isn't lost.

## Deploying

You need Node 20+ and a Cloudflare account that has `sfaa.shop` added as a zone.

```bash
npm install
npx wrangler login
```

### 1. Create the database and photo bucket

```bash
npx wrangler d1 create sfaa-shop
```

Copy the `database_id` it prints into `wrangler.toml` (replace `REPLACE_WITH_YOUR_D1_DATABASE_ID`).

```bash
npx wrangler r2 bucket create sfaa-shop-images
```

```bash
npm run db:migrate
```

The migrations create the tables and six placeholder products. Edit or delete the placeholders in the admin.

### 2. Set secrets

Generate a long random value for `SESSION_SECRET` (e.g. `openssl rand -hex 32`).

```bash
npx wrangler secret put ADMIN_PASSWORD
```

```bash
npx wrangler secret put SESSION_SECRET
```

```bash
npx wrangler secret put STRIPE_SECRET_KEY
```

```bash
npx wrangler secret put STRIPE_WEBHOOK_SECRET
```

```bash
npx wrangler secret put RESEND_API_KEY
```

Use a `sk_test_...` Stripe key first. Swap in the live key when you're ready to sell.

### 3. Deploy

```bash
npm run deploy
```

`wrangler.toml` attaches the Worker to `sfaa.shop` and `www.sfaa.shop`. `www` redirects to the bare domain.

### 4. Stripe

1. In Stripe, go to **Developers → Webhooks → Add endpoint**.
   - URL: `https://sfaa.shop/api/stripe/webhook`
   - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`
2. Copy the endpoint's signing secret (`whsec_...`) into `STRIPE_WEBHOOK_SECRET`.
3. **Sales tax:** activate **Stripe Tax** and add your Florida registration in Stripe (**Settings → Tax**). Until that's done, checkout fails while the "Calculate sales tax with Stripe Tax" setting is on. You can turn it off in admin Settings.
4. Webhook endpoints and Tax settings are separate in test and live mode. Repeat steps 1–3 in live mode before switching keys.

### 5. Resend

Verify `sfaa.shop` in Resend (add the DNS records it gives you in Cloudflare). The default sender is `SFAA Shop <orders@sfaa.shop>`, which you can change in admin Settings. Also set **Email new orders to** in Settings.

### 6. Make it yours

- Replace `public/assets/logo.svg` with the real logo. It's a placeholder diamond for now.
- In `/admin/settings`, check the shipping rate ($7.99 flat, free over $75 by default), contact email and policy text.
- Replace the placeholder products and upload photos.

## Local development

Create `.dev.vars` (it's git-ignored):

```
SITE_URL=http://localhost:8787
ADMIN_PASSWORD=localtest123
SESSION_SECRET=any-local-secret-at-least-16-chars
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

```bash
npm run db:migrate:local
```

```bash
npm run dev
```

To receive webhooks locally, use the Stripe CLI:

```bash
stripe listen --forward-to localhost:8787/api/stripe/webhook
```

## Notes and limits

- **Refunds** happen in the Stripe dashboard. A full refund marks the order "refunded" automatically. Stock is not returned automatically: use "Return items to stock" on the order if the items come back.
- **Shipping** is a flat rate with an optional free-shipping threshold. Weight-based or live carrier rates aren't built in.
- **Photos** are resized to 1600px (plus a 600px thumbnail) in the browser when uploaded. Cloudflare Images isn't used, so there's no extra cost.
- Storefront pages are cached at Cloudflare's edge for 30 seconds. Price and stock changes show up within about a minute.

## Project layout

```
src/index.tsx          entry point, security headers, cron handler
src/routes/store.tsx   storefront pages, cart/checkout API, Stripe webhook
src/routes/admin.tsx   admin panel
src/lib/               catalog, orders & stock, Stripe, email, auth, settings
src/views/             page templates (Hono JSX)
public/assets/         CSS, small vanilla JS files, font, logo
migrations/            D1 schema and placeholder products
```
