-- Core schema for the SFAA merch store.

CREATE TABLE products (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  slug              TEXT    NOT NULL UNIQUE,
  name              TEXT    NOT NULL,
  description       TEXT    NOT NULL DEFAULT '',
  type              TEXT    NOT NULL DEFAULT 'standard' CHECK (type IN ('standard', 'bundle')),
  price_cents       INTEGER NOT NULL CHECK (price_cents >= 0),
  compare_at_cents  INTEGER CHECK (compare_at_cents IS NULL OR compare_at_cents >= 0),
  status            TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('active', 'draft', 'archived')),
  -- What customers see when every variant is out of stock.
  sold_out_behavior TEXT    NOT NULL DEFAULT 'sold_out' CHECK (sold_out_behavior IN ('sold_out', 'hidden', 'backorder')),
  featured          INTEGER NOT NULL DEFAULT 0,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  seo_title         TEXT,
  seo_description   TEXT,
  created_at        TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Every product has at least one variant. Stock is tracked per variant.
CREATE TABLE variants (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id          INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name                TEXT    NOT NULL DEFAULT 'Default',
  sku                 TEXT,
  price_cents         INTEGER CHECK (price_cents IS NULL OR price_cents >= 0), -- NULL = use product price
  stock               INTEGER NOT NULL DEFAULT 0,
  low_stock_threshold INTEGER,                                                -- NULL = use global setting
  sort_order          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX variants_product ON variants(product_id);
CREATE UNIQUE INDEX variants_sku ON variants(sku) WHERE sku IS NOT NULL AND sku <> '';

-- Refuse any decrement that would oversell a product that does not allow backorders.
-- Because D1 batches are transactions, a failed reservation rolls back the whole cart.
CREATE TRIGGER variants_no_oversell
BEFORE UPDATE OF stock ON variants
WHEN NEW.stock < 0
 AND NEW.stock < OLD.stock
 AND (SELECT sold_out_behavior FROM products WHERE id = NEW.product_id) <> 'backorder'
BEGIN
  SELECT RAISE(ABORT, 'INSUFFICIENT_STOCK');
END;

CREATE TABLE product_images (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  r2_key     TEXT    NOT NULL,
  thumb_key  TEXT,
  alt        TEXT    NOT NULL DEFAULT '',
  width      INTEGER,
  height     INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX product_images_product ON product_images(product_id);

-- Bundles (feature-flagged): a bundle product is made of component variants.
CREATE TABLE bundle_items (
  bundle_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id INTEGER NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
  qty        INTEGER NOT NULL CHECK (qty > 0),
  PRIMARY KEY (bundle_id, variant_id)
);

CREATE TABLE orders (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id             TEXT    NOT NULL UNIQUE,
  status                TEXT    NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'paid', 'shipped', 'delivered', 'cancelled', 'refunded', 'expired')),
  stock_reserved        INTEGER NOT NULL DEFAULT 1, -- 1 while this order's items are deducted from stock
  stripe_session_id     TEXT    UNIQUE,
  stripe_payment_intent TEXT,
  email                 TEXT,
  customer_name         TEXT,
  phone                 TEXT,
  shipping_name         TEXT,
  shipping_address      TEXT,                       -- JSON
  subtotal_cents        INTEGER NOT NULL DEFAULT 0,
  discount_cents        INTEGER NOT NULL DEFAULT 0,
  shipping_cents        INTEGER NOT NULL DEFAULT 0,
  tax_cents             INTEGER NOT NULL DEFAULT 0,
  total_cents           INTEGER NOT NULL DEFAULT 0,
  discount_code         TEXT,
  carrier               TEXT,
  tracking_number       TEXT,
  notes                 TEXT,
  created_at            TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT    NOT NULL DEFAULT (datetime('now')),
  paid_at               TEXT,
  shipped_at            TEXT
);
CREATE INDEX orders_status ON orders(status, created_at);
CREATE INDEX orders_created ON orders(created_at);

CREATE TABLE order_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id         INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id       INTEGER REFERENCES products(id) ON DELETE SET NULL,
  variant_id       INTEGER REFERENCES variants(id) ON DELETE SET NULL,
  product_name     TEXT    NOT NULL,
  variant_name     TEXT    NOT NULL,
  sku              TEXT,
  unit_price_cents INTEGER NOT NULL,
  qty              INTEGER NOT NULL CHECK (qty > 0)
);
CREATE INDEX order_items_order ON order_items(order_id);

-- Exactly what each order deducted from stock (bundles expand to their components),
-- so the same amounts can be returned on expiry, cancellation or refund.
CREATE TABLE order_reservations (
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  variant_id INTEGER NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
  qty        INTEGER NOT NULL,
  PRIMARY KEY (order_id, variant_id)
);

-- Discount codes (feature-flagged).
CREATE TABLE discount_codes (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  code               TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  kind               TEXT    NOT NULL CHECK (kind IN ('percent', 'fixed')),
  value              INTEGER NOT NULL CHECK (value > 0), -- percent (1-100) or cents
  min_subtotal_cents INTEGER NOT NULL DEFAULT 0,
  max_uses           INTEGER,
  uses               INTEGER NOT NULL DEFAULT 0,
  active             INTEGER NOT NULL DEFAULT 1,
  expires_at         TEXT,
  stripe_coupon_id   TEXT,
  created_at         TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE login_attempts (
  ip       TEXT PRIMARY KEY,
  count    INTEGER NOT NULL,
  first_at INTEGER NOT NULL
);
