-- Mangtani POS & Back Office - Seed Data (Palasari, Cibiru, Bandung)

INSERT OR IGNORE INTO store_settings (key, value) VALUES
  ('store_name', 'Mangtani — Supply Farming'),
  ('store_tagline', 'Tumbuh Bersama Petani'),
  ('store_address', 'Jl. Palasari, Cibiru, Kota Bandung'),
  ('store_phone', '0812-2021-8899'),
  ('default_due_days', '14');

INSERT OR IGNORE INTO users (id, name, username, password_hash, role, is_active) VALUES
  (1, 'Mang Tani (Owner)', 'owner', 'pbkdf2$100000$82b9b7bdc7d5c88ae0c14fd0f6e0e385$f5efe2ab373774bc61a2ea0a2d314181b005b6c351c5a30e243b08a57754e5fe', 'owner', 1),
  (2, 'Teh Sari (Kasir)', 'kasir', 'pbkdf2$100000$fc482e97bd3890caba2dcc98c281eb7f$62028b39f625155ffe661686e0dd51df5595b2dc33330922cb2d0b99745d6443', 'kasir', 1);

INSERT OR IGNORE INTO categories (id, name) VALUES
  (1, 'Pupuk'),
  (2, 'Benih'),
  (3, 'Obat & Pestisida'),
  (4, 'Media Tanam'),
  (5, 'Alat Tani');

INSERT OR IGNORE INTO products (id, category_id, name, sku, base_unit, stock_base, min_stock_base, cost_price_per_base, is_active) VALUES
  (1, 1, 'Pupuk NPK Mutiara 16-16-16', 'PPK-NPK16', 'kg', 350, 50, 15000, 1),
  (2, 1, 'Pupuk Urea Putih', 'PPK-UREA', 'kg', 400, 100, 6500, 1),
  (3, 1, 'Pupuk Organik Petroganik', 'PPK-PETRO', 'kg', 240, 40, 1800, 1),
  (4, 2, 'Benih Jagung Manis Paragon F1', 'BNH-PRG1', 'pcs', 28, 10, 95000, 1),
  (5, 2, 'Benih Cabai Rawit Ori 212', 'BNH-ORI212', 'pcs', 18, 8, 38000, 1),
  (6, 2, 'Benih Padi Inpari 32', 'BNH-INP32', 'kg', 125, 25, 13500, 1),
  (7, 3, 'Fungisida Antracol 70 WP', 'OBT-ANT70', 'gram', 12000, 3000, 145, 1),
  (8, 3, 'Insektisida Decis 25 EC', 'OBT-DEC25', 'botol', 9, 12, 42000, 1),
  (9, 4, 'Sekam Bakar & Cocopeat Mix', 'MED-SKM10', 'kg', 90, 20, 3000, 1),
  (10, 5, 'Sprayer Elektrik Swan 16L', 'ALT-SWN16', 'pcs', 4, 2, 480000, 1);

INSERT OR IGNORE INTO product_units (id, product_id, unit_name, conversion_qty, sell_price) VALUES
  (1, 1, 'Karung 50kg', 50, 850000),
  (2, 1, 'Ecer 1kg', 1, 19000),
  (3, 1, 'Repack 0.5kg', 0.5, 10000),
  (4, 2, 'Karung 50kg', 50, 360000),
  (5, 2, 'Ecer 1kg', 1, 8500),
  (6, 3, 'Karung 40kg', 40, 92000),
  (7, 3, 'Ecer 5kg', 5, 14000),
  (8, 4, 'Sachet 250g', 1, 115000),
  (9, 4, 'Pack 10 Sachet', 10, 1100000),
  (10, 5, 'Sachet 10g', 1, 48000),
  (11, 6, 'Kantong 5kg', 5, 80000),
  (12, 6, 'Ecer 1kg', 1, 17500),
  (13, 7, 'Pack 1kg', 1000, 168000),
  (14, 7, 'Pack 500g', 500, 89000),
  (15, 7, 'Sachet 250g', 250, 47000),
  (16, 8, 'Botol 100ml', 1, 52000),
  (17, 9, 'Karung 10kg', 10, 42000),
  (18, 9, 'Kantong 2kg', 2, 10000),
  (19, 10, 'Unit 16L', 1, 575000);

INSERT OR IGNORE INTO customers (id, name, phone, address, notes, credit_limit, total_debt) VALUES
  (1, 'Kang Asep Suherman', '081322456789', 'Blok Sawah Pasir, Palasari', 'Petani cabai & jagung langganan', 3000000, 650000),
  (2, 'Mang Ujang Tatang', '085220112233', 'Blok Cikoneng, Cibiru', 'Bayar tiap panen bulanan', 2500000, 360000),
  (3, 'Bu Imas Kartini', '081299887766', 'Kampung Cilengkrang Wetan', 'Kebun sayur hidroponik & polybag', 1500000, 0),
  (4, 'Pa Haji Dedi', '081809001122', 'Blok Manglayang Timur', 'Kelompok Tani Harapan Jaya', 5000000, 0);

INSERT OR IGNORE INTO transactions (id, invoice_no, user_id, customer_id, subtotal, discount, total, paid_amount, payment_method, status, due_date, notes, created_at) VALUES
  (1, 'MT-20261224-0001', 2, 1, 850000, 0, 850000, 200000, 'dp_kasbon', 'kasbon', date('now', '+7 hours', '+10 days'), 'DP tunai 200rb, sisa panen jagung', datetime('now', '+7 hours', '-2 days')),
  (2, 'MT-20261225-0001', 2, 2, 360000, 0, 360000, 0, 'kasbon', 'kasbon', date('now', '+7 hours', '-1 days'), 'Kasbon pupuk urea 1 karung', datetime('now', '+7 hours', '-1 days')),
  (3, 'MT-20261225-0002', 2, 3, 215000, 0, 215000, 215000, 'qris', 'lunas', NULL, 'Pembelian benih & fungisida', datetime('now', '+7 hours', '-1 days')),
  (4, 'MT-20261226-0001', 2, 4, 1210000, 10000, 1200000, 1200000, 'tunai', 'lunas', NULL, 'Diskon langganan kelompok tani', datetime('now', '+7 hours', '-2 hours'));

INSERT OR IGNORE INTO transaction_items (id, transaction_id, product_id, product_name, unit_name, qty, conversion_qty, base_qty_deducted, unit_price, unit_cost, subtotal) VALUES
  (1, 1, 1, 'Pupuk NPK Mutiara 16-16-16', 'Karung 50kg', 1, 50, 50, 850000, 750000, 850000),
  (2, 2, 2, 'Pupuk Urea Putih', 'Karung 50kg', 1, 50, 50, 360000, 325000, 360000),
  (3, 3, 7, 'Fungisida Antracol 70 WP', 'Pack 1kg', 1, 1000, 1000, 168000, 145000, 168000),
  (4, 3, 7, 'Fungisida Antracol 70 WP', 'Sachet 250g', 1, 250, 250, 47000, 36250, 47000),
  (5, 4, 4, 'Benih Jagung Manis Paragon F1', 'Pack 10 Sachet', 1, 10, 10, 1100000, 950000, 1100000),
  (6, 4, 1, 'Pupuk NPK Mutiara 16-16-16', 'Ecer 1kg', 5, 1, 5, 19000, 15000, 95000),
  (7, 4, 1, 'Pupuk NPK Mutiara 16-16-16', 'Repack 0.5kg', 1.5, 0.5, 0.75, 10000, 7500, 15000);

INSERT OR IGNORE INTO stock_movements (id, product_id, user_id, type, base_qty_change, notes, created_at) VALUES
  (1, 1, 1, 'in', 405.75, 'Stok awal & kulakan distributor', datetime('now', '+7 hours', '-5 days')),
  (2, 1, 2, 'sale', -50, 'Penjualan MT-20261224-0001', datetime('now', '+7 hours', '-2 days')),
  (3, 2, 2, 'sale', -50, 'Penjualan MT-20261225-0001', datetime('now', '+7 hours', '-1 days')),
  (4, 7, 2, 'sale', -1250, 'Penjualan MT-20261225-0002', datetime('now', '+7 hours', '-1 days')),
  (5, 4, 2, 'sale', -10, 'Penjualan MT-20261226-0001', datetime('now', '+7 hours', '-2 hours'));

INSERT OR IGNORE INTO expenses (id, user_id, title, category, amount, notes, created_at) VALUES
  (1, 1, 'Plastik Repack 0.5kg & 1kg', 'Perlengkapan Kios', 65000, '2 bal plastik tebal', datetime('now', '+7 hours', '-1 days')),
  (2, 1, 'Bensin Pick-up Antar Pupuk', 'Transportasi', 50000, 'Antar ke Blok Sawah Pasir', datetime('now', '+7 hours', '-3 hours'));
