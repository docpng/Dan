import type { BundleItem, Env, Product, ProductImage, Variant } from '../types';
import { type Settings, int } from './settings';

export interface VariantView extends Variant {
  price: number; // effective price in cents
  available: number; // units purchasable right now (Infinity for backorder)
  purchasable: boolean;
  lowStock: boolean;
}

export interface ProductView extends Product {
  variants: VariantView[];
  images: ProductImage[];
  bundleItems: (BundleItem & { variant_name: string; product_name: string })[];
  minPrice: number;
  maxPrice: number;
  totalStock: number;
  soldOut: boolean; // no variant purchasable
  backorder: boolean; // sold out of real stock, but backorders allowed
}


function lowThreshold(v: Variant, s: Settings) {
  return v.low_stock_threshold ?? int(s, 'low_stock_threshold');
}

/** Load products (by filter) with variants, images and computed availability. */
export async function loadProducts(
  env: Env,
  s: Settings,
  opts: { where?: string; params?: unknown[]; order?: string } = {}
): Promise<ProductView[]> {
  const where = opts.where ? `WHERE ${opts.where}` : '';
  const order = opts.order ?? 'p.sort_order, p.id';
  const { results: products } = await env.DB.prepare(`SELECT p.* FROM products p ${where} ORDER BY ${order}`)
    .bind(...(opts.params ?? []))
    .all<Product>();
  if (!products.length) return [];

  const ids = products.map((p) => p.id);
  const ph = ids.map(() => '?').join(',');
  const [variantsRes, imagesRes, bundleRes] = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM variants WHERE product_id IN (${ph}) ORDER BY sort_order, id`).bind(...ids),
    env.DB.prepare(`SELECT * FROM product_images WHERE product_id IN (${ph}) ORDER BY sort_order, id`).bind(...ids),
    env.DB.prepare(
      `SELECT b.*, v.name AS variant_name, p.name AS product_name, v.stock AS c_stock, p.sold_out_behavior AS c_behavior
       FROM bundle_items b JOIN variants v ON v.id = b.variant_id JOIN products p ON p.id = v.product_id
       WHERE b.bundle_id IN (${ph})`
    ).bind(...ids),
  ]);
  const variants = variantsRes.results as Variant[];
  const images = imagesRes.results as ProductImage[];
  const bundle = bundleRes.results as (BundleItem & {
    variant_name: string;
    product_name: string;
    c_stock: number;
    c_behavior: Product['sold_out_behavior'];
  })[];

  return products.map((p) => {
    const items = bundle.filter((b) => b.bundle_id === p.id);
    let bundleAvailable = Infinity;
    if (p.type === 'bundle') {
      for (const b of items) {
        if (b.c_behavior === 'backorder') continue;
        bundleAvailable = Math.min(bundleAvailable, Math.max(0, Math.floor(b.c_stock / b.qty)));
      }
      if (!items.length) bundleAvailable = 0;
    }

    const vs: VariantView[] = variants
      .filter((v) => v.product_id === p.id)
      .map((v) => {
        const realStock = p.type === 'bundle' ? (bundleAvailable === Infinity ? 0 : bundleAvailable) : Math.max(0, v.stock);
        const backorderOk = p.type === 'bundle' ? bundleAvailable === Infinity : p.sold_out_behavior === 'backorder';
        const available = p.type === 'bundle' ? bundleAvailable : backorderOk ? Infinity : realStock;
        return {
          ...v,
          stock: p.type === 'bundle' ? realStock : v.stock,
          price: v.price_cents ?? p.price_cents,
          available,
          purchasable: available > 0,
          lowStock: available !== Infinity && available > 0 && available <= lowThreshold(v, s),
        };
      });

    const prices = vs.map((v) => v.price);
    const totalStock = vs.reduce((n, v) => n + Math.max(0, v.stock), 0);
    const soldOut = !vs.some((v) => v.purchasable);
    return {
      ...p,
      variants: vs,
      images: images.filter((i) => i.product_id === p.id),
      bundleItems: items.map(({ c_stock, c_behavior, ...rest }) => rest),
      minPrice: prices.length ? Math.min(...prices) : p.price_cents,
      maxPrice: prices.length ? Math.max(...prices) : p.price_cents,
      totalStock,
      soldOut,
      backorder: !soldOut && totalStock === 0,
    };
  });
}

/** Products customers can see in listings. */
export async function loadStorefront(env: Env, s: Settings) {
  const all = await loadProducts(env, s, { where: "p.status = 'active'" });
  return all.filter((p) => p.variants.length > 0 && !(p.soldOut && p.sold_out_behavior === 'hidden'));
}

export async function loadProductBySlug(env: Env, s: Settings, slug: string) {
  const [p] = await loadProducts(env, s, { where: "p.slug = ? AND p.status = 'active'", params: [slug] });
  return p ?? null;
}

export async function loadProductById(env: Env, s: Settings, id: number) {
  const [p] = await loadProducts(env, s, { where: 'p.id = ?', params: [id] });
  return p ?? null;
}

/** Load a set of variants (with their product rows) for pricing a cart. */
export async function loadVariantsForCart(env: Env, s: Settings, variantIds: number[]) {
  if (!variantIds.length) return new Map<number, { product: ProductView; variant: VariantView }>();
  const ph = variantIds.map(() => '?').join(',');
  const products = await loadProducts(env, s, {
    where: `p.id IN (SELECT product_id FROM variants WHERE id IN (${ph}))`,
    params: variantIds,
  });
  const map = new Map<number, { product: ProductView; variant: VariantView }>();
  for (const product of products) for (const variant of product.variants) map.set(variant.id, { product, variant });
  return map;
}

export function imageUrl(key: string | null | undefined): string {
  return key ? `/images/${key}` : '';
}

export function primaryImage(p: ProductView): { src: string; thumb: string; alt: string } {
  const img = p.images[0];
  if (!img) return { src: `/placeholder/${p.id}.svg`, thumb: `/placeholder/${p.id}.svg`, alt: p.name };
  return { src: imageUrl(img.r2_key), thumb: imageUrl(img.thumb_key ?? img.r2_key), alt: img.alt || p.name };
}

