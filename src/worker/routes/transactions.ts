import { Hono } from "hono";
import { addDaysWib, invoiceDatePartWib, nowWibIso, todayWibDate } from "../lib/time";
import { requireAuth, requireBranch, requireOwner, type AppEnv } from "../middleware/auth";

export const transactionRoutes = new Hono<AppEnv>();

transactionRoutes.use("*", requireAuth, requireBranch);

transactionRoutes.get("/transactions", async (c) => {
  const user = c.get("user");
  const isOwner = user.role === "owner";
  const status = c.req.query("status");
  const q = c.req.query("q")?.trim();
  const today = todayWibDate();
  const branchId = c.get("branchId");

  const conditions: string[] = ["t.branch_id = ?"];
  const params: unknown[] = [branchId];

  if (!isOwner) {
    // Kasir only sees today's transactions
    conditions.push("substr(t.created_at, 1, 10) = ?");
    params.push(today);
  }
  if (status && ["lunas", "kasbon", "void"].includes(status)) {
    conditions.push("t.status = ?");
    params.push(status);
  }
  if (q) {
    conditions.push("(t.invoice_no LIKE ? OR c.name LIKE ?)");
    params.push(`%${q}%`, `%${q}%`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.invoice_no, t.user_id, u.name AS cashier_name, t.customer_id,
            c.name AS customer_name, c.phone AS customer_phone,
            t.subtotal, t.discount, t.total, t.paid_amount, t.payment_method,
            t.status, t.due_date, t.notes, t.created_at
     FROM transactions t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN customers c ON c.id = t.customer_id
     ${whereClause}
     ORDER BY t.id DESC
     LIMIT 100`
  )
    .bind(...params)
    .all();

  return c.json({ transactions: results });
});

transactionRoutes.get("/transactions/:id", async (c) => {
  const user = c.get("user");
  const branchId = c.get("branchId");
  const isOwner = user.role === "owner";
  const id = Number(c.req.param("id"));

  const tx = await c.env.DB.prepare(
    `SELECT t.*, u.name AS cashier_name, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address
     FROM transactions t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN customers c ON c.id = t.customer_id
     WHERE t.id = ? AND t.branch_id = ?`
  )
    .bind(id, branchId)
    .first<Record<string, unknown>>();

  if (!tx) return c.json({ error: "Transaksi tidak ditemukan." }, 404);

  const { results: items } = await c.env.DB.prepare(
    `SELECT id, product_id, product_name, unit_name, qty, conversion_qty, base_qty_deducted, unit_price, unit_cost, subtotal
     FROM transaction_items
     WHERE transaction_id = ?
     ORDER BY id ASC`
  )
    .bind(id)
    .all<Record<string, unknown>>();

  const safeItems = isOwner
    ? items
    : items.map(({ unit_cost: _omit, ...rest }) => rest);

  return c.json({ transaction: tx, items: safeItems });
});

interface CheckoutItemInput {
  product_id: number;
  unit_id: number;
  qty: number;
  custom_discount?: number;
}

transactionRoutes.post("/transactions", async (c) => {
  const user = c.get("user");
  if (user.role === "owner" && user.mode !== "substitute") {
    return c.json(
      { error: "Owner tidak dapat membuat transaksi operasional dalam mode normal. Gunakan Mode Pengganti." },
      403
    );
  }
  const branchId = c.get("branchId");
  const body = await c.req.json<{
    customer_id?: number | null;
    items?: CheckoutItemInput[];
    discount?: number;
    payment_method?: "tunai" | "qris" | "transfer" | "kasbon" | "dp_kasbon";
    paid_amount?: number;
    due_date?: string;
    notes?: string;
  }>();

  const items = body.items ?? [];
  if (items.length === 0) {
    return c.json({ error: "Keranjang belanja masih kosong." }, 400);
  }

  const paymentMethod = body.payment_method ?? "tunai";
  const isKasbon = paymentMethod === "kasbon" || paymentMethod === "dp_kasbon";
  const customerId = body.customer_id ? Number(body.customer_id) : null;

  if (isKasbon && !customerId) {
    return c.json({ error: "Transaksi kasbon wajib memilih pelanggan/petani langganan." }, 400);
  }

  // Validate products & units from DB
  const resolvedItems: Array<{
    product_id: number;
    product_name: string;
    unit_name: string;
    qty: number;
    conversion_qty: number;
    base_qty_deducted: number;
    unit_price: number;
    unit_cost: number;
    subtotal: number;
  }> = [];

  // Track total base deduction per product to validate stock cleanly
  const productDeductionMap = new Map<number, number>();
  const productInfoMap = new Map<number, { name: string; stock_base: number; base_unit: string }>();

  let subtotal = 0;
  for (const item of items) {
    const qty = Number(item.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      return c.json({ error: "Jumlah barang tidak valid." }, 400);
    }

    const row = await c.env.DB.prepare(
      `SELECT p.id AS product_id, p.name AS product_name, p.base_unit,
              COALESCE(bi.stock_base, 0) AS stock_base, p.cost_price_per_base,
              pu.unit_name, pu.conversion_qty, pu.sell_price
       FROM products p
       JOIN product_units pu ON pu.product_id = p.id
       LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.branch_id = ?
       WHERE p.id = ? AND pu.id = ? AND p.is_active = 1`
    )
      .bind(branchId, item.product_id, item.unit_id)
      .first<{
        product_id: number;
        product_name: string;
        base_unit: string;
        stock_base: number;
        cost_price_per_base: number;
        unit_name: string;
        conversion_qty: number;
        sell_price: number;
      }>();

    if (!row) {
      return c.json({ error: "Produk atau satuan tidak ditemukan." }, 404);
    }

    const baseQtyDeducted = qty * row.conversion_qty;
    const itemDiscount = Math.max(0, Number(item.custom_discount ?? 0));
    const itemSubtotal = Math.max(0, qty * row.sell_price - itemDiscount);
    const unitCost = row.cost_price_per_base * row.conversion_qty;

    productInfoMap.set(row.product_id, {
      name: row.product_name,
      stock_base: row.stock_base,
      base_unit: row.base_unit,
    });
    productDeductionMap.set(
      row.product_id,
      (productDeductionMap.get(row.product_id) ?? 0) + baseQtyDeducted
    );

    subtotal += itemSubtotal;
    resolvedItems.push({
      product_id: row.product_id,
      product_name: row.product_name,
      unit_name: row.unit_name,
      qty,
      conversion_qty: row.conversion_qty,
      base_qty_deducted: baseQtyDeducted,
      unit_price: row.sell_price,
      unit_cost: unitCost,
      subtotal: itemSubtotal,
    });
  }

  for (const [pid, totalDeduct] of productDeductionMap.entries()) {
    const info = productInfoMap.get(pid)!;
    if (info.stock_base < totalDeduct) {
      return c.json(
        {
          error: `Stok ${info.name} tidak mencukupi (tersedia ${info.stock_base} ${info.base_unit}, butuh ${totalDeduct} ${info.base_unit}).`,
        },
        400
      );
    }
  }

  const discount = Math.max(0, Number(body.discount ?? 0));
  const total = Math.max(0, subtotal - discount);

  let paidAmount = total;
  let status: "lunas" | "kasbon" = "lunas";
  let dueDate: string | null = null;

  if (paymentMethod === "kasbon") {
    paidAmount = 0;
    status = "kasbon";
  } else if (paymentMethod === "dp_kasbon") {
    paidAmount = Math.max(0, Math.min(total, Number(body.paid_amount ?? 0)));
    status = paidAmount >= total ? "lunas" : "kasbon";
  } else {
    paidAmount = Math.max(total, Number(body.paid_amount ?? total));
    status = "lunas";
  }

  const debtIncrease = status === "kasbon" ? Math.max(0, total - paidAmount) : 0;

  if (debtIncrease > 0 && customerId) {
    const customer = await c.env.DB.prepare(
      "SELECT id, name, credit_limit, total_debt FROM customers WHERE id = ? AND branch_id = ?"
    )
      .bind(customerId, branchId)
      .first<{ id: number; name: string; credit_limit: number; total_debt: number }>();

    if (!customer) return c.json({ error: "Pelanggan tidak ditemukan." }, 404);
    if (customer.credit_limit > 0 && customer.total_debt + debtIncrease > customer.credit_limit) {
      return c.json(
        {
          error: `Limit kasbon ${customer.name} terlampaui (Limit Rp${customer.credit_limit.toLocaleString("id-ID")}).`,
        },
        400
      );
    }

    dueDate = body.due_date || addDaysWib(14);
  }

  const now = nowWibIso();
  const datePart = invoiceDatePartWib();
  const countRow = await c.env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM transactions WHERE invoice_no LIKE ?"
  )
    .bind(`MT-${datePart}-%`)
    .first<{ cnt: number }>();
  const seq = String((countRow?.cnt ?? 0) + 1).padStart(4, "0");
  const invoiceNo = `MT-${datePart}-${seq}`;

  const txRes = await c.env.DB.prepare(
    `INSERT INTO transactions
    (branch_id, invoice_no, user_id, customer_id, subtotal, discount, total, paid_amount, payment_method, status, due_date, notes, created_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
    branchId,
      invoiceNo,
      user.sub,
      customerId,
      subtotal,
      discount,
      total,
      Math.min(total, paidAmount),
      paymentMethod,
      status,
      dueDate,
      body.notes?.trim() ?? "",
      now
    )
    .run();

  const transactionId = Number(txRes.meta.last_row_id);
  const stmts: D1PreparedStatement[] = [];

  for (const item of resolvedItems) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO transaction_items
          (transaction_id, product_id, product_name, unit_name, qty, conversion_qty, base_qty_deducted, unit_price, unit_cost, subtotal)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        transactionId,
        item.product_id,
        item.product_name,
        item.unit_name,
        item.qty,
        item.conversion_qty,
        item.base_qty_deducted,
        item.unit_price,
        item.unit_cost,
        item.subtotal
      )
    );

    stmts.push(
      c.env.DB.prepare(
        "UPDATE branch_inventory SET stock_base = stock_base - ? WHERE branch_id = ? AND product_id = ?"
      ).bind(item.base_qty_deducted, branchId, item.product_id)
    );

    stmts.push(
      c.env.DB.prepare(
        "INSERT INTO stock_movements (branch_id, product_id, user_id, type, base_qty_change, notes, created_at) VALUES (?, ?, ?, 'sale', ?, ?, ?)"
      ).bind(branchId, item.product_id, user.sub, -item.base_qty_deducted, `Penjualan ${invoiceNo}`, now)
    );
  }

  if (debtIncrease > 0 && customerId) {
    stmts.push(
      c.env.DB.prepare("UPDATE customers SET total_debt = total_debt + ? WHERE id = ? AND branch_id = ?").bind(
        debtIncrease,
        customerId,
        branchId
      )
    );
  }

  await c.env.DB.batch(stmts);

  return c.json(
    {
      transaction_id: transactionId,
      invoice_no: invoiceNo,
      total,
      paid_amount: paidAmount,
      change_amount: Math.max(0, paidAmount - total),
      status,
    },
    201
  );
});

transactionRoutes.post("/transactions/:id/void", requireOwner, async (c) => {
  const user = c.get("user");
  const branchId = c.get("branchId");
  const id = Number(c.req.param("id"));

  const tx = await c.env.DB.prepare("SELECT * FROM transactions WHERE id = ? AND branch_id = ?")
    .bind(id, branchId)
    .first<{
      id: number;
      invoice_no: string;
      customer_id: number | null;
      total: number;
      paid_amount: number;
      status: string;
    }>();

  if (!tx) return c.json({ error: "Transaksi tidak ditemukan." }, 404);
  if (tx.status === "void") return c.json({ error: "Transaksi sudah dibatalkan (void)." }, 400);

  const { results: items } = await c.env.DB.prepare(
    "SELECT product_id, base_qty_deducted FROM transaction_items WHERE transaction_id = ?"
  )
    .bind(id)
    .all<{ product_id: number; base_qty_deducted: number }>();

  const now = nowWibIso();
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare("UPDATE transactions SET status = 'void' WHERE id = ?").bind(id),
  ];

  for (const item of items) {
    stmts.push(
      c.env.DB.prepare(
        "UPDATE branch_inventory SET stock_base = stock_base + ? WHERE branch_id = ? AND product_id = ?"
      ).bind(item.base_qty_deducted, branchId, item.product_id)
    );
    stmts.push(
      c.env.DB.prepare(
        "INSERT INTO stock_movements (branch_id, product_id, user_id, type, base_qty_change, notes, created_at) VALUES (?, ?, ?, 'void', ?, ?, ?)"
      ).bind(branchId, item.product_id, user.sub, item.base_qty_deducted, `Void transaksi ${tx.invoice_no}`, now)
    );
  }

  if (tx.status === "kasbon" && tx.customer_id) {
    const unpaid = Math.max(0, tx.total - tx.paid_amount);
    if (unpaid > 0) {
      stmts.push(
        c.env.DB.prepare("UPDATE customers SET total_debt = MAX(0, total_debt - ?) WHERE id = ? AND branch_id = ?").bind(
          unpaid,
          tx.customer_id,
          branchId
        )
      );
    }
  }

  await c.env.DB.batch(stmts);
  return c.json({ success: true });
});
