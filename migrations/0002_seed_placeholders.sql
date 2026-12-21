-- Placeholder catalog so the store isn't empty on first deploy.
-- Edit or delete these from /admin/products. Prices are in cents.

INSERT INTO products (slug, name, description, price_cents, compare_at_cents, status, featured, sort_order) VALUES
('classic-logo-tee', 'SFAA Classic Logo Tee',
 'Soft, heavyweight cotton tee with the South Florida Airboat Adventures logo on the chest.

Built for hot days on the water. Pre-shrunk, tagless, and true to size.',
 2800, NULL, 'active', 1, 10),
('everglades-hoodie', 'Everglades Hoodie',
 'Midweight fleece hoodie for cool mornings out on the Glades. Kangaroo pocket, lined hood, and an embroidered logo.',
 5500, NULL, 'active', 1, 20),
('airboat-trucker-hat', 'Airboat Trucker Hat',
 'Structured trucker hat with a mesh back and adjustable snap closure. One size fits most.',
 3000, NULL, 'active', 1, 30),
('performance-fishing-shirt', 'UPF 50 Performance Shirt',
 'Lightweight long-sleeve shirt with UPF 50 sun protection. Moisture-wicking and quick-drying.',
 4500, 5200, 'active', 0, 40),
('gator-koozie', 'Gator Koozie',
 'Neoprene can koozie. Keeps your drink cold under the Florida sun.',
 800, NULL, 'active', 0, 50),
('logo-sticker-pack', 'Logo Sticker Pack',
 'Pack of three weatherproof vinyl stickers. Good for coolers, bumpers and water bottles.',
 600, NULL, 'active', 0, 60);

INSERT INTO variants (product_id, name, sku, price_cents, stock, sort_order) VALUES
((SELECT id FROM products WHERE slug = 'classic-logo-tee'), 'Small', 'TEE-S', NULL, 12, 1),
((SELECT id FROM products WHERE slug = 'classic-logo-tee'), 'Medium', 'TEE-M', NULL, 20, 2),
((SELECT id FROM products WHERE slug = 'classic-logo-tee'), 'Large', 'TEE-L', NULL, 18, 3),
((SELECT id FROM products WHERE slug = 'classic-logo-tee'), 'X-Large', 'TEE-XL', NULL, 4, 4),
((SELECT id FROM products WHERE slug = 'classic-logo-tee'), '2X-Large', 'TEE-2XL', 3100, 0, 5),
((SELECT id FROM products WHERE slug = 'everglades-hoodie'), 'Small', 'HOOD-S', NULL, 6, 1),
((SELECT id FROM products WHERE slug = 'everglades-hoodie'), 'Medium', 'HOOD-M', NULL, 10, 2),
((SELECT id FROM products WHERE slug = 'everglades-hoodie'), 'Large', 'HOOD-L', NULL, 10, 3),
((SELECT id FROM products WHERE slug = 'everglades-hoodie'), 'X-Large', 'HOOD-XL', NULL, 5, 4),
((SELECT id FROM products WHERE slug = 'airboat-trucker-hat'), 'One Size', 'HAT-OS', NULL, 3, 1),
((SELECT id FROM products WHERE slug = 'performance-fishing-shirt'), 'Small', 'UPF-S', NULL, 5, 1),
((SELECT id FROM products WHERE slug = 'performance-fishing-shirt'), 'Medium', 'UPF-M', NULL, 8, 2),
((SELECT id FROM products WHERE slug = 'performance-fishing-shirt'), 'Large', 'UPF-L', NULL, 8, 3),
((SELECT id FROM products WHERE slug = 'performance-fishing-shirt'), 'X-Large', 'UPF-XL', NULL, 2, 4),
((SELECT id FROM products WHERE slug = 'gator-koozie'), 'Default', 'KOOZIE', NULL, 40, 1),
((SELECT id FROM products WHERE slug = 'logo-sticker-pack'), 'Default', 'STICKERS', NULL, 0, 1);
