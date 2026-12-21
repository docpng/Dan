export interface Env {
  DB: D1Database;
  IMAGES: R2Bucket;
  ASSETS: Fetcher;
  SITE_URL: string;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  RESEND_API_KEY?: string;
  /** Local testing only: point Stripe calls at a mock server. */
  STRIPE_API_BASE?: string;
}

export type AppEnv = { Bindings: Env };

export type ProductStatus = 'active' | 'draft' | 'archived';
export type SoldOutBehavior = 'sold_out' | 'hidden' | 'backorder';
export type OrderStatus = 'pending' | 'paid' | 'shipped' | 'delivered' | 'cancelled' | 'refunded' | 'expired';

export interface Product {
  id: number;
  slug: string;
  name: string;
  description: string;
  type: 'standard' | 'bundle';
  price_cents: number;
  compare_at_cents: number | null;
  status: ProductStatus;
  sold_out_behavior: SoldOutBehavior;
  featured: number;
  sort_order: number;
  seo_title: string | null;
  seo_description: string | null;
  created_at: string;
  updated_at: string;
}

export interface Variant {
  id: number;
  product_id: number;
  name: string;
  sku: string | null;
  price_cents: number | null;
  stock: number;
  low_stock_threshold: number | null;
  sort_order: number;
}

export interface ProductImage {
  id: number;
  product_id: number;
  r2_key: string;
  thumb_key: string | null;
  alt: string;
  width: number | null;
  height: number | null;
  sort_order: number;
}

export interface BundleItem {
  bundle_id: number;
  variant_id: number;
  qty: number;
}

export interface Order {
  id: number;
  public_id: string;
  status: OrderStatus;
  stock_reserved: number;
  stripe_session_id: string | null;
  stripe_payment_intent: string | null;
  email: string | null;
  customer_name: string | null;
  phone: string | null;
  shipping_name: string | null;
  shipping_address: string | null;
  subtotal_cents: number;
  discount_cents: number;
  shipping_cents: number;
  tax_cents: number;
  total_cents: number;
  discount_code: string | null;
  carrier: string | null;
  tracking_number: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  shipped_at: string | null;
}

export interface OrderItem {
  id: number;
  order_id: number;
  product_id: number | null;
  variant_id: number | null;
  product_name: string;
  variant_name: string;
  sku: string | null;
  unit_price_cents: number;
  qty: number;
}

export interface DiscountCode {
  id: number;
  code: string;
  kind: 'percent' | 'fixed';
  value: number;
  min_subtotal_cents: number;
  max_uses: number | null;
  uses: number;
  active: number;
  expires_at: string | null;
  stripe_coupon_id: string | null;
  created_at: string;
}

export interface Address {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
}
