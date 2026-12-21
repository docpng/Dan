import { raw } from 'hono/html';
import { type ProductView, imageUrl, primaryImage } from '../../lib/catalog';
import { formatAddress } from '../../lib/email';
import { type Settings, flag, int } from '../../lib/settings';
import { CARRIERS, formatDate, money, paragraphs, trackingUrl } from '../../lib/util';
import type { Order, OrderItem } from '../../types';
import { Icon, Layout } from './layout';

function PriceTag({ p }: { p: ProductView }) {
  const range = p.minPrice !== p.maxPrice;
  return (
    <span class="price">
      {range ? `From ${money(p.minPrice)}` : money(p.minPrice)}
      {p.compare_at_cents && p.compare_at_cents > p.minPrice && <s class="compare">{money(p.compare_at_cents)}</s>}
    </span>
  );
}

function Badge({ p }: { p: ProductView }) {
  if (p.soldOut) return <span class="badge badge-out">Sold out</span>;
  if (p.backorder) return <span class="badge">Backorder</span>;
  if (p.compare_at_cents && p.compare_at_cents > p.minPrice) return <span class="badge badge-sale">Sale</span>;
  const buyable = p.variants.filter((v) => v.purchasable);
  if (buyable.length && buyable.every((v) => v.lowStock)) return <span class="badge">Low stock</span>;
  return null;
}

export function ProductCard({ p, eager = false }: { p: ProductView; eager?: boolean }) {
  const img = primaryImage(p);
  return (
    <a href={`/products/${p.slug}`} class={`card${p.soldOut ? ' is-out' : ''}`}>
      <div class="card-img">
        <img src={img.thumb} alt={img.alt} width="600" height="600" loading={eager ? 'eager' : 'lazy'} decoding="async" />
        <Badge p={p} />
      </div>
      <div class="card-body">
        <h3>{p.name}</h3>
        <PriceTag p={p} />
      </div>
    </a>
  );
}

function TrustRow() {
  return (
    <ul class="trust">
      <li>
        <span class="tile">
          <Icon name="truck" />
        </span>
        Ships from South Florida
      </li>
      <li>
        <span class="tile">
          <Icon name="lock" />
        </span>
        Secure checkout by Stripe
      </li>
      <li>
        <span class="tile">
          <Icon name="return" />
        </span>
        30-day returns
      </li>
    </ul>
  );
}

export function HomePage({ s, siteUrl, products }: { s: Settings; siteUrl: string; products: ProductView[] }) {
  const featured = products.filter((p) => p.featured && !p.soldOut).slice(0, 3);
  const freeOver = int(s, 'shipping_free_over_cents');
  return (
    <Layout
      s={s}
      siteUrl={siteUrl}
      meta={{
        title: `Official Merch | ${s.store_name}`,
        description: `Shop official ${s.store_name} shirts, hoodies, hats and gear. Shipped from South Florida.`,
        canonical: `${siteUrl}/`,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'Store',
          name: `${s.store_name} Shop`,
          url: `${siteUrl}/`,
          telephone: s.contact_phone || undefined,
          parentOrganization: { '@type': 'Organization', name: s.store_name, url: s.parent_site_url },
        },
      }}
    >
      <section class="hero">
        <div class="wrap">
          <p class="eyebrow">Official merch &middot; Locally operated &middot; Miami, FL</p>
          <h1>
            Gear up
            <br />
            for the Glades
          </h1>
          <p class="lede">
            Shirts, hats and gear from {s.store_name}. Wear it on the water, or take a piece of the Everglades home with you.
          </p>
          <div class="hero-cta">
            <a href="#shop" class="btn btn-primary">
              Shop the collection <Icon name="arrow" size={18} />
            </a>
            <a href={s.parent_site_url} class="btn btn-ghost">
              Book an airboat tour
            </a>
          </div>
          <TrustRow />
        </div>
      </section>

      {featured.length > 0 && (
        <section class="wrap section">
          <div class="section-head">
            <p class="eyebrow">Crew favorites</p>
            <h2>Featured</h2>
          </div>
          <div class="grid grid-3">
            {featured.map((p) => (
              <ProductCard p={p} eager />
            ))}
          </div>
        </section>
      )}

      <section class="wrap section" id="shop">
        <div class="section-head">
          <p class="eyebrow">{freeOver > 0 ? `Free shipping over ${money(freeOver)}` : 'Shipped to your door'}</p>
          <h2>Shop all</h2>
        </div>
        {products.length ? (
          <div class="grid">
            {products.map((p) => (
              <ProductCard p={p} />
            ))}
          </div>
        ) : (
          <p class="muted">New merch is on the way. Check back soon.</p>
        )}
      </section>
    </Layout>
  );
}

export function ProductPage({ s, siteUrl, p }: { s: Settings; siteUrl: string; p: ProductView }) {
  const url = `${siteUrl}/products/${p.slug}`;
  const images = p.images.length
    ? p.images.map((i) => ({ src: imageUrl(i.r2_key), thumb: imageUrl(i.thumb_key ?? i.r2_key), alt: i.alt || p.name }))
    : [{ src: `/placeholder/${p.id}.svg`, thumb: `/placeholder/${p.id}.svg`, alt: p.name }];
  const firstAvailable = p.variants.find((v) => v.purchasable) ?? p.variants[0];
  const single = p.variants.length === 1;
  const description = p.seo_description || paragraphs(p.description)[0]?.slice(0, 160) || `${p.name} from ${s.store_name}.`;
  const availability = p.soldOut ? 'https://schema.org/OutOfStock' : p.backorder ? 'https://schema.org/BackOrder' : 'https://schema.org/InStock';
  const absImages = p.images.map((i) => `${siteUrl}${imageUrl(i.r2_key)}`);

  return (
    <Layout
      s={s}
      siteUrl={siteUrl}
      scripts={['/assets/product.js?v=1']}
      meta={{
        title: p.seo_title || p.name,
        description,
        canonical: url,
        image: absImages[0],
        type: 'product',
        noindex: p.soldOut && p.sold_out_behavior === 'hidden',
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: p.name,
            description: p.description || description,
            image: absImages.length ? absImages : undefined,
            sku: single ? firstAvailable?.sku || undefined : undefined,
            brand: { '@type': 'Brand', name: s.store_name },
            offers: {
              '@type': p.minPrice === p.maxPrice ? 'Offer' : 'AggregateOffer',
              priceCurrency: 'USD',
              ...(p.minPrice === p.maxPrice ? { price: (p.minPrice / 100).toFixed(2) } : { lowPrice: (p.minPrice / 100).toFixed(2), highPrice: (p.maxPrice / 100).toFixed(2) }),
              availability,
              url,
              itemCondition: 'https://schema.org/NewCondition',
            },
          },
          {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Shop', item: `${siteUrl}/` },
              { '@type': 'ListItem', position: 2, name: p.name, item: url },
            ],
          },
        ],
      }}
    >
      <div class="wrap section">
        <nav class="crumbs" aria-label="Breadcrumb">
          <a href="/">Shop</a> <span aria-hidden="true">/</span> <span>{p.name}</span>
        </nav>
        <div class="pdp">
          <div class="gallery" data-gallery>
            <div class="gallery-main">
              <img src={images[0].src} alt={images[0].alt} width="1200" height="1200" data-gallery-main fetchpriority="high" />
            </div>
            {images.length > 1 && (
              <div class="gallery-thumbs">
                {images.map((img, i) => (
                  <button type="button" class={i === 0 ? 'is-active' : ''} data-src={img.src} data-alt={img.alt} aria-label={`Show image ${i + 1}`}>
                    <img src={img.thumb} alt="" width="120" height="120" loading="lazy" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div class="pdp-info">
            <h1>{p.name}</h1>
            <p class="pdp-price">
              <span data-price>{money(firstAvailable?.price ?? p.minPrice)}</span>
              {p.compare_at_cents && p.compare_at_cents > p.minPrice && <s class="compare">{money(p.compare_at_cents)}</s>}
            </p>

            <form class="buy" data-buy-form>
              {!single && (
                <fieldset class="variants">
                  <legend>Choose an option</legend>
                  <div class="variant-pills">
                    {p.variants.map((v) => (
                      <label class={`pill${v.purchasable ? '' : ' is-out'}`}>
                        <input
                          type="radio"
                          name="variant"
                          value={String(v.id)}
                          checked={v.id === firstAvailable?.id}
                          disabled={!v.purchasable}
                          data-price={money(v.price)}
                          data-available={v.available === Infinity ? '' : String(v.available)}
                          data-low={v.lowStock ? '1' : ''}
                          data-backorder={v.available === Infinity && v.stock <= 0 ? '1' : ''}
                        />
                        <span>{v.name}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {single && (
                <input
                  type="hidden"
                  name="variant"
                  value={String(firstAvailable.id)}
                  data-available={firstAvailable.available === Infinity ? '' : String(firstAvailable.available)}
                  data-low={firstAvailable.lowStock ? '1' : ''}
                  data-backorder={firstAvailable.available === Infinity && firstAvailable.stock <= 0 ? '1' : ''}
                />
              )}

              <p class="stock-note" data-stock-note aria-live="polite"></p>

              <div class="buy-row">
                <div class="qty" data-qty>
                  <button type="button" data-step="-1" aria-label="Decrease quantity">
                    &minus;
                  </button>
                  <input type="number" name="qty" value="1" min="1" max="25" inputmode="numeric" aria-label="Quantity" />
                  <button type="button" data-step="1" aria-label="Increase quantity">
                    +
                  </button>
                </div>
                <button type="submit" class="btn btn-primary btn-block" disabled={p.soldOut} data-add>
                  {p.soldOut ? 'Sold out' : 'Add to cart'}
                </button>
              </div>
            </form>

            {p.type === 'bundle' && p.bundleItems.length > 0 && (
              <div class="bundle-list">
                <h2 class="h4">What's included</h2>
                <ul>
                  {p.bundleItems.map((b) => (
                    <li>
                      {b.qty} &times; {b.product_name}
                      {b.variant_name !== 'Default' ? ` (${b.variant_name})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div class="prose">
              {paragraphs(p.description).map((para) => (
                <p>{para}</p>
              ))}
            </div>

            <ul class="pdp-perks">
              <li>
                <Icon name="truck" size={18} />
                {int(s, 'shipping_free_over_cents') > 0 ? `Free shipping on orders over ${money(int(s, 'shipping_free_over_cents'))}` : 'Ships from South Florida'}
              </li>
              <li>
                <Icon name="return" size={18} /> 30-day returns on unworn items
              </li>
              <li>
                <Icon name="lock" size={18} /> Secure checkout by Stripe
              </li>
            </ul>
          </div>
        </div>
      </div>
      <script type="application/json" id="product-data">
        {raw(JSON.stringify({ id: p.id, name: p.name, slug: p.slug }).replace(/</g, '\\u003c'))}
      </script>
    </Layout>
  );
}


export function CartPage({ s, siteUrl }: { s: Settings; siteUrl: string }) {
  return (
    <Layout s={s} siteUrl={siteUrl} scripts={['/assets/cart.js?v=1']} meta={{ title: 'Your cart', noindex: true, canonical: `${siteUrl}/cart` }}>
      <div class="wrap section narrow">
        <h1>Your cart</h1>
        <div data-cart data-discounts={flag(s, 'feature_discounts') ? '1' : ''}>
          <p class="muted" data-cart-loading>
            Loading your cart&hellip;
          </p>
        </div>
        <noscript>
          <p>Please enable JavaScript to check out.</p>
        </noscript>
      </div>
    </Layout>
  );
}

function OrderSummary({ order, items }: { order: Order; items: OrderItem[] }) {
  return (
    <div class="panel">
      <table class="summary">
        <tbody>
          {items.map((i) => (
            <tr>
              <td>
                {i.product_name}
                {i.variant_name !== 'Default' && <span class="muted"> ({i.variant_name})</span>} &times; {i.qty}
              </td>
              <td class="num">{money(i.unit_price_cents * i.qty)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Subtotal</td>
            <td class="num">{money(order.subtotal_cents)}</td>
          </tr>
          {order.discount_cents > 0 && (
            <tr>
              <td>Discount{order.discount_code ? ` (${order.discount_code.toUpperCase()})` : ''}</td>
              <td class="num">{money(-order.discount_cents)}</td>
            </tr>
          )}
          <tr>
            <td>Shipping</td>
            <td class="num">{money(order.shipping_cents)}</td>
          </tr>
          {order.tax_cents > 0 && (
            <tr>
              <td>Tax</td>
              <td class="num">{money(order.tax_cents)}</td>
            </tr>
          )}
          <tr class="total">
            <td>Total</td>
            <td class="num">{money(order.total_cents)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export function SuccessPage({ s, siteUrl, order, items }: { s: Settings; siteUrl: string; order: Order | null; items: OrderItem[] }) {
  const paid = order && order.status !== 'pending';
  return (
    <Layout s={s} siteUrl={siteUrl} meta={{ title: 'Thank you', noindex: true }}>
      <div class="wrap section narrow" data-clear-cart>
        <p class="eyebrow">Order {order ? `#${order.public_id}` : 'received'}</p>
        <h1>Thanks for your order!</h1>
        {paid ? (
          <p class="lede">
            A confirmation is on its way{order.email ? ` to ${order.email}` : ''}. We'll email tracking as soon as it ships.
          </p>
        ) : (
          <p class="lede">
            Your payment is being confirmed. You'll get an email confirmation shortly{order ? <> &mdash; keep your order number <strong>#{order.public_id}</strong> handy</> : ''}.
          </p>
        )}
        {order && <OrderSummary order={order} items={items} />}
        <p>
          <a href="/" class="btn btn-ghost">
            Keep shopping
          </a>
        </p>
      </div>
    </Layout>
  );
}

const STATUS_COPY: Record<Order['status'], string> = {
  pending: 'Awaiting payment',
  paid: 'Paid. Preparing to ship',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  expired: 'Checkout not completed',
};

export function OrderStatusPage({
  s,
  siteUrl,
  orderNo = '',
  email = '',
  error,
  order,
  items = [],
}: {
  s: Settings;
  siteUrl: string;
  orderNo?: string;
  email?: string;
  error?: string;
  order?: Order | null;
  items?: OrderItem[];
}) {
  const track = order ? trackingUrl(order.carrier, order.tracking_number) : '';
  return (
    <Layout s={s} siteUrl={siteUrl} meta={{ title: 'Order status', canonical: `${siteUrl}/order-status`, description: 'Check the status of your SFAA merch order.' }}>
      <div class="wrap section narrow">
        <h1>Order status</h1>
        {!order && (
          <form method="post" action="/order-status" class="panel form-stack">
            <p class="muted">Enter your order number and the email you used at checkout.</p>
            {error && <p class="alert">{error}</p>}
            <label>
              Order number
              <input name="order" required value={orderNo} placeholder="e.g. 7KQ2M9XA" autocomplete="off" />
            </label>
            <label>
              Email
              <input name="email" type="email" required value={email} autocomplete="email" />
            </label>
            <button class="btn btn-primary">Look up order</button>
          </form>
        )}
        {order && (
          <>
            <div class="panel status-card">
              <p class="eyebrow">Order #{order.public_id}</p>
              <h2>{STATUS_COPY[order.status]}</h2>
              <p class="muted">Placed {formatDate(order.created_at, false)}</p>
              {order.tracking_number && (
                <p>
                  {CARRIERS[order.carrier ?? '']?.label ?? 'Tracking'}:{' '}
                  {track ? (
                    <a href={track} rel="noopener">
                      {order.tracking_number}
                    </a>
                  ) : (
                    order.tracking_number
                  )}
                </p>
              )}
              {formatAddress(order.shipping_address).length > 0 && (
                <p class="muted">
                  Shipping to {order.shipping_name}, {formatAddress(order.shipping_address).join(', ')}
                </p>
              )}
            </div>
            <OrderSummary order={order} items={items} />
          </>
        )}
      </div>
    </Layout>
  );
}

export function PolicyPage({ s, siteUrl }: { s: Settings; siteUrl: string }) {
  return (
    <Layout s={s} siteUrl={siteUrl} meta={{ title: 'Shipping & returns', canonical: `${siteUrl}/shipping-returns` }}>
      <div class="wrap section narrow prose">
        <h1>Shipping &amp; returns</h1>
        {paragraphs(s.policy_text).map((p) => (
          <p>{p}</p>
        ))}
        {(s.contact_email || s.contact_phone) && (
          <p>
            Questions? Reach us at {s.contact_email && <a href={`mailto:${s.contact_email}`}>{s.contact_email}</a>}
            {s.contact_email && s.contact_phone && ' or '}
            {s.contact_phone && <a href={`tel:${s.contact_phone.replace(/[^\d+]/g, '')}`}>{s.contact_phone}</a>}.
          </p>
        )}
      </div>
    </Layout>
  );
}

export function NotFoundPage({ s, siteUrl }: { s: Settings; siteUrl: string }) {
  return (
    <Layout s={s} siteUrl={siteUrl} meta={{ title: 'Page not found', noindex: true }}>
      <div class="wrap section narrow">
        <p class="eyebrow">404</p>
        <h1>Lost in the sawgrass</h1>
        <p class="lede">We couldn't find that page.</p>
        <a href="/" class="btn btn-primary">
          Back to the shop
        </a>
      </div>
    </Layout>
  );
}
