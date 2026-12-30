CREATE TABLE salary_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  salary_type TEXT NOT NULL CHECK (salary_type IN ('monthly', 'daily', 'per_shift')),
  monthly_salary INTEGER CHECK (monthly_salary IS NULL OR monthly_salary > 0),
  daily_rate INTEGER CHECK (daily_rate IS NULL OR daily_rate > 0),
  shift_rate INTEGER CHECK (shift_rate IS NULL OR shift_rate > 0),
  meal_allowance_per_day INTEGER NOT NULL DEFAULT 0
    CHECK (meal_allowance_per_day >= 0),
  transport_allowance_per_day INTEGER NOT NULL DEFAULT 0
    CHECK (transport_allowance_per_day >= 0),
  denominator_branch_id INTEGER REFERENCES branches(id) ON DELETE RESTRICT,
  effective_from TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (salary_type = 'monthly' AND monthly_salary IS NOT NULL AND denominator_branch_id IS NOT NULL)
    OR (salary_type = 'daily' AND daily_rate IS NOT NULL)
    OR (salary_type = 'per_shift' AND shift_rate IS NOT NULL)
  )
);

CREATE INDEX idx_salary_profiles_active_effective
  ON salary_profiles(is_active, effective_from);

CREATE TABLE payrolls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  period TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'paid')),
  profile_snapshot_json TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  components_json TEXT NOT NULL,
  total_rupiah INTEGER NOT NULL CHECK (total_rupiah >= 0),
  is_provisional INTEGER NOT NULL DEFAULT 0 CHECK (is_provisional IN (0, 1)),
  snapshot_json TEXT,
  paid_at TEXT,
  paid_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  payment_branch_id INTEGER REFERENCES branches(id) ON DELETE RESTRICT,
  payment_reference TEXT UNIQUE,
  version INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, period),
  CHECK (length(period) = 7),
  CHECK (
    (status = 'draft' AND paid_at IS NULL AND paid_by IS NULL AND snapshot_json IS NULL)
    OR
    (status = 'paid' AND paid_at IS NOT NULL AND paid_by IS NOT NULL
      AND payment_branch_id IS NOT NULL AND payment_reference IS NOT NULL
      AND snapshot_json IS NOT NULL)
  )
);

CREATE INDEX idx_payrolls_period_status
  ON payrolls(period, status, user_id);

CREATE TABLE payroll_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payroll_id INTEGER NOT NULL REFERENCES payrolls(id) ON DELETE RESTRICT,
  adjustment_type TEXT NOT NULL CHECK (
    adjustment_type IN ('overtime', 'bonus', 'deduction')
  ),
  amount_rupiah INTEGER NOT NULL CHECK (amount_rupiah > 0),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_payroll_adjustments_payroll
  ON payroll_adjustments(payroll_id, id);

ALTER TABLE expenses
  ADD COLUMN payroll_id INTEGER REFERENCES payrolls(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX idx_expenses_payroll
  ON expenses(payroll_id)
  WHERE payroll_id IS NOT NULL;

CREATE TRIGGER payroll_paid_no_update
BEFORE UPDATE ON payrolls
WHEN OLD.status = 'paid'
BEGIN
  SELECT RAISE(ABORT, 'Payroll yang sudah dibayar tidak dapat diubah.');
END;

CREATE TRIGGER payroll_paid_no_delete
BEFORE DELETE ON payrolls
WHEN OLD.status = 'paid'
BEGIN
  SELECT RAISE(ABORT, 'Payroll yang sudah dibayar tidak dapat dihapus.');
END;

CREATE TRIGGER payroll_adjustment_no_paid_insert
BEFORE INSERT ON payroll_adjustments
WHEN (SELECT status FROM payrolls WHERE id = NEW.payroll_id) = 'paid'
BEGIN
  SELECT RAISE(ABORT, 'Penyesuaian payroll dibayar tidak dapat diubah.');
END;

CREATE TRIGGER payroll_adjustment_no_paid_update
BEFORE UPDATE ON payroll_adjustments
WHEN (SELECT status FROM payrolls WHERE id = OLD.payroll_id) = 'paid'
  OR (SELECT status FROM payrolls WHERE id = NEW.payroll_id) = 'paid'
BEGIN
  SELECT RAISE(ABORT, 'Penyesuaian payroll dibayar tidak dapat diubah.');
END;

CREATE TRIGGER payroll_adjustment_no_paid_delete
BEFORE DELETE ON payroll_adjustments
WHEN (SELECT status FROM payrolls WHERE id = OLD.payroll_id) = 'paid'
BEGIN
  SELECT RAISE(ABORT, 'Penyesuaian payroll dibayar tidak dapat diubah.');
END;
