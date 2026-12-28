import { Hono } from "hono";
import { addDaysWib, nowWibIso, todayWibDate } from "../lib/time";
import { requireAuth, requireBranch, requireOwner, type AppEnv } from "../middleware/auth";

export const reportRoutes = new Hono<AppEnv>();

reportRoutes.use("*", requireAuth, requireBranch);

function getStartDate(range: string | undefined): string {
  if (range === "7d") return addDaysWib(-6);
  if (range === "30d") return addDaysWib(-29);
  return todayWibDate();
}

reportRoutes.get("/reports/dashboard", requireOwner, async (c) => {
  const range = c.req.query("range") || "7d";
  const startDate = getStartDate(range);
  const today = todayWibDate();
  const branchId = c.get("branchId");

  const summary = await c.env.DB.prepare(
    `SELECT
       COALESCE(SUM(total), 0) AS omzet,
       COUNT(*) AS jumlah_transaksi,
       COALESCE(SUM(CASE WHEN payment_method = 'tunai' THEN total ELSE 0 END), 0) AS cash_sales,
       COALESCE(SUM(CASE WHEN payment_method IN ('qris', 'transfer') THEN total ELSE 0 END), 0) AS digital_sales,
       COALESCE(SUM(CASE WHEN payment_method = 'dp_kasbon' THEN paid_amount ELSE 0 END), 0) AS dp_cash
     FROM transactions
     WHERE branch_id = ? AND status != 'void' AND substr(created_at, 1, 10) >= ?`
  )
    .bind(branchId, startDate)
    .first<{
      omzet: number;
      jumlah_transaksi: number;
      cash_sales: number;
      digital_sales: number;
      dp_cash: number;
    }>();

  const cogsRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(ti.unit_cost * ti.qty), 0) AS total_hpp
     FROM transaction_items ti
     JOIN transactions t ON t.id = ti.transaction_id
     WHERE t.branch_id = ? AND t.status != 'void' AND substr(t.created_at, 1, 10) >= ?`
  )
    .bind(branchId, startDate)
    .first<{ total_hpp: number }>();

  const debtRow = await c.env.DB.prepare(
    "SELECT COALESCE(SUM(total_debt), 0) AS total_piutang FROM customers WHERE branch_id = ?"
  ).bind(branchId).first<{ total_piutang: number }>();

  const debtCollectedRow = await c.env.DB.prepare(
    "SELECT COALESCE(SUM(amount), 0) AS pelunasan_kasbon FROM debt_payments WHERE branch_id = ? AND substr(created_at, 1, 10) >= ?"
  )
    .bind(branchId, startDate)
    .first<{ pelunasan_kasbon: number }>();

  const expenseRow = await c.env.DB.prepare(
    "SELECT COALESCE(SUM(amount), 0) AS total_pengeluaran FROM expenses WHERE branch_id = ? AND substr(created_at, 1, 10) >= ?"
  )
    .bind(branchId, startDate)
    .first<{ total_pengeluaran: number }>();

  const { results: trend } = await c.env.DB.prepare(
    `SELECT substr(created_at, 1, 10) AS date,
            COALESCE(SUM(total), 0) AS omzet,
            COUNT(*) AS count
     FROM transactions
     WHERE branch_id = ? AND status != 'void' AND substr(created_at, 1, 10) >= ?
     GROUP BY substr(created_at, 1, 10)
     ORDER BY date ASC`
  )
    .bind(branchId, startDate)
    .all<{ date: string; omzet: number; count: number }>();

  const { results: topProducts } = await c.env.DB.prepare(
    `SELECT ti.product_id, ti.product_name,
            SUM(ti.base_qty_deducted) AS total_base_qty,
            p.base_unit,
            SUM(ti.subtotal) AS total_revenue
     FROM transaction_items ti
     JOIN transactions t ON t.id = ti.transaction_id
     JOIN products p ON p.id = ti.product_id
     WHERE t.branch_id = ? AND t.status != 'void' AND substr(t.created_at, 1, 10) >= ?
     GROUP BY ti.product_id, ti.product_name, p.base_unit
     ORDER BY total_revenue DESC
     LIMIT 5`
  )
    .bind(branchId, startDate)
    .all();

  const { results: lowStock } = await c.env.DB.prepare(
    `SELECT p.id, p.name, p.sku, p.base_unit,
            COALESCE(bi.stock_base, 0) AS stock_base, p.min_stock_base, c.name AS category_name
     FROM products p
     JOIN categories c ON c.id = p.category_id
     LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.branch_id = ?
     WHERE p.is_active = 1 AND COALESCE(bi.stock_base, 0) <= p.min_stock_base
     ORDER BY (COALESCE(bi.stock_base, 0) - p.min_stock_base) ASC`
  ).bind(branchId).all();

  const { results: overdueKasbon } = await c.env.DB.prepare(
    `SELECT t.id, t.invoice_no, t.total, t.paid_amount, (t.total - t.paid_amount) AS remaining,
            t.due_date, c.name AS customer_name, c.phone AS customer_phone
     FROM transactions t
     JOIN customers c ON c.id = t.customer_id
     WHERE t.branch_id = ? AND c.branch_id = t.branch_id
       AND t.status = 'kasbon' AND t.due_date IS NOT NULL AND t.due_date <= ?
     ORDER BY t.due_date ASC
     LIMIT 10`
  )
    .bind(branchId, today)
    .all();

  const omzet = summary?.omzet ?? 0;
  const hpp = cogsRow?.total_hpp ?? 0;
  const labaKotor = omzet - hpp;
  const tunaiMasuk = (summary?.cash_sales ?? 0) + (summary?.dp_cash ?? 0);
  const transferMasuk = summary?.digital_sales ?? 0;
  const pelunasanKasbon = debtCollectedRow?.pelunasan_kasbon ?? 0;
  const pengeluaran = expenseRow?.total_pengeluaran ?? 0;

  return c.json({
    range,
    start_date: startDate,
    summary: {
      omzet,
      laba_kotor: labaKotor,
      jumlah_transaksi: summary?.jumlah_transaksi ?? 0,
      total_piutang: debtRow?.total_piutang ?? 0,
    },
    cashflow: {
      tunai: tunaiMasuk,
      qris_transfer: transferMasuk,
      pelunasan_kasbon: pelunasanKasbon,
      pengeluaran,
      arus_kas_bersih: tunaiMasuk + transferMasuk + pelunasanKasbon - pengeluaran,
    },
    trend,
    top_products: topProducts,
    low_stock: lowStock,
    overdue_kasbon: overdueKasbon,
  });
});

reportRoutes.get("/reports/export", requireOwner, async (c) => {
  const range = c.req.query("range") || "30d";
  const startDate = getStartDate(range);
  const branchId = c.get("branchId");

  const { results } = await c.env.DB.prepare(
    `SELECT t.invoice_no, t.created_at, u.name AS kasir, COALESCE(c.name, 'Umum') AS pelanggan,
            t.payment_method, t.status, t.subtotal, t.discount, t.total, t.paid_amount
     FROM transactions t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN customers c ON c.id = t.customer_id
     WHERE t.branch_id = ? AND substr(t.created_at, 1, 10) >= ?
     ORDER BY t.id DESC`
  )
    .bind(branchId, startDate)
    .all<Record<string, string | number>>();

  const headers = [
    "No Invoice",
    "Tanggal",
    "Kasir",
    "Pelanggan",
    "Metode",
    "Status",
    "Subtotal",
    "Diskon",
    "Total",
    "Dibayar",
  ];
  const escapeCsv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    headers.join(","),
    ...results.map((r) =>
      [
        r.invoice_no,
        r.created_at,
        r.kasir,
        r.pelanggan,
        r.payment_method,
        r.status,
        r.subtotal,
        r.discount,
        r.total,
        r.paid_amount,
      ]
        .map(escapeCsv)
        .join(",")
    ),
  ];

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="laporan-mangtani-${range}.csv"`,
    },
  });
});

reportRoutes.get("/reports/export-data", requireOwner, async (c) => {
  const range = c.req.query("range") || "30d";
  const startDate = getStartDate(range);
  const branchId = c.get("branchId");

  const { results: transactions } = await c.env.DB.prepare(
    `SELECT t.id, t.invoice_no, t.created_at, u.name AS kasir, COALESCE(c.name, 'Umum') AS pelanggan,
            t.payment_method, t.status, t.subtotal, t.discount, t.total, t.paid_amount,
            (t.total - t.paid_amount) AS sisa
     FROM transactions t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN customers c ON c.id = t.customer_id
     WHERE t.branch_id = ? AND substr(t.created_at, 1, 10) >= ?
     ORDER BY t.id DESC`
  )
    .bind(branchId, startDate)
    .all<Record<string, string | number>>();

  const { results: detail } = await c.env.DB.prepare(
    `SELECT t.id AS transaction_id, t.invoice_no, t.created_at, u.name AS kasir,
            COALESCE(c.name, 'Umum') AS pelanggan, t.payment_method, t.status,
            t.subtotal AS transaction_subtotal, t.discount AS transaction_discount,
            ti.product_name, p.sku, ti.unit_name, ti.qty, ti.conversion_qty,
            ti.base_qty_deducted, ti.unit_price, ti.subtotal AS item_subtotal, ti.unit_cost
     FROM transaction_items ti
     JOIN transactions t ON t.id = ti.transaction_id
     JOIN users u ON u.id = t.user_id
     LEFT JOIN customers c ON c.id = t.customer_id
     JOIN products p ON p.id = ti.product_id
     WHERE t.branch_id = ? AND substr(t.created_at, 1, 10) >= ?
     ORDER BY t.id DESC, ti.id ASC`
  )
    .bind(branchId, startDate)
    .all<Record<string, string | number>>();

  const { results: expenses } = await c.env.DB.prepare(
    `SELECT e.created_at, u.name AS kasir, e.title, e.category, e.amount, e.notes
     FROM expenses e
     JOIN users u ON u.id = e.user_id
     WHERE e.branch_id = ? AND substr(e.created_at, 1, 10) >= ?
     ORDER BY e.id DESC`
  )
    .bind(branchId, startDate)
    .all<Record<string, string | number>>();

  return c.json({ range, start_date: startDate, generated_at: nowWibIso(), transactions, detail, expenses });
});

reportRoutes.get("/expenses", requireOwner, async (c) => {
  const branchId = c.get("branchId");
  const { results } = await c.env.DB.prepare(
    `SELECT e.*, u.name AS user_name
     FROM expenses e
     JOIN users u ON u.id = e.user_id
     WHERE e.branch_id = ?
     ORDER BY e.id DESC
     LIMIT 100`
  ).bind(branchId).all();
  return c.json({ expenses: results });
});

reportRoutes.post("/expenses", requireOwner, async (c) => {
  const user = c.get("user");
  const branchId = c.get("branchId");
  const body = await c.req.json<{
    title?: string;
    category?: string;
    amount?: number;
    notes?: string;
  }>();

  const title = body.title?.trim();
  const category = body.category?.trim() || "Operasional";
  const amount = Number(body.amount ?? 0);

  if (!title || !Number.isFinite(amount) || amount <= 0) {
    return c.json({ error: "Judul dan nominal pengeluaran wajib diisi." }, 400);
  }

  const res = await c.env.DB.prepare(
    "INSERT INTO expenses (branch_id, user_id, title, category, amount, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(branchId, user.sub, title, category, amount, body.notes?.trim() ?? "", nowWibIso())
    .run();

  return c.json({ id: res.meta.last_row_id }, 201);
});

reportRoutes.delete("/expenses/:id", requireOwner, async (c) => {
  const id = Number(c.req.param("id"));
  const branchId = c.get("branchId");
  await c.env.DB.prepare("DELETE FROM expenses WHERE id = ? AND branch_id = ?")
    .bind(id, branchId)
    .run();
  return c.json({ success: true });
});

reportRoutes.get("/settings", async (c) => {
  const branchId = c.get("branchId");
  const { results } = await c.env.DB.prepare("SELECT key, value FROM store_settings").all<{
    key: string;
    value: string;
  }>();
  const settings: Record<string, string> = {};
  for (const r of results) settings[r.key] = r.value;
  const branch = await c.env.DB.prepare("SELECT address, phone FROM branches WHERE id = ?")
    .bind(branchId)
    .first<{ address: string; phone: string }>();
  if (branch) {
    settings.store_address = branch.address;
    settings.store_phone = branch.phone;
  }
  return c.json({ settings });
});

reportRoutes.put("/settings", requireOwner, async (c) => {
  const branchId = c.get("branchId");
  const body = await c.req.json<{ settings?: Record<string, string> }>();
  const settings = body.settings ?? {};
  const { store_address, store_phone, ...globalSettings } = settings;
  const entries = Object.entries(globalSettings);

  const branch = await c.env.DB.prepare("SELECT address, phone FROM branches WHERE id = ?")
    .bind(branchId)
    .first<{ address: string; phone: string }>();
  if (!branch) return c.json({ error: "Cabang tidak ditemukan." }, 404);

  const statements: D1PreparedStatement[] = [];
  if (store_address !== undefined || store_phone !== undefined) {
    statements.push(
      c.env.DB.prepare("UPDATE branches SET address = ?, phone = ? WHERE id = ?").bind(
        String(store_address ?? branch.address),
        String(store_phone ?? branch.phone),
        branchId
      )
    );
  }
  statements.push(
    ...entries.map(([key, value]) =>
      c.env.DB.prepare("INSERT OR REPLACE INTO store_settings (key, value) VALUES (?, ?)").bind(
        key,
        String(value ?? "")
      )
    )
  );
  if (statements.length > 0) await c.env.DB.batch(statements);
  return c.json({ success: true });
});
