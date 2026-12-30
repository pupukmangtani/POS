CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  recipient_role TEXT NOT NULL CHECK (recipient_role IN ('owner', 'kasir')),
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  reference_type TEXT,
  reference_id TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_notifications_recipient
  ON notifications(recipient_role, recipient_user_id, read_at, id DESC);

CREATE INDEX idx_notifications_created
  ON notifications(created_at DESC, id DESC);

CREATE TABLE approval_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_type TEXT NOT NULL CHECK (
    request_type IN (
      'stock_purchase',
      'stock_adjustment',
      'price_change',
      'new_product',
      'new_category',
      'general'
    )
  ),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'rejected', 'cancelled')
  ),
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  requested_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  requested_by_name TEXT NOT NULL,
  requested_by_username TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_by_name TEXT,
  decision_reason TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_approval_requests_status
  ON approval_requests(status, id DESC);

CREATE INDEX idx_approval_requests_requester
  ON approval_requests(requested_by, id DESC);

CREATE INDEX idx_approval_requests_branch
  ON approval_requests(branch_id, id DESC);
