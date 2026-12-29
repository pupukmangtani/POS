CREATE TABLE user_branch_permissions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, branch_id)
);

CREATE UNIQUE INDEX idx_user_branch_permissions_one_primary
  ON user_branch_permissions(user_id)
  WHERE is_primary = 1;

INSERT OR IGNORE INTO user_branch_permissions (user_id, branch_id, is_primary)
SELECT id, branch_id, 1
FROM users
WHERE role = 'kasir' AND branch_id IS NOT NULL;

CREATE TABLE auth_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  mode TEXT NOT NULL CHECK (mode IN ('normal', 'cashier', 'substitute')),
  valid_for_date TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  ended_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  end_reason TEXT,
  CHECK (
    (mode = 'normal' AND branch_id IS NULL AND valid_for_date IS NULL)
    OR (mode = 'cashier' AND (branch_id IS NOT NULL OR ended_at IS NOT NULL))
    OR (
      mode = 'substitute'
      AND valid_for_date IS NOT NULL
      AND (branch_id IS NOT NULL OR ended_at IS NOT NULL)
    )
  )
);

CREATE UNIQUE INDEX idx_auth_sessions_one_active_per_user
  ON auth_sessions(user_id)
  WHERE ended_at IS NULL;

CREATE UNIQUE INDEX idx_auth_sessions_one_active_per_branch
  ON auth_sessions(branch_id)
  WHERE ended_at IS NULL AND branch_id IS NOT NULL;

CREATE INDEX idx_auth_sessions_active_started
  ON auth_sessions(ended_at, started_at);

CREATE TABLE cashier_absences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  absence_date TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  marked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  marked_at TEXT NOT NULL DEFAULT (datetime('now')),
  cancelled_at TEXT,
  cancelled_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX idx_cashier_absences_one_active_per_day
  ON cashier_absences(user_id, absence_date)
  WHERE cancelled_at IS NULL;

CREATE INDEX idx_cashier_absences_date
  ON cashier_absences(absence_date, cancelled_at);

CREATE TABLE substitute_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  absence_id INTEGER NOT NULL REFERENCES cashier_absences(id) ON DELETE CASCADE,
  replacement_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  work_date TEXT NOT NULL,
  assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  cancelled_at TEXT,
  cancelled_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX idx_substitute_assignments_one_active_per_absence
  ON substitute_assignments(absence_id)
  WHERE cancelled_at IS NULL;

CREATE UNIQUE INDEX idx_substitute_assignments_user_branch_date
  ON substitute_assignments(replacement_user_id, branch_id, work_date)
  WHERE cancelled_at IS NULL;

CREATE INDEX idx_substitute_assignments_user_date
  ON substitute_assignments(replacement_user_id, work_date, cancelled_at);

CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_username TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('owner', 'kasir')),
  action TEXT NOT NULL,
  target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  target_username TEXT,
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  session_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_audit_logs_created
  ON audit_logs(created_at DESC, id DESC);

CREATE INDEX idx_audit_logs_target
  ON audit_logs(target_user_id, id DESC);
