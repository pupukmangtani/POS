ALTER TABLE branch_inventory
  ADD COLUMN avg_cost_per_base REAL NOT NULL DEFAULT 0
  CHECK (avg_cost_per_base >= 0);

ALTER TABLE branch_inventory
  ADD COLUMN cost_source TEXT NOT NULL DEFAULT 'legacy_global_baseline';

ALTER TABLE branch_inventory
  ADD COLUMN cost_updated_at TEXT;

UPDATE branch_inventory
SET avg_cost_per_base = COALESCE(
      (
        SELECT CASE
          WHEN p.cost_price_per_base IS NULL OR p.cost_price_per_base < 0 THEN 0
          ELSE p.cost_price_per_base
        END
        FROM products p
        WHERE p.id = branch_inventory.product_id
      ),
      0
    ),
    cost_source = 'legacy_global_baseline',
    cost_updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

INSERT OR IGNORE INTO branch_inventory (
  branch_id,
  product_id,
  stock_base,
  avg_cost_per_base,
  cost_source,
  cost_updated_at
)
SELECT
  b.id,
  p.id,
  0,
  CASE
    WHEN p.cost_price_per_base IS NULL OR p.cost_price_per_base < 0 THEN 0
    ELSE p.cost_price_per_base
  END,
  'legacy_global_baseline',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM branches b
CROSS JOIN products p
LEFT JOIN branch_inventory bi
  ON bi.branch_id = b.id AND bi.product_id = p.id
WHERE bi.branch_id IS NULL;
