CREATE TABLE branches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX idx_branches_single_primary ON branches(is_primary) WHERE is_primary = 1;

INSERT INTO branches (name, address, phone, is_primary)
VALUES (
  'Palasari Cibiru',
  COALESCE((SELECT value FROM store_settings WHERE key = 'store_address'), 'Jl. Palasari, Cibiru, Kota Bandung'),
  COALESCE((SELECT value FROM store_settings WHERE key = 'store_phone'), ''),
  1
);

ALTER TABLE users ADD COLUMN branch_id INTEGER REFERENCES branches(id);
UPDATE users
SET branch_id = (SELECT id FROM branches WHERE is_primary = 1)
WHERE role = 'kasir';

CREATE TABLE branch_inventory (
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  stock_base REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (branch_id, product_id)
);

INSERT INTO branch_inventory (branch_id, product_id, stock_base)
SELECT b.id, p.id, p.stock_base
FROM branches b
CROSS JOIN products p
WHERE b.is_primary = 1;

ALTER TABLE customers ADD COLUMN branch_id INTEGER REFERENCES branches(id);
ALTER TABLE transactions ADD COLUMN branch_id INTEGER REFERENCES branches(id);
ALTER TABLE debt_payments ADD COLUMN branch_id INTEGER REFERENCES branches(id);
ALTER TABLE stock_movements ADD COLUMN branch_id INTEGER REFERENCES branches(id);
ALTER TABLE expenses ADD COLUMN branch_id INTEGER REFERENCES branches(id);

UPDATE customers SET branch_id = (SELECT id FROM branches WHERE is_primary = 1);
UPDATE transactions SET branch_id = (SELECT id FROM branches WHERE is_primary = 1);
UPDATE debt_payments SET branch_id = (SELECT id FROM branches WHERE is_primary = 1);
UPDATE stock_movements SET branch_id = (SELECT id FROM branches WHERE is_primary = 1);
UPDATE expenses SET branch_id = (SELECT id FROM branches WHERE is_primary = 1);

CREATE INDEX idx_branch_inventory_product ON branch_inventory(product_id);
CREATE INDEX idx_users_branch ON users(branch_id);
CREATE INDEX idx_customers_branch ON customers(branch_id);
CREATE INDEX idx_transactions_branch_created ON transactions(branch_id, created_at);
CREATE INDEX idx_debt_payments_branch_created ON debt_payments(branch_id, created_at);
CREATE INDEX idx_stock_movements_branch_product ON stock_movements(branch_id, product_id);
CREATE INDEX idx_expenses_branch_created ON expenses(branch_id, created_at);
