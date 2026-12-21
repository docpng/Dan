import type { ProductView } from '../../lib/catalog';
import { imageUrl, primaryImage } from '../../lib/catalog';
import { formatAddress } from '../../lib/email';
import { type Settings, flag } from '../../lib/settings';
import { CARRIERS, centsToInput, formatDate, money, trackingUrl } from '../../lib/util';
import type { DiscountCode, Order, OrderItem } from '../../types';
import { AdminLayout, StatusBadge } from './layout';

type Base = { s: Settings; path: string; flash?: string };

/* -------------------------------- Dashboard ------------------------------- */

export interface DashboardData {
  revenue: { today: number; week: number; month: number; all: number };
  orders: { today: number; week: number; month: number; all: number };
  awaitingShipment: number;
  lowStock: { product_id: number; product: string; variant: string; sku: string | null; stock: number; threshold: number }[];
  recent: Order[];
  topSellers: { name: string; qty: number; revenue: number }[];
  daily: { day: string; cents: number }[];
}

export function Dashboard({ s, path, flash, d, setup }: Base & { d: DashboardData; setup: string[] }) {
  const max = Math.max(1, ...d.daily.map((x) => x.cents));
  return (
    <AdminLayout s={s} title="Dashboard" path={path} flash={flash}>
      {setup.length > 0 && (
        <div class="flash flash-warn">
          <strong>Setup needed:</strong>
          <ul>
            {setup.map((x) => (
              <li>{x}</li>
            ))}
          </ul>
        </div>
      )}
      <div class="stats">
        <Stat label="Sales today" value={money(d.revenue.today)} sub={`${d.orders.today} orders`} />
        <Stat label="Last 7 days" value={money(d.revenue.week)} sub={`${d.orders.week} orders`} />
        <Stat label="Last 30 days" value={money(d.revenue.month)} sub={`${d.orders.month} orders`} />
        <Stat label="All time" value={money(d.revenue.all)} sub={`${d.orders.all} orders`} />
      </div>

      <div class="cols">
        <section class="card">
          <div class="card-head">
            <h2>Sales, last 30 days</h2>
          </div>
          <div class="bars" role="img" aria-label="Daily sales for the last 30 days">
            {d.daily.map((x) => (
              <div class="bar" style={`height:${Math.max(2, Math.round((x.cents / max) * 100))}%`} title={`${x.day}: ${money(x.cents)}`}></div>
            ))}
          </div>
          <div class="bars-axis">
            <span>{d.daily[0]?.day}</span>
            <span>{d.daily[d.daily.length - 1]?.day}</span>
          </div>
        </section>

        <section class="card">
          <div class="card-head">
            <h2>To do</h2>
          </div>
          <a href="/admin/orders?status=paid" class="todo">
            <strong>{d.awaitingShipment}</strong> order{d.awaitingShipment === 1 ? '' : 's'} waiting to ship
          </a>
          <a href="/admin/inventory?filter=low" class="todo">
            <strong>{d.lowStock.length}</strong> variant{d.lowStock.length === 1 ? '' : 's'} low or out of stock
          </a>
        </section>
      </div>

      <div class="cols">
        <section class="card">
          <div class="card-head">
            <h2>Low stock</h2>
            <a href="/admin/inventory?filter=low">Manage inventory</a>
          </div>
          {d.lowStock.length ? (
            <table class="table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Variant</th>
                  <th class="num">Stock</th>
                </tr>
              </thead>
              <tbody>
                {d.lowStock.slice(0, 10).map((v) => (
                  <tr>
                    <td>
                      <a href={`/admin/products/${v.product_id}`}>{v.product}</a>
                    </td>
                    <td>{v.variant}</td>
                    <td class={`num ${v.stock <= 0 ? 'text-bad' : 'text-warn'}`}>{v.stock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p class="muted">Everything is well stocked.</p>
          )}
        </section>

        <section class="card">
          <div class="card-head">
            <h2>Top sellers, 30 days</h2>
          </div>
          {d.topSellers.length ? (
            <table class="table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th class="num">Units</th>
                  <th class="num">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {d.topSellers.map((t) => (
                  <tr>
                    <td>{t.name}</td>
                    <td class="num">{t.qty}</td>
                    <td class="num">{money(t.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p class="muted">No sales yet.</p>
          )}
        </section>
      </div>

      <section class="card">
        <div class="card-head">
          <h2>Recent orders</h2>
          <a href="/admin/orders">All orders</a>
        </div>
        <OrdersTable orders={d.recent} />
      </section>
    </AdminLayout>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div class="card stat">
      <span class="stat-label">{label}</span>
      <strong class="stat-value">{value}</strong>
      <span class="muted">{sub}</span>
    </div>
  );
}

/* --------------------------------- Orders --------------------------------- */

function OrdersTable({ orders }: { orders: Order[] }) {
  if (!orders.length) return <p class="muted">No orders found.</p>;
  return (
    <div class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Order</th>
            <th>Date</th>
            <th>Customer</th>
            <th>Status</th>
            <th class="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr class="row-link" data-href={`/admin/orders/${o.id}`}>
              <td>
                <a href={`/admin/orders/${o.id}`}>#{o.public_id}</a>
              </td>
              <td>{formatDate(o.created_at)}</td>
              <td>
                {o.customer_name ?? <span class="muted">&mdash;</span>}
                {o.email && <div class="muted small">{o.email}</div>}
              </td>
              <td>
                <StatusBadge status={o.status} />
              </td>
              <td class="num">{money(o.total_cents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ORDER_TABS = [
  { key: 'paid', label: 'To ship' },
  { key: 'shipped', label: 'Shipped' },
  { key: 'completed', label: 'All paid' },
  { key: 'pending', label: 'In checkout' },
  { key: 'closed', label: 'Cancelled / refunded' },
  { key: 'all', label: 'Everything' },
];

export function OrdersList({ s, path, flash, orders, status, q, page, hasMore }: Base & { orders: Order[]; status: string; q: string; page: number; hasMore: boolean }) {
  const qs = (p: Record<string, string | number>) => '?' + new URLSearchParams({ status, ...(q ? { q } : {}), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) }).toString();
  return (
    <AdminLayout
      s={s}
      title="Orders"
      path={path}
      flash={flash}
      actions={
        <a class="btn" href="/admin/export/orders.csv">
          Export CSV
        </a>
      }
    >
      <div class="toolbar">
        <nav class="tabs">
          {ORDER_TABS.map((t) => (
            <a href={`?status=${t.key}${q ? `&q=${encodeURIComponent(q)}` : ''}`} class={t.key === status ? 'is-active' : ''}>
              {t.label}
            </a>
          ))}
        </nav>
        <form class="search" method="get">
          <input type="hidden" name="status" value={status} />
          <input type="search" name="q" value={q} placeholder="Order #, name or email" />
        </form>
      </div>
      <section class="card">
        <OrdersTable orders={orders} />
        {(page > 1 || hasMore) && (
          <div class="pager">
            {page > 1 ? <a href={qs({ page: page - 1 })}>&larr; Newer</a> : <span></span>}
            {hasMore && <a href={qs({ page: page + 1 })}>Older &rarr;</a>}
          </div>
        )}
      </section>
    </AdminLayout>
  );
}

export function OrderDetail({ s, path, flash, order, items }: Base & { order: Order; items: OrderItem[] }) {
  const address = formatAddress(order.shipping_address);
  const track = trackingUrl(order.carrier, order.tracking_number);
  const stripeTest = order.stripe_session_id?.startsWith('cs_test_');
  const stripeUrl = order.stripe_payment_intent ? `https://dashboard.stripe.com/${stripeTest ? 'test/' : ''}payments/${order.stripe_payment_intent}` : '';
  const canShip = order.status === 'paid' || order.status === 'shipped';
  return (
    <AdminLayout
      s={s}
      title={`Order #${order.public_id}`}
      path={path}
      flash={flash}
      actions={
        <a class="btn" href="/admin/orders">
          &larr; Orders
        </a>
      }
    >
      <div class="cols cols-2-1">
        <div>
          <section class="card">
            <div class="card-head">
              <h2>Items</h2>
              <StatusBadge status={order.status} />
            </div>
            <table class="table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>SKU</th>
                  <th class="num">Qty</th>
                  <th class="num">Price</th>
                  <th class="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr>
                    <td>
                      {i.product_id ? <a href={`/admin/products/${i.product_id}`}>{i.product_name}</a> : i.product_name}
                      {i.variant_name !== 'Default' && <div class="muted small">{i.variant_name}</div>}
                    </td>
                    <td class="muted">{i.sku}</td>
                    <td class="num">{i.qty}</td>
                    <td class="num">{money(i.unit_price_cents)}</td>
                    <td class="num">{money(i.unit_price_cents * i.qty)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colspan={4}>Subtotal</td>
                  <td class="num">{money(order.subtotal_cents)}</td>
                </tr>
                {order.discount_cents > 0 && (
                  <tr>
                    <td colspan={4}>Discount {order.discount_code && <code>{order.discount_code.toUpperCase()}</code>}</td>
                    <td class="num">{money(-order.discount_cents)}</td>
                  </tr>
                )}
                <tr>
                  <td colspan={4}>Shipping</td>
                  <td class="num">{money(order.shipping_cents)}</td>
                </tr>
                <tr>
                  <td colspan={4}>Tax</td>
                  <td class="num">{money(order.tax_cents)}</td>
                </tr>
                <tr class="total">
                  <td colspan={4}>Total</td>
                  <td class="num">{money(order.total_cents)}</td>
                </tr>
              </tfoot>
            </table>
          </section>

          {canShip && (
            <section class="card">
              <div class="card-head">
                <h2>{order.status === 'shipped' ? 'Shipment' : 'Mark as shipped'}</h2>
              </div>
              <form method="post" action={`/admin/orders/${order.id}/ship`} class="form-grid">
                <label>
                  Carrier
                  <select name="carrier">
                    {Object.entries(CARRIERS).map(([k, c]) => (
                      <option value={k} selected={(order.carrier ?? 'usps') === k}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Tracking number
                  <input name="tracking_number" value={order.tracking_number ?? ''} />
                </label>
                <label class="check span-2">
                  <input type="checkbox" name="notify" value="1" checked={order.status !== 'shipped'} /> Email the customer
                </label>
                <div class="span-2">
                  <button class="btn btn-primary">{order.status === 'shipped' ? 'Update shipment' : 'Mark shipped'}</button>
                  {track && (
                    <a href={track} target="_blank" rel="noopener" class="btn btn-link">
                      Track package &#8599;
                    </a>
                  )}
                </div>
              </form>
            </section>
          )}

          <section class="card">
            <div class="card-head">
              <h2>Notes</h2>
            </div>
            <form method="post" action={`/admin/orders/${order.id}/notes`}>
              <textarea name="notes" rows={3} placeholder="Internal notes (customers never see these)">
                {order.notes ?? ''}
              </textarea>
              <button class="btn">Save notes</button>
            </form>
          </section>
        </div>

        <div>
          <section class="card">
            <div class="card-head">
              <h2>Customer</h2>
            </div>
            <p>
              <strong>{order.customer_name ?? '\u2014'}</strong>
              {order.email && (
                <>
                  <br />
                  <a href={`mailto:${order.email}`}>{order.email}</a>
                </>
              )}
              {order.phone && (
                <>
                  <br />
                  {order.phone}
                </>
              )}
            </p>
            {address.length > 0 && (
              <>
                <h3 class="h4">Ship to</h3>
                <address>
                  {order.shipping_name}
                  {address.map((l) => (
                    <>
                      <br />
                      {l}
                    </>
                  ))}
                </address>
                <button type="button" class="btn btn-small" data-copy={[order.shipping_name, ...address].filter(Boolean).join('\n')}>
                  Copy address
                </button>
              </>
            )}
          </section>

          <section class="card">
            <div class="card-head">
              <h2>Timeline</h2>
            </div>
            <dl class="dl">
              <dt>Created</dt>
              <dd>{formatDate(order.created_at)}</dd>
              {order.paid_at && (
                <>
                  <dt>Paid</dt>
                  <dd>{formatDate(order.paid_at)}</dd>
                </>
              )}
              {order.shipped_at && (
                <>
                  <dt>Shipped</dt>
                  <dd>{formatDate(order.shipped_at)}</dd>
                </>
              )}
              <dt>Stock</dt>
              <dd>{order.stock_reserved ? 'Deducted from inventory' : 'Returned to inventory'}</dd>
            </dl>
            {stripeUrl && (
              <a href={stripeUrl} target="_blank" rel="noopener" class="btn btn-small">
                View payment in Stripe &#8599;
              </a>
            )}
          </section>

          <section class="card">
            <div class="card-head">
              <h2>Change status</h2>
            </div>
            <form method="post" action={`/admin/orders/${order.id}/status`} class="form-stack">
              <select name="status">
                {(['paid', 'shipped', 'delivered', 'cancelled', 'refunded'] as const).map((st) => (
                  <option value={st} selected={order.status === st}>
                    {st}
                  </option>
                ))}
              </select>
              {order.stock_reserved === 1 && (
                <label class="check">
                  <input type="checkbox" name="restock" value="1" /> Return items to stock
                </label>
              )}
              <p class="muted small">Refund the money in Stripe first. Changing the status here does not move money.</p>
              <button class="btn">Update status</button>
            </form>
          </section>
        </div>
      </div>
    </AdminLayout>
  );
}

/* -------------------------------- Products -------------------------------- */

export function ProductsList({ s, path, flash, products }: Base & { products: ProductView[] }) {
  return (
    <AdminLayout
      s={s}
      title="Products"
      path={path}
      flash={flash}
      actions={
        <a class="btn btn-primary" href="/admin/products/new">
          + New product
        </a>
      }
    >
      <section class="card">
        {products.length ? (
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th></th>
                  <th>Product</th>
                  <th>Status</th>
                  <th class="num">Variants</th>
                  <th class="num">Stock</th>
                  <th class="num">Price</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr class="row-link" data-href={`/admin/products/${p.id}`}>
                    <td class="thumb-cell">
                      <img src={primaryImage(p).thumb} alt="" width="44" height="44" loading="lazy" />
                    </td>
                    <td>
                      <a href={`/admin/products/${p.id}`}>{p.name}</a>
                      {p.type === 'bundle' && <span class="tag">Bundle</span>}
                      {p.featured ? <span class="tag">Featured</span> : null}
                      <div class="muted small">/{p.slug}</div>
                    </td>
                    <td>
                      <StatusBadge status={p.status} />
                      {p.soldOut && p.status === 'active' && <span class="status status-cancelled">sold out</span>}
                    </td>
                    <td class="num">{p.variants.length}</td>
                    <td class={`num${p.soldOut ? ' text-bad' : p.variants.some((v) => v.lowStock) ? ' text-warn' : ''}`}>
                      {p.type === 'bundle' ? `${p.totalStock} (from parts)` : p.totalStock}
                    </td>
                    <td class="num">{p.minPrice === p.maxPrice ? money(p.minPrice) : `${money(p.minPrice)}\u2013${money(p.maxPrice)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="muted">
            No products yet. <a href="/admin/products/new">Create your first product.</a>
          </p>
        )}
      </section>
    </AdminLayout>
  );
}

export interface VariantOption {
  id: number;
  label: string;
}

export function ProductForm({
  s,
  path,
  flash,
  p,
  variantOptions,
}: Base & {
  p: ProductView | null;
  variantOptions: VariantOption[];
}) {
  const isNew = !p;
  const bundlesOn = flag(s, 'feature_bundles');
  const isBundle = p?.type === 'bundle';
  const variants = p?.variants.length ? p.variants : [{ id: 0, name: 'Default', sku: '', price_cents: null, stock: 0, low_stock_threshold: null } as any];
  return (
    <AdminLayout
      s={s}
      title={isNew ? 'New product' : p.name}
      path={path}
      flash={flash}
      actions={
        <>
          {!isNew && p.status === 'active' && (
            <a class="btn" href={`/products/${p.slug}`} target="_blank" rel="noopener">
              View in store &#8599;
            </a>
          )}
          <a class="btn" href="/admin/products">
            &larr; Products
          </a>
        </>
      }
    >
      <form method="post" action={isNew ? '/admin/products' : `/admin/products/${p.id}`} id="product-form" data-dirty-guard>
        <div class="cols cols-2-1">
          <div>
            <section class="card">
              <div class="form-stack">
                <label>
                  Name
                  <input name="name" required value={p?.name ?? ''} maxlength={120} data-slug-source />
                </label>
                <label>
                  Description
                  <textarea name="description" rows={7} placeholder="Leave a blank line between paragraphs.">
                    {p?.description ?? ''}
                  </textarea>
                </label>
              </div>
            </section>

            {!isNew && (
              <section class="card">
                <div class="card-head">
                  <h2>Photos</h2>
                  <span class="muted small">The first photo is the main one. Lower order numbers come first.</span>
                </div>
                {p.images.length ? (
                  <div class="image-grid">
                    {p.images.map((img, i) => (
                      <div class="image-tile">
                        <img src={imageUrl(img.thumb_key ?? img.r2_key)} alt={img.alt} loading="lazy" />
                        <input type="hidden" name={`img.${i}.id`} value={String(img.id)} />
                        <label>
                          Alt text
                          <input name={`img.${i}.alt`} value={img.alt} placeholder={p.name} />
                        </label>
                        <label>
                          Order
                          <input name={`img.${i}.sort`} type="number" value={String(img.sort_order)} />
                        </label>
                        <button
                          class="btn btn-small btn-danger"
                          formaction={`/admin/images/${img.id}/delete`}
                          formnovalidate
                          data-confirm="Delete this photo?"
                        >
                          Delete
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p class="muted">No photos yet. Customers will see a placeholder.</p>
                )}
                <p class="muted small">Use the upload box below the form to add photos.</p>
              </section>
            )}

            <section class="card">
              <div class="card-head">
                <h2>{isBundle ? 'Bundle option' : 'Variants & stock'}</h2>
                {!isBundle && (
                  <span class="muted small">
                    One row per size or color. Use a single row named &ldquo;Default&rdquo; for products with no options.
                  </span>
                )}
              </div>
              <div class="table-wrap">
                <table class="table variant-table" data-variants>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>SKU</th>
                      <th>Price override</th>
                      {!isBundle && <th>Stock</th>}
                      {!isBundle && <th>Low alert at</th>}
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {variants.map((v, i) => (
                      <tr>
                        <td>
                          <input type="hidden" name={`v.${i}.id`} value={String(v.id || '')} />
                          <input name={`v.${i}.name`} value={v.name} required />
                        </td>
                        <td>
                          <input name={`v.${i}.sku`} value={v.sku ?? ''} />
                        </td>
                        <td>
                          <input name={`v.${i}.price`} value={centsToInput(v.price_cents)} placeholder="Same as product" inputmode="decimal" />
                        </td>
                        {!isBundle && (
                          <td>
                            <input type="hidden" name={`v.${i}.stock_orig`} value={String(v.stock)} />
                            <input name={`v.${i}.stock`} type="number" value={String(v.stock)} min="0" class="input-num" />
                          </td>
                        )}
                        {!isBundle && (
                          <td>
                            <input name={`v.${i}.low`} type="number" min="0" value={v.low_stock_threshold == null ? '' : String(v.low_stock_threshold)} placeholder={s.low_stock_threshold} class="input-num" />
                          </td>
                        )}
                        <td>
                          {variants.length > 1 && (
                            <label class="check small" title="Delete this variant on save">
                              <input type="checkbox" name={`v.${i}.delete`} value="1" /> Remove
                            </label>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!isBundle && (
                <>
                  <button type="button" class="btn btn-small" data-add-variant>
                    + Add variant
                  </button>
                  <template data-variant-template>
                    <tr>
                      <td>
                        <input type="hidden" name="v.__i__.id" value="" />
                        <input name="v.__i__.name" required placeholder="e.g. Large" />
                      </td>
                      <td>
                        <input name="v.__i__.sku" />
                      </td>
                      <td>
                        <input name="v.__i__.price" placeholder="Same as product" inputmode="decimal" />
                      </td>
                      <td>
                        <input type="hidden" name="v.__i__.stock_orig" value="0" />
                        <input name="v.__i__.stock" type="number" value="0" min="0" class="input-num" />
                      </td>
                      <td>
                        <input name="v.__i__.low" type="number" min="0" placeholder={s.low_stock_threshold} class="input-num" />
                      </td>
                      <td>
                        <button type="button" class="btn btn-small" data-remove-row>
                          &times;
                        </button>
                      </td>
                    </tr>
                  </template>
                </>
              )}
            </section>

            {bundlesOn && isBundle && (
              <section class="card">
                <div class="card-head">
                  <h2>Bundle contents</h2>
                  <span class="muted small">Stock is taken from these items when a bundle sells.</span>
                </div>
                <table class="table" data-bundle>
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Qty</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.bundleItems.map((b, i) => (
                      <tr>
                        <td>
                          <select name={`b.${i}.variant`}>
                            {variantOptions.map((o) => (
                              <option value={String(o.id)} selected={o.id === b.variant_id}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input name={`b.${i}.qty`} type="number" min="1" value={String(b.qty)} class="input-num" />
                        </td>
                        <td>
                          <button type="button" class="btn btn-small" data-remove-row>
                            &times;
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button type="button" class="btn btn-small" data-add-bundle>
                  + Add item
                </button>
                <template data-bundle-template>
                  <tr>
                    <td>
                      <select name="b.__i__.variant">
                        {variantOptions.map((o) => (
                          <option value={String(o.id)}>{o.label}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input name="b.__i__.qty" type="number" min="1" value="1" class="input-num" />
                    </td>
                    <td>
                      <button type="button" class="btn btn-small" data-remove-row>
                        &times;
                      </button>
                    </td>
                  </tr>
                </template>
              </section>
            )}

            <section class="card">
              <div class="card-head">
                <h2>Search engine listing</h2>
              </div>
              <div class="form-stack">
                <label>
                  URL slug
                  <div class="input-prefix">
                    <span>/products/</span>
                    <input name="slug" value={p?.slug ?? ''} pattern="[a-z0-9\-]+" placeholder="generated from the name" data-slug-target />
                  </div>
                </label>
                <label>
                  Page title
                  <input name="seo_title" value={p?.seo_title ?? ''} maxlength={70} placeholder={p?.name ?? 'Defaults to the product name'} />
                </label>
                <label>
                  Meta description
                  <textarea name="seo_description" rows={2} maxlength={170} placeholder="Defaults to the first paragraph of the description">
                    {p?.seo_description ?? ''}
                  </textarea>
                </label>
              </div>
            </section>
          </div>

          <div>
            <section class="card sticky">
              <div class="form-stack">
                <label>
                  Visibility
                  <select name="status">
                    <option value="active" selected={p?.status === 'active'}>
                      Active (shown in store)
                    </option>
                    <option value="draft" selected={!p || p.status === 'draft'}>
                      Draft (hidden)
                    </option>
                    <option value="archived" selected={p?.status === 'archived'}>
                      Archived
                    </option>
                  </select>
                </label>
                <label>
                  Price
                  <div class="input-prefix">
                    <span>$</span>
                    <input name="price" required value={centsToInput(p?.price_cents ?? null)} inputmode="decimal" placeholder="0.00" />
                  </div>
                </label>
                <label>
                  Compare-at price <span class="muted small">(shows as a sale)</span>
                  <div class="input-prefix">
                    <span>$</span>
                    <input name="compare_at" value={centsToInput(p?.compare_at_cents ?? null)} inputmode="decimal" />
                  </div>
                </label>
                <label>
                  When sold out
                  <select name="sold_out_behavior">
                    <option value="sold_out" selected={!p || p.sold_out_behavior === 'sold_out'}>
                      Show as &ldquo;Sold out&rdquo;
                    </option>
                    <option value="hidden" selected={p?.sold_out_behavior === 'hidden'}>
                      Hide from the store
                    </option>
                    <option value="backorder" selected={p?.sold_out_behavior === 'backorder'}>
                      Keep selling (backorder)
                    </option>
                  </select>
                </label>
                {bundlesOn && isNew && (
                  <label>
                    Type
                    <select name="type">
                      <option value="standard">Standard product</option>
                      <option value="bundle">Bundle of other products</option>
                    </select>
                  </label>
                )}
                <label class="check">
                  <input type="checkbox" name="featured" value="1" checked={!!p?.featured} /> Feature on the home page
                </label>
                <label>
                  Sort order <span class="muted small">(lower shows first)</span>
                  <input name="sort_order" type="number" value={String(p?.sort_order ?? 100)} class="input-num" />
                </label>
                <button class="btn btn-primary btn-block">{isNew ? 'Create product' : 'Save changes'}</button>
              </div>
            </section>
          </div>
        </div>
      </form>

      {!isNew && (
        <div class="cols cols-2-1">
          <section class="card">
            <div class="card-head">
              <h2>Upload photos</h2>
            </div>
            <form method="post" action={`/admin/products/${p.id}/images`} enctype="multipart/form-data" data-image-upload class="upload">
              <input type="file" name="files" accept="image/jpeg,image/png,image/webp" multiple required />
              <p class="muted small">JPG, PNG or WebP. Photos are resized automatically. Square photos look best.</p>
              <button class="btn">Upload</button>
              <p class="muted small" data-upload-status></p>
            </form>
          </section>
          <section class="card danger-zone">
            <div class="card-head">
              <h2>Delete product</h2>
            </div>
            <p class="muted small">Past orders keep their history. Consider archiving instead.</p>
            <form method="post" action={`/admin/products/${p.id}/delete`}>
              <button class="btn btn-danger" data-confirm={`Delete "${p.name}" permanently?`}>
                Delete product
              </button>
            </form>
          </section>
        </div>
      )}
    </AdminLayout>
  );
}

/* -------------------------------- Inventory ------------------------------- */

export interface InventoryRow {
  variant_id: number;
  product_id: number;
  product: string;
  status: string;
  variant: string;
  sku: string | null;
  stock: number;
  threshold: number;
  sold_out_behavior: string;
  price: number;
}

export function InventoryPage({ s, path, flash, rows, filter }: Base & { rows: InventoryRow[]; filter: string }) {
  return (
    <AdminLayout
      s={s}
      title="Inventory"
      path={path}
      flash={flash}
      actions={
        <a class="btn" href="/admin/export/inventory.csv">
          Export CSV
        </a>
      }
    >
      <div class="toolbar">
        <nav class="tabs">
          <a href="?filter=all" class={filter === 'all' ? 'is-active' : ''}>
            All
          </a>
          <a href="?filter=low" class={filter === 'low' ? 'is-active' : ''}>
            Low &amp; out
          </a>
          <a href="?filter=out" class={filter === 'out' ? 'is-active' : ''}>
            Out of stock
          </a>
        </nav>
        <input type="search" placeholder="Filter by name or SKU" data-table-filter="#inventory-table" />
      </div>
      <form method="post" action={`/admin/inventory?filter=${filter}`} data-dirty-guard>
        <section class="card">
          {rows.length ? (
            <div class="table-wrap">
              <table class="table" id="inventory-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Variant</th>
                    <th>SKU</th>
                    <th class="num">Price</th>
                    <th>Stock</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr class={r.stock <= 0 ? 'row-bad' : r.stock <= r.threshold ? 'row-warn' : ''}>
                      <td>
                        <a href={`/admin/products/${r.product_id}`}>{r.product}</a>
                        {r.status !== 'active' && <span class="tag">{r.status}</span>}
                        {r.sold_out_behavior === 'backorder' && <span class="tag">backorder</span>}
                      </td>
                      <td>{r.variant}</td>
                      <td class="muted">{r.sku}</td>
                      <td class="num">{money(r.price)}</td>
                      <td>
                        <input type="hidden" name={`r.${i}.id`} value={String(r.variant_id)} />
                        <input type="hidden" name={`r.${i}.orig`} value={String(r.stock)} />
                        <div class="stepper">
                          <button type="button" data-step="-1" aria-label="Decrease">
                            &minus;
                          </button>
                          <input name={`r.${i}.stock`} type="number" value={String(r.stock)} class="input-num" aria-label={`Stock for ${r.product} ${r.variant}`} />
                          <button type="button" data-step="1" aria-label="Increase">
                            +
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p class="muted">Nothing here.</p>
          )}
        </section>
        {rows.length > 0 && (
          <div class="save-bar">
            <span class="muted small">Only changed rows are saved. Orders placed while you edit are accounted for.</span>
            <button class="btn btn-primary">Save stock</button>
          </div>
        )}
      </form>
    </AdminLayout>
  );
}

/* -------------------------------- Discounts ------------------------------- */

export function DiscountsPage({ s, path, flash, codes }: Base & { codes: DiscountCode[] }) {
  return (
    <AdminLayout s={s} title="Discount codes" path={path} flash={flash}>
      <div class="cols cols-2-1">
        <section class="card">
          {codes.length ? (
            <table class="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Discount</th>
                  <th>Rules</th>
                  <th class="num">Used</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {codes.map((d) => (
                  <tr class={d.active ? '' : 'row-muted'}>
                    <td>
                      <code>{d.code.toUpperCase()}</code>
                    </td>
                    <td>{d.kind === 'percent' ? `${d.value}% off` : `${money(d.value)} off`}</td>
                    <td class="small muted">
                      {d.min_subtotal_cents > 0 && <div>Min {money(d.min_subtotal_cents)}</div>}
                      {d.expires_at && <div>Expires {formatDate(d.expires_at, false)}</div>}
                    </td>
                    <td class="num">
                      {d.uses}
                      {d.max_uses != null ? ` / ${d.max_uses}` : ''}
                    </td>
                    <td class="actions">
                      <form method="post" action={`/admin/discounts/${d.id}/toggle`}>
                        <button class="btn btn-small">{d.active ? 'Disable' : 'Enable'}</button>
                      </form>
                      <form method="post" action={`/admin/discounts/${d.id}/delete`}>
                        <button class="btn btn-small btn-danger" data-confirm="Delete this code?">
                          Delete
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p class="muted">No codes yet.</p>
          )}
        </section>
        <section class="card">
          <div class="card-head">
            <h2>New code</h2>
          </div>
          <form method="post" action="/admin/discounts" class="form-stack">
            <label>
              Code
              <input name="code" required pattern="[A-Za-z0-9_\-]{3,32}" placeholder="GATOR10" />
            </label>
            <div class="form-grid">
              <label>
                Type
                <select name="kind">
                  <option value="percent">Percent off</option>
                  <option value="fixed">Dollars off</option>
                </select>
              </label>
              <label>
                Amount
                <input name="value" required inputmode="decimal" placeholder="10" />
              </label>
            </div>
            <label>
              Minimum subtotal ($)
              <input name="min_subtotal" inputmode="decimal" placeholder="none" />
            </label>
            <label>
              Max total uses
              <input name="max_uses" type="number" min="1" placeholder="unlimited" />
            </label>
            <label>
              Expires on
              <input name="expires_at" type="date" />
            </label>
            <button class="btn btn-primary">Create code</button>
          </form>
        </section>
      </div>
    </AdminLayout>
  );
}

/* -------------------------------- Settings -------------------------------- */

export function SettingsPage({ s, path, flash, system }: Base & { system: { label: string; ok: boolean; detail: string }[] }) {
  const field = (name: keyof Settings, label: string, opts: { type?: string; hint?: string; money?: boolean } = {}) => (
    <label>
      {label}
      {opts.hint && <span class="muted small"> {opts.hint}</span>}
      {opts.money ? (
        <div class="input-prefix">
          <span>$</span>
          <input name={name} value={centsToInput(parseInt(s[name], 10) || 0)} inputmode="decimal" />
        </div>
      ) : (
        <input name={name} type={opts.type ?? 'text'} value={s[name]} />
      )}
    </label>
  );
  const toggle = (name: keyof Settings, label: string, hint?: string) => (
    <label class="check">
      <input type="hidden" name={name} value="0" />
      <input type="checkbox" name={name} value="1" checked={s[name] === '1'} /> {label}
      {hint && <span class="muted small"> {hint}</span>}
    </label>
  );
  return (
    <AdminLayout s={s} title="Settings" path={path} flash={flash}>
      <form method="post" action="/admin/settings" data-dirty-guard>
        <div class="cols">
          <section class="card">
            <div class="card-head">
              <h2>Store</h2>
            </div>
            <div class="form-stack">
              {field('store_name', 'Business name')}
              {field('store_tagline', 'Tagline')}
              {field('announcement', 'Announcement bar', { hint: '(leave blank to hide)' })}
              {field('parent_site_url', 'Main website URL', { type: 'url' })}
              {field('contact_email', 'Contact email', { type: 'email' })}
              {field('contact_phone', 'Contact phone')}
            </div>
          </section>
          <section class="card">
            <div class="card-head">
              <h2>Shipping &amp; tax</h2>
            </div>
            <div class="form-stack">
              {field('shipping_flat_cents', 'Flat shipping rate', { money: true })}
              {field('shipping_free_over_cents', 'Free shipping on orders over', { money: true, hint: '($0 = never free)' })}
              {field('shipping_label', 'Shipping method name')}
              <div class="form-grid">
                {field('shipping_min_days', 'Min business days', { type: 'number' })}
                {field('shipping_max_days', 'Max business days', { type: 'number' })}
              </div>
              {field('ship_countries', 'Ship to countries', { hint: '(2-letter codes, comma separated)' })}
              {toggle('stripe_automatic_tax', 'Calculate sales tax with Stripe Tax', '(Stripe Tax must be active in your Stripe dashboard)')}
            </div>
          </section>
          <section class="card">
            <div class="card-head">
              <h2>Inventory &amp; email</h2>
            </div>
            <div class="form-stack">
              {field('low_stock_threshold', 'Default low-stock alert level', { type: 'number' })}
              {field('email_from', 'Send emails from', { hint: '(must be on a domain verified in Resend)' })}
              {field('admin_notify_email', 'Email new orders to', { type: 'email' })}
            </div>
          </section>
          <section class="card">
            <div class="card-head">
              <h2>Optional features</h2>
            </div>
            <div class="form-stack">
              {toggle('feature_discounts', 'Discount codes', '(adds a code box to the cart)')}
              {toggle('feature_bundles', 'Bundles', '(sell several products together)')}
            </div>
          </section>
        </div>
        <section class="card">
          <div class="card-head">
            <h2>Shipping &amp; returns policy</h2>
          </div>
          <textarea name="policy_text" rows={6}>
            {s.policy_text}
          </textarea>
        </section>
        <div class="save-bar">
          <span></span>
          <button class="btn btn-primary">Save settings</button>
        </div>
      </form>

      <section class="card">
        <div class="card-head">
          <h2>System status</h2>
        </div>
        <table class="table">
          <tbody>
            {system.map((x) => (
              <tr>
                <td>{x.label}</td>
                <td>
                  <span class={`status ${x.ok ? 'status-paid' : 'status-cancelled'}`}>{x.ok ? 'OK' : 'Missing'}</span>
                </td>
                <td class="muted small">{x.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </AdminLayout>
  );
}
