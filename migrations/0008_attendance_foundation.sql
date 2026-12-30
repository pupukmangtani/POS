ALTER TABLE auth_sessions ADD COLUMN last_activity_at TEXT;

UPDATE auth_sessions
SET last_activity_at = started_at
WHERE last_activity_at IS NULL;

CREATE TABLE branch_work_settings (
  branch_id INTEGER PRIMARY KEY REFERENCES branches(id) ON DELETE CASCADE,
  work_start_time TEXT NOT NULL DEFAULT '08:00',
  work_end_time TEXT NOT NULL DEFAULT '17:00',
  late_tolerance_minutes INTEGER NOT NULL DEFAULT 30
    CHECK (late_tolerance_minutes >= 0 AND late_tolerance_minutes <= 180),
  work_days_mask INTEGER NOT NULL DEFAULT 63
    CHECK (work_days_mask >= 1 AND work_days_mask <= 127),
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO branch_work_settings (branch_id, updated_at)
SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM branches;

CREATE TABLE attendance_days (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL,
  check_in_at TEXT,
  check_out_at TEXT,
  first_branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  last_branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'hadir' CHECK (
    status IN (
      'hadir',
      'terlambat',
      'izin',
      'sakit',
      'libur',
      'setengah_hari',
      'tidak_hadir'
    )
  ),
  status_source TEXT NOT NULL DEFAULT 'system' CHECK (
    status_source IN ('system', 'owner')
  ),
  note TEXT NOT NULL DEFAULT '',
  total_minutes INTEGER NOT NULL DEFAULT 0,
  checkout_source TEXT CHECK (
    checkout_source IS NULL OR checkout_source IN (
      'logout',
      'force_logout',
      'last_activity',
      'owner_correction',
      'midnight'
    )
  ),
  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (user_id, work_date)
);

CREATE INDEX idx_attendance_days_date_status
  ON attendance_days(work_date, status);

CREATE INDEX idx_attendance_days_user_date
  ON attendance_days(user_id, work_date DESC);

CREATE TABLE attendance_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  auth_session_id TEXT REFERENCES auth_sessions(id) ON DELETE SET NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  work_date TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('cashier', 'owner_substitute')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  end_reason TEXT,
  counted_for_attendance INTEGER NOT NULL DEFAULT 1 CHECK (
    counted_for_attendance IN (0, 1)
  ),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (auth_session_id, work_date)
);

CREATE INDEX idx_attendance_sessions_user_date
  ON attendance_sessions(user_id, work_date);

CREATE INDEX idx_attendance_sessions_branch_date
  ON attendance_sessions(branch_id, work_date);

CREATE TABLE attendance_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attendance_day_id INTEGER NOT NULL REFERENCES attendance_days(id) ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  edited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  edited_at TEXT NOT NULL
);

CREATE INDEX idx_attendance_edits_day
  ON attendance_edits(attendance_day_id, edited_at DESC);

INSERT OR IGNORE INTO attendance_days
  (user_id, work_date, status, status_source, note, checkout_source,
   needs_review, created_at, updated_at, updated_by)
SELECT
  user_id,
  absence_date,
  'tidak_hadir',
  'owner',
  reason,
  NULL,
  0,
  marked_at,
  marked_at,
  marked_by
FROM cashier_absences
WHERE cancelled_at IS NULL;
