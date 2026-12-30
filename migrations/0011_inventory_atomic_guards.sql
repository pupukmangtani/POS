CREATE TABLE inventory_atomic_guard (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operation TEXT NOT NULL CHECK (
    operation IN ('checkout_stock', 'manual_stock', 'credit_limit', 'void')
  ),
  rows_changed INTEGER NOT NULL CHECK (rows_changed IN (0, 1))
);

CREATE TRIGGER inventory_atomic_guard_checkout_stock
BEFORE INSERT ON inventory_atomic_guard
WHEN NEW.operation = 'checkout_stock' AND NEW.rows_changed = 0
BEGIN
  SELECT RAISE(ABORT, 'INSUFFICIENT_BRANCH_STOCK');
END;

CREATE TRIGGER inventory_atomic_guard_manual_stock
BEFORE INSERT ON inventory_atomic_guard
WHEN NEW.operation = 'manual_stock' AND NEW.rows_changed = 0
BEGIN
  SELECT RAISE(ABORT, 'BRANCH_STOCK_NEGATIVE');
END;

CREATE TRIGGER inventory_atomic_guard_credit_limit
BEFORE INSERT ON inventory_atomic_guard
WHEN NEW.operation = 'credit_limit' AND NEW.rows_changed = 0
BEGIN
  SELECT RAISE(ABORT, 'CREDIT_LIMIT_EXCEEDED');
END;

CREATE TRIGGER inventory_atomic_guard_void
BEFORE INSERT ON inventory_atomic_guard
WHEN NEW.operation = 'void' AND NEW.rows_changed = 0
BEGIN
  SELECT RAISE(ABORT, 'TRANSACTION_ALREADY_VOID');
END;

CREATE TRIGGER branch_inventory_nonnegative_insert
BEFORE INSERT ON branch_inventory
WHEN NEW.stock_base < 0
BEGIN
  SELECT RAISE(ABORT, 'BRANCH_STOCK_NEGATIVE');
END;

CREATE TRIGGER branch_inventory_nonnegative_update
BEFORE UPDATE OF stock_base ON branch_inventory
WHEN NEW.stock_base < 0
BEGIN
  SELECT RAISE(ABORT, 'BRANCH_STOCK_NEGATIVE');
END;
