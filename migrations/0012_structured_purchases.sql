CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 160),
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  total_debt REAL NOT NULL DEFAULT 0 CHECK (total_debt >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_suppliers_active_name
  ON suppliers(is_active, name);

CREATE TABLE purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_code TEXT NOT NULL UNIQUE,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE RESTRICT,
  supplier_name_snapshot TEXT,
  requested_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  requested_by_name TEXT NOT NULL,
  requested_by_username TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  gross_subtotal REAL CHECK (gross_subtotal IS NULL OR gross_subtotal >= 0),
  item_discount_total REAL CHECK (item_discount_total IS NULL OR item_discount_total >= 0),
  header_discount REAL CHECK (header_discount IS NULL OR header_discount >= 0),
  net_item_total REAL CHECK (net_item_total IS NULL OR net_item_total >= 0),
  freight REAL CHECK (freight IS NULL OR freight >= 0),
  total_amount REAL CHECK (total_amount IS NULL OR total_amount >= 0),
  payment_method TEXT CHECK (
    payment_method IS NULL OR payment_method IN ('tunai', 'transfer', 'qris', 'utang_supplier')
  ),
  paid_amount REAL CHECK (paid_amount IS NULL OR paid_amount >= 0),
  supplier_debt REAL CHECK (supplier_debt IS NULL OR supplier_debt >= 0),
  payment_status TEXT CHECK (
    payment_status IS NULL OR payment_status IN ('unpaid', 'partial', 'paid')
  ),
  due_date TEXT,
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  rejection_reason TEXT,
  cancelled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at TEXT,
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (gross_subtotal IS NULL AND item_discount_total IS NULL AND header_discount IS NULL
      AND net_item_total IS NULL AND freight IS NULL AND total_amount IS NULL
      AND payment_method IS NULL AND paid_amount IS NULL AND supplier_debt IS NULL
      AND payment_status IS NULL)
    OR
    (gross_subtotal IS NOT NULL AND item_discount_total IS NOT NULL
      AND header_discount IS NOT NULL AND net_item_total IS NOT NULL
      AND freight IS NOT NULL AND total_amount IS NOT NULL
      AND payment_method IS NOT NULL AND paid_amount IS NOT NULL
      AND supplier_debt IS NOT NULL AND payment_status IS NOT NULL)
  ),
  CHECK (
    total_amount IS NULL
    OR ABS(total_amount - (net_item_total + freight)) <= 0.000001
  ),
  CHECK (
    supplier_debt IS NULL
    OR ABS(supplier_debt - MAX(total_amount - paid_amount, 0)) <= 0.000001
  ),
  CHECK (
    supplier_debt IS NULL OR supplier_debt = 0
    OR (supplier_id IS NOT NULL AND due_date IS NOT NULL)
  ),
  CHECK (
    payment_method IS NULL OR payment_method = 'utang_supplier'
    OR paid_amount >= total_amount - 0.000001
  ),
  CHECK (
    payment_status IS NULL
    OR (supplier_debt = 0 AND payment_status = 'paid')
    OR (supplier_debt > 0 AND paid_amount = 0 AND payment_status = 'unpaid')
    OR (supplier_debt > 0 AND paid_amount > 0 AND payment_status = 'partial')
  ),
  CHECK (
    status <> 'approved'
    OR (total_amount IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  ),
  CHECK (
    status <> 'rejected'
    OR (rejection_reason IS NOT NULL AND length(trim(rejection_reason)) > 0)
  )
);

CREATE INDEX idx_purchases_branch_status_created
  ON purchases(branch_id, status, created_at DESC);
CREATE INDEX idx_purchases_status_created
  ON purchases(status, created_at DESC);
CREATE INDEX idx_purchases_requester_status
  ON purchases(requested_by, status, created_at DESC);
CREATE INDEX idx_purchases_supplier_created
  ON purchases(supplier_id, created_at DESC);

CREATE TABLE purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name_snapshot TEXT NOT NULL,
  unit_name_snapshot TEXT NOT NULL,
  conversion_qty REAL NOT NULL CHECK (conversion_qty > 0),
  qty REAL NOT NULL CHECK (qty > 0),
  base_qty REAL NOT NULL CHECK (base_qty > 0),
  unit_purchase_price REAL CHECK (unit_purchase_price IS NULL OR unit_purchase_price >= 0),
  item_discount REAL NOT NULL DEFAULT 0 CHECK (item_discount >= 0),
  header_discount_allocation REAL NOT NULL DEFAULT 0 CHECK (header_discount_allocation >= 0),
  net_amount REAL CHECK (net_amount IS NULL OR net_amount >= 0),
  net_cost_per_base REAL CHECK (net_cost_per_base IS NULL OR net_cost_per_base >= 0),
  position INTEGER NOT NULL CHECK (position >= 0),
  UNIQUE (purchase_id, position),
  CHECK (
    (unit_purchase_price IS NULL AND item_discount = 0
      AND header_discount_allocation = 0 AND net_amount IS NULL
      AND net_cost_per_base IS NULL)
    OR
    (unit_purchase_price IS NOT NULL AND net_amount IS NOT NULL
      AND net_cost_per_base IS NOT NULL)
  )
);

CREATE INDEX idx_purchase_items_purchase
  ON purchase_items(purchase_id, position, id);
CREATE INDEX idx_purchase_items_product
  ON purchase_items(product_id, purchase_id);

ALTER TABLE expenses
  ADD COLUMN purchase_id INTEGER REFERENCES purchases(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX idx_expenses_purchase
  ON expenses(purchase_id)
  WHERE purchase_id IS NOT NULL;

CREATE TABLE purchase_atomic_guard (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operation TEXT NOT NULL CHECK (
    operation IN ('purchase_transition', 'purchase_inventory', 'supplier_debt')
  ),
  rows_changed INTEGER NOT NULL CHECK (rows_changed IN (0, 1))
);

CREATE TRIGGER purchase_atomic_guard_transition
BEFORE INSERT ON purchase_atomic_guard
WHEN NEW.operation = 'purchase_transition' AND NEW.rows_changed = 0
BEGIN
  SELECT RAISE(ABORT, 'PURCHASE_NOT_PENDING');
END;

CREATE TRIGGER purchase_atomic_guard_inventory
BEFORE INSERT ON purchase_atomic_guard
WHEN NEW.operation = 'purchase_inventory' AND NEW.rows_changed = 0
BEGIN
  SELECT RAISE(ABORT, 'PURCHASE_INVENTORY_MISSING');
END;

CREATE TRIGGER purchase_atomic_guard_supplier_debt
BEFORE INSERT ON purchase_atomic_guard
WHEN NEW.operation = 'supplier_debt' AND NEW.rows_changed = 0
BEGIN
  SELECT RAISE(ABORT, 'PURCHASE_SUPPLIER_MISSING');
END;

CREATE TRIGGER purchases_terminal_no_update
BEFORE UPDATE ON purchases
WHEN OLD.status <> 'pending'
BEGIN
  SELECT RAISE(ABORT, 'PURCHASE_TERMINAL');
END;

CREATE TRIGGER purchases_approved_no_delete
BEFORE DELETE ON purchases
WHEN OLD.status = 'approved'
BEGIN
  SELECT RAISE(ABORT, 'APPROVED_PURCHASE_IMMUTABLE');
END;

CREATE TRIGGER purchase_items_approved_no_insert
BEFORE INSERT ON purchase_items
WHEN (SELECT status FROM purchases WHERE id = NEW.purchase_id) = 'approved'
BEGIN
  SELECT RAISE(ABORT, 'APPROVED_PURCHASE_IMMUTABLE');
END;

CREATE TRIGGER purchase_items_approved_no_update
BEFORE UPDATE ON purchase_items
WHEN (SELECT status FROM purchases WHERE id = OLD.purchase_id) = 'approved'
  OR (SELECT status FROM purchases WHERE id = NEW.purchase_id) = 'approved'
BEGIN
  SELECT RAISE(ABORT, 'APPROVED_PURCHASE_IMMUTABLE');
END;

CREATE TRIGGER purchase_items_approved_no_delete
BEFORE DELETE ON purchase_items
WHEN (SELECT status FROM purchases WHERE id = OLD.purchase_id) = 'approved'
BEGIN
  SELECT RAISE(ABORT, 'APPROVED_PURCHASE_IMMUTABLE');
END;

ALTER TABLE stock_movements
  ADD COLUMN purchase_id INTEGER REFERENCES purchases(id);

CREATE INDEX idx_stock_movements_purchase
  ON stock_movements(purchase_id);
