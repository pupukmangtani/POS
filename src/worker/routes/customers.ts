import { Hono } from "hono";
import { nowWibIso, todayWibDate } from "../lib/time";
import { requireAuth, type AppEnv } from "../middleware/auth";

export const customerRoutes = new Hono<AppEnv>();

customerRoutes.use("*", requireAuth);

customerRoutes.get("/customers", async (c) => {
  const today = todayWibDate();
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.name, c.phone, c.address, c.notes, c.credit_limit, c.total_debt, c.created_at,
            (SELECT COUNT(*) FROM transactions t
             WHERE t.customer_id = c.id AND t.status = 'kasbon' AND t.due_date IS NOT NULL AND t.due_date < ?) AS overdue_count,
            (SELECT MIN(t.due_date) FROM transactions t
             WHERE t.customer_id = c.id AND t.status = 'kasbon' AND t.due_date IS NOT NULL) AS nearest_due_date
     FROM customers c
     ORDER BY c.total_debt DESC, c.name ASC`
  )
    .bind(today)
    .all();

  return c.json({ customers: results });
});

customerRoutes.get("/customers/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const customer = await c.env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(id).first();
  if (!customer) return c.json({ error: "Pelanggan tidak ditemukan." }, 404);

  const { results: kasbonTransactions } = await c.env.DB.prepare(
    `SELECT id, invoice_no, total, paid_amount, (total - paid_amount) AS remaining_debt,
            payment_method, status, due_date, notes, created_at
     FROM transactions
     WHERE customer_id = ? AND status IN ('kasbon', 'lunas')
     ORDER BY id DESC
     LIMIT 30`
  )
    .bind(id)
    .all();

  const { results: payments } = await c.env.DB.prepare(
    `SELECT dp.id, dp.transaction_id, dp.amount, dp.payment_method, dp.notes, dp.created_at,
            u.name AS user_name
     FROM debt_payments dp
     JOIN users u ON u.id = dp.user_id
     WHERE dp.customer_id = ?
     ORDER BY dp.id DESC
     LIMIT 30`
  )
    .bind(id)
    .all();

  return c.json({
    customer,
    transactions: kasbonTransactions,
    payments,
  });
});

customerRoutes.post("/customers", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{
    name?: string;
    phone?: string;
    address?: string;
    notes?: string;
    credit_limit?: number;
  }>();

  const name = body.name?.trim();
  const phone = body.phone?.trim();
  if (!name || !phone) {
    return c.json({ error: "Nama dan nomor WhatsApp pelanggan wajib diisi." }, 400);
  }

  const creditLimit = user.role === "owner" ? Number(body.credit_limit ?? 0) : 0;
  const res = await c.env.DB.prepare(
    `INSERT INTO customers (name, phone, address, notes, credit_limit, total_debt, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`
  )
    .bind(name, phone, body.address?.trim() ?? "", body.notes?.trim() ?? "", creditLimit, nowWibIso())
    .run();

  return c.json({ id: res.meta.last_row_id, name, phone, total_debt: 0 }, 201);
});

customerRoutes.put("/customers/:id", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const existing = await c.env.DB.prepare("SELECT * FROM customers WHERE id = ?")
    .bind(id)
    .first<{ id: number; credit_limit: number }>();
  if (!existing) return c.json({ error: "Pelanggan tidak ditemukan." }, 404);

  const body = await c.req.json<{
    name?: string;
    phone?: string;
    address?: string;
    notes?: string;
    credit_limit?: number;
  }>();

  const name = body.name?.trim();
  const phone = body.phone?.trim();
  if (!name || !phone) {
    return c.json({ error: "Nama dan nomor WhatsApp wajib diisi." }, 400);
  }

  const creditLimit =
    user.role === "owner" && body.credit_limit !== undefined
      ? Number(body.credit_limit)
      : existing.credit_limit;

  await c.env.DB.prepare(
    "UPDATE customers SET name = ?, phone = ?, address = ?, notes = ?, credit_limit = ? WHERE id = ?"
  )
    .bind(name, phone, body.address?.trim() ?? "", body.notes?.trim() ?? "", creditLimit, id)
    .run();

  return c.json({ success: true });
});

customerRoutes.post("/customers/:id/pay-debt", async (c) => {
  const user = c.get("user");
  const customerId = Number(c.req.param("id"));
  const body = await c.req.json<{
    amount?: number;
    payment_method?: "tunai" | "transfer" | "qris";
    transaction_id?: number;
    notes?: string;
  }>();

  const amount = Number(body.amount ?? 0);
  const method =
    body.payment_method === "transfer" || body.payment_method === "qris" ? body.payment_method : "tunai";

  if (!Number.isFinite(amount) || amount <= 0) {
    return c.json({ error: "Nominal pembayaran harus lebih dari 0." }, 400);
  }

  const customer = await c.env.DB.prepare("SELECT * FROM customers WHERE id = ?")
    .bind(customerId)
    .first<{ id: number; name: string; phone: string; total_debt: number }>();
  if (!customer) return c.json({ error: "Pelanggan tidak ditemukan." }, 404);
  if (customer.total_debt <= 0) {
    return c.json({ error: "Pelanggan ini tidak memiliki tunggakan kasbon." }, 400);
  }
  if (amount > customer.total_debt) {
    return c.json({ error: "Nominal bayar melebihi total kasbon pelanggan." }, 400);
  }

  const now = nowWibIso();
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO debt_payments (customer_id, transaction_id, user_id, amount, payment_method, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      customerId,
      body.transaction_id ?? null,
      user.sub,
      amount,
      method,
      body.notes?.trim() || "Pembayaran kasbon",
      now
    ),
    c.env.DB.prepare("UPDATE customers SET total_debt = MAX(0, total_debt - ?) WHERE id = ?").bind(
      amount,
      customerId
    ),
  ];

  // Allocate payment across open kasbon transactions (targeted first, then oldest)
  const { results: openTxs } = await c.env.DB.prepare(
    `SELECT id, total, paid_amount
     FROM transactions
     WHERE customer_id = ? AND status = 'kasbon'
     ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, id ASC`
  )
    .bind(customerId, body.transaction_id ?? -1)
    .all<{ id: number; total: number; paid_amount: number }>();

  let remainingPayment = amount;
  for (const tx of openTxs) {
    if (remainingPayment <= 0) break;
    const owed = Math.max(0, tx.total - tx.paid_amount);
    if (owed <= 0) continue;
    const apply = Math.min(remainingPayment, owed);
    const nextPaid = tx.paid_amount + apply;
    const nextStatus = nextPaid >= tx.total ? "lunas" : "kasbon";
    stmts.push(
      c.env.DB.prepare("UPDATE transactions SET paid_amount = ?, status = ? WHERE id = ?").bind(
        nextPaid,
        nextStatus,
        tx.id
      )
    );
    remainingPayment -= apply;
  }

  await c.env.DB.batch(stmts);

  const remainingDebt = Math.max(0, customer.total_debt - amount);
  return c.json({
    success: true,
    payment: {
      customer_id: customer.id,
      customer_name: customer.name,
      customer_phone: customer.phone,
      amount,
      payment_method: method,
      remaining_debt: remainingDebt,
      created_at: now,
      notes: body.notes?.trim() || "Pembayaran kasbon",
    },
  });
});
