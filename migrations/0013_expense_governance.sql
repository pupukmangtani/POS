-- 0013_expense_governance.sql
-- Tahap 3E1 (backend, lokal): governance pengeluaran kasir.
-- Aditif: menambah kolom tanggal WIB, status siklus hidup, aktor/koreksi,
-- dan tabel revisi. Tidak mengubah amount/category/branch/relasi/created_at
-- pada baris lama.

ALTER TABLE expenses ADD COLUMN expense_date TEXT;
ALTER TABLE expenses ADD COLUMN receipt_url TEXT;
ALTER TABLE expenses ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE expenses ADD COLUMN created_by INTEGER REFERENCES users(id);
ALTER TABLE expenses ADD COLUMN edited_by INTEGER REFERENCES users(id);
ALTER TABLE expenses ADD COLUMN updated_at TEXT;
ALTER TABLE expenses ADD COLUMN replaces_id INTEGER REFERENCES expenses(id);
ALTER TABLE expenses ADD COLUMN correction_reason TEXT;
ALTER TABLE expenses ADD COLUMN corrected_by INTEGER REFERENCES users(id);
ALTER TABLE expenses ADD COLUMN corrected_at TEXT;
ALTER TABLE expenses ADD COLUMN deleted_by INTEGER REFERENCES users(id);
ALTER TABLE expenses ADD COLUMN deleted_at TEXT;
ALTER TABLE expenses ADD COLUMN delete_reason TEXT;

-- Backfill tanggal WIB dari created_at yang sudah disimpan sebagai
-- dinding waktu WIB (nowWibIso). Status default 'active' sudah terisi.
UPDATE expenses
SET expense_date = substr(created_at, 1, 10)
WHERE expense_date IS NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_branch_date_status
  ON expenses(branch_id, expense_date, status);

CREATE INDEX IF NOT EXISTS idx_expenses_creator_date_status
  ON expenses(created_by, expense_date, status);

CREATE INDEX IF NOT EXISTS idx_expenses_replaces
  ON expenses(replaces_id);

CREATE TABLE IF NOT EXISTS expense_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (
    action IN ('create', 'update', 'delete', 'correct', 'replacement')
  ),
  actor_user_id INTEGER,
  actor_name TEXT,
  actor_username TEXT,
  reason TEXT,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_expense_revisions_expense
  ON expense_revisions(expense_id);
