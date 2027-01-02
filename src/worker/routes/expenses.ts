import { Hono, type Context } from "hono";
import { requireAuth, requireBranch, requireOwner, type AppEnv } from "../middleware/auth";
import type { TokenPayload } from "../lib/auth";
import { nowWibIso, todayWibDate } from "../lib/time";

export const expenseRoutes = new Hono<AppEnv>();

expenseRoutes.use("*", requireAuth, requireBranch);

type ExpenseRow = {
  id: number;
  branch_id: number;
  user_id: number;
  created_by: number | null;
  title: string;
  category: string;
  amount: number;
  notes: string;
  expense_date: string;
  receipt_url: string | null;
  status: "active" | "corrected" | "deleted";
  edited_by: number | null;
  updated_at: string | null;
  replaces_id: number | null;
  correction_reason: string | null;
  corrected_by: number | null;
  corrected_at: string | null;
  deleted_by: number | null;
  deleted_at: string | null;
  delete_reason: string | null;
  purchase_id: number | null;
  payroll_id: number | null;
  created_at: string;
  user_name?: string;
};

const MANUAL_CATEGORIES = ["Operasional", "Transport", "Lain-lain"] as const;
type ManualCategory = (typeof MANUAL_CATEGORIES)[number];

function isOwnerNormal(user: TokenPayload): boolean {
  return user.role === "owner" && user.mode === "normal";
}

function isCashierLike(user: TokenPayload): boolean {
  return user.role === "kasir" || user.mode === "substitute";
}

function isValidDateKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

type CategoryResult =
  | { ok: true; value: ManualCategory }
  | { ok: false; reason: "invalid" | "forbidden" };

// Kategori lama UI dipetakan ke tiga kategori manual kanonik.
// Kategori yang secara bisnis berasal dari jalur lain ditolak.
function normalizeCategory(raw: unknown): CategoryResult {
  const invalid: CategoryResult = { ok: false, reason: "invalid" };
  if (typeof raw !== "string") return invalid;
  const value = raw.trim().toLowerCase();
  if (!value) return invalid;
  if (/(pembelian\s*stok|stock\s*purchase|kulakan|inventory\s*purchase)/i.test(value)) {
    return { ok: false, reason: "forbidden" };
  }
  if (/(gaji|upah|payroll|salary)/i.test(value)) {
    return { ok: false, reason: "forbidden" };
  }
  if (
    value === "operasional" ||
    value === "operational" ||
    value === "perlengkapan kios" ||
    value === "listrik & air" ||
    value === "listrik dan air"
  ) {
    return { ok: true, value: "Operasional" };
  }
  if (value === "transport" || value === "transportasi" || value === "ongkir" || value === "bensin") {
    return { ok: true, value: "Transport" };
  }
  if (value === "lain-lain" || value === "lainnya" || value === "other" || value === "misc") {
    return { ok: true, value: "Lain-lain" };
  }
  const canonical = MANUAL_CATEGORIES.find((c) => c.toLowerCase() === value);
  return canonical ? { ok: true, value: canonical } : invalid;
}

function validateReceiptUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") return "invalid";
  const value = raw.trim();
  if (value.length > 500) return "invalid";
  if (!/^https?:\/\/[^\s]+$/i.test(value)) return "invalid";
  return value;
}

function auditStatement(
  db: D1Database,
  actor: TokenPayload,
  action: string,
  branchId: number,
  details: Record<string, unknown>
) {
  return db
    .prepare(
      `INSERT INTO audit_logs
       (actor_user_id, actor_username, actor_role, action, branch_id, session_id, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      actor.sub,
      actor.username,
      actor.role,
      action,
      branchId,
      actor.session_id,
      JSON.stringify(details),
      nowWibIso()
    );
}

function revisionStatement(
  db: D1Database,
  params: {
    expenseId: number;
    action: "create" | "update" | "delete" | "correct" | "replacement";
    actor: TokenPayload;
    reason?: string | null;
    before?: unknown;
    after?: unknown;
  }
) {
  return db
    .prepare(
      `INSERT INTO expense_revisions
       (expense_id, action, actor_user_id, actor_name, actor_username, reason, before_json, after_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.expenseId,
      params.action,
      params.actor.sub,
      params.actor.name,
      params.actor.username,
      params.reason ?? null,
      params.before ? JSON.stringify(params.before) : null,
      params.after ? JSON.stringify(params.after) : null,
      nowWibIso()
    );
}

// Memuat pengeluaran dalam scope cabang. Kasir/pengganti dibatasi ke
// created_by dirinya; owner normal melihat seluruh cabang terpilih.
async function loadScopedExpense(c: Context<AppEnv>, id: number): Promise<ExpenseRow | null> {
  const branchId = c.get("branchId");
  const user = c.get("user");
  let sql = `SELECT e.*, u.name AS user_name
             FROM expenses e JOIN users u ON u.id = e.user_id
             WHERE e.id = ? AND e.branch_id = ?`;
  const binds: (number | string)[] = [id, branchId];
  if (isCashierLike(user)) {
    sql += " AND e.created_by = ?";
    binds.push(user.sub);
  }
  return c.env.DB.prepare(sql).bind(...binds).first<ExpenseRow>();
}

function isSystemExpense(row: ExpenseRow): boolean {
  return row.purchase_id !== null || row.payroll_id !== null;
}

// ---------------- LIST ----------------

expenseRoutes.get("/expenses", async (c) => {
  const user = c.get("user");
  const branchId = c.get("branchId");
  const cashierLike = isCashierLike(user);
  const includeHistory = c.req.query("include_history") === "1";

  const dateFrom = c.req.query("date_from");
  const dateTo = c.req.query("date_to");
  if ((dateFrom !== undefined && !isValidDateKey(dateFrom)) || (dateTo !== undefined && !isValidDateKey(dateTo))) {
    return c.json({ error: "Format tanggal harus YYYY-MM-DD.", code: "INVALID_DATE" }, 400);
  }

  const conditions: string[] = ["e.branch_id = ?"];
  const binds: (string | number)[] = [branchId];

  if (cashierLike) {
    conditions.push("e.created_by = ?");
    binds.push(user.sub);
    // Pengeluaran sistem (ongkir pembelian / gaji) tidak boleh terlihat kasir.
    conditions.push("e.purchase_id IS NULL", "e.payroll_id IS NULL");
  }
  if (!includeHistory) conditions.push("e.status = 'active'");
  if (dateFrom) {
    conditions.push("e.expense_date >= ?");
    binds.push(dateFrom);
  }
  if (dateTo) {
    conditions.push("e.expense_date <= ?");
    binds.push(dateTo);
  }

  const where = conditions.join(" AND ");

  if (cashierLike) {
    // Kolom sistem (purchase_id/payroll_id) sengaja tidak dipilih.
    const { results } = await c.env.DB.prepare(
      `SELECT e.id, e.branch_id, e.user_id, e.created_by, e.title, e.category, e.amount,
              e.notes, e.expense_date, e.receipt_url, e.status, e.edited_by, e.updated_at,
              e.replaces_id, e.correction_reason, e.corrected_by, e.corrected_at,
              e.deleted_by, e.deleted_at, e.delete_reason, e.created_at, u.name AS user_name
       FROM expenses e JOIN users u ON u.id = e.user_id
       WHERE ${where}
       ORDER BY e.expense_date DESC, e.id DESC
       LIMIT 200`
    )
      .bind(...binds)
      .all();
    return c.json({ expenses: results });
  }

  const { results } = await c.env.DB.prepare(
    `SELECT e.*, u.name AS user_name
     FROM expenses e JOIN users u ON u.id = e.user_id
     WHERE ${where}
     ORDER BY e.expense_date DESC, e.id DESC
     LIMIT 200`
  )
    .bind(...binds)
    .all<ExpenseRow>();
  return c.json({ expenses: results });
});

// ---------------- CREATE ----------------

expenseRoutes.post("/expenses", async (c) => {
  const user = c.get("user");
  const branchId = c.get("branchId");
  const body = await c.req
    .json<{ title?: unknown; category?: unknown; amount?: unknown; notes?: unknown; receipt_url?: unknown }>()
    .catch(() => null);

  if (!body || typeof body !== "object") {
    return c.json({ error: "Payload pengeluaran tidak valid." }, 400);
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length < 1 || title.length > 160) {
    return c.json({ error: "Judul wajib diisi (maksimal 160 karakter).", code: "INVALID_TITLE" }, 400);
  }

  const categoryResult = normalizeCategory(body.category);
  if (!categoryResult.ok) {
    return c.json(
      {
        error:
          categoryResult.reason === "forbidden"
            ? "Kategori ini bukan pengeluaran manual; gunakan alur pembelian atau gaji."
            : "Kategori tidak valid. Gunakan Operasional, Transport, atau Lain-lain.",
        code: categoryResult.reason === "forbidden" ? "EXPENSE_CATEGORY_FORBIDDEN" : "INVALID_CATEGORY",
      },
      400
    );
  }
  const category = categoryResult.value;

  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount <= 0) {
    return c.json({ error: "Nominal harus bilangan bulat lebih dari 0.", code: "INVALID_AMOUNT" }, 400);
  }

  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 1000) : "";
  const receiptUrl = validateReceiptUrl(body.receipt_url);
  if (receiptUrl === "invalid") {
    return c.json({ error: "URL bukti nota harus berupa tautan http/https yang valid (maks 500 karakter).", code: "INVALID_RECEIPT_URL" }, 400);
  }

  const expenseDate = todayWibDate();
  const now = nowWibIso();

  const insert = c.env.DB.prepare(
    `INSERT INTO expenses
       (branch_id, user_id, created_by, title, category, amount, notes, receipt_url,
        expense_date, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
  ).bind(branchId, user.sub, user.sub, title, category, amount, notes, receiptUrl, expenseDate, now, now);

  // Revisi create memakai last_insert_rowid() dalam batch yang sama.
  const createRevision = c.env.DB.prepare(
    `INSERT INTO expense_revisions
       (expense_id, action, actor_user_id, actor_name, actor_username, reason, before_json, after_json, created_at)
     VALUES (last_insert_rowid(), 'create', ?, ?, ?, NULL, NULL, ?, ?)`
  ).bind(user.sub, user.name, user.username, JSON.stringify({ title, category, amount, notes, receipt_url: receiptUrl, expense_date: expenseDate }), now);

  const audit = auditStatement(c.env.DB, user, "expense_created", branchId, {
    title,
    category,
    amount,
    expense_date: expenseDate,
  });

  const results = await c.env.DB.batch([insert, createRevision, audit]);
  const id = Number(results[0]?.meta.last_row_id);
  return c.json({ success: true, id }, 201);
});

// ---------------- UPDATE (same day) ----------------

expenseRoutes.put("/expenses/:id", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) {
    return c.json({ error: "ID pengeluaran tidak valid." }, 400);
  }
  const row = await loadScopedExpense(c, id);
  if (!row) return c.json({ error: "Pengeluaran tidak ditemukan." }, 404);
  if (isSystemExpense(row)) {
    return c.json({ error: "Pengeluaran sistem tidak dapat diubah melalui endpoint manual.", code: "EXPENSE_SYSTEM" }, 403);
  }
  if (row.status !== "active") {
    return c.json({ error: "Pengeluaran tidak aktif dan tidak dapat diubah.", code: "EXPENSE_NOT_ACTIVE" }, 409);
  }
  if (row.expense_date < todayWibDate()) {
    return c.json({ error: "Pengeluaran terkunci setelah hari WIB berganti. Gunakan koreksi owner.", code: "EXPENSE_LOCKED" }, 403);
  }

  const body = await c.req
    .json<{ title?: unknown; category?: unknown; amount?: unknown; notes?: unknown; receipt_url?: unknown }>()
    .catch(() => null);
  if (!body || typeof body !== "object") {
    return c.json({ error: "Payload pengeluaran tidak valid." }, 400);
  }

  const next: Pick<ExpenseRow, "title" | "category" | "amount" | "notes" | "receipt_url"> = {
    title: row.title,
    category: row.category,
    amount: row.amount,
    notes: row.notes,
    receipt_url: row.receipt_url,
  };

  if (body.title !== undefined) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (title.length < 1 || title.length > 160) return c.json({ error: "Judul tidak valid (maks 160).", code: "INVALID_TITLE" }, 400);
    next.title = title;
  }
  if (body.category !== undefined) {
    const categoryResult = normalizeCategory(body.category);
    if (!categoryResult.ok) {
      return c.json(
        { error: "Kategori tidak valid atau bukan kategori manual.", code: categoryResult.reason === "forbidden" ? "EXPENSE_CATEGORY_FORBIDDEN" : "INVALID_CATEGORY" },
        400
      );
    }
    next.category = categoryResult.value;
  }
  if (body.amount !== undefined) {
    const amount = Number(body.amount);
    if (!Number.isInteger(amount) || amount <= 0) return c.json({ error: "Nominal harus bilangan bulat > 0.", code: "INVALID_AMOUNT" }, 400);
    next.amount = amount;
  }
  if (body.notes !== undefined) {
    if (typeof body.notes !== "string") return c.json({ error: "Catatan tidak valid." }, 400);
    next.notes = body.notes.trim().slice(0, 1000);
  }
  if (body.receipt_url !== undefined) {
    const receiptUrl = validateReceiptUrl(body.receipt_url);
    if (receiptUrl === "invalid") return c.json({ error: "URL bukti tidak valid.", code: "INVALID_RECEIPT_URL" }, 400);
    next.receipt_url = receiptUrl;
  }

  const now = nowWibIso();
  const update = c.env.DB.prepare(
    `UPDATE expenses
     SET title = ?, category = ?, amount = ?, notes = ?, receipt_url = ?, edited_by = ?, updated_at = ?
     WHERE id = ? AND status = 'active'`
  ).bind(next.title, next.category, next.amount, next.notes, next.receipt_url, user.sub, now, id);

  const revision = revisionStatement(c.env.DB, {
    expenseId: id,
    action: "update",
    actor: user,
    before: row,
    after: next,
  });
  const audit = auditStatement(c.env.DB, user, "expense_updated", row.branch_id, {
    expense_id: id,
    expense_date: row.expense_date,
  });

  await c.env.DB.batch([update, revision, audit]);
  return c.json({ success: true, id });
});

// ---------------- SOFT DELETE (same day, idempotent) ----------------

expenseRoutes.delete("/expenses/:id", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) {
    return c.json({ error: "ID pengeluaran tidak valid." }, 400);
  }
  const row = await loadScopedExpense(c, id);
  if (!row) return c.json({ error: "Pengeluaran tidak ditemukan." }, 404);
  if (isSystemExpense(row)) {
    return c.json({ error: "Pengeluaran sistem tidak dapat dihapus.", code: "EXPENSE_SYSTEM" }, 403);
  }

  // Idempoten untuk penghapusan ganda oleh pihak yang berhak.
  if (row.status === "deleted") {
    return c.json({ success: true, id, idempotent: true });
  }
  if (row.status !== "active") {
    return c.json({ error: "Pengeluaran tidak aktif.", code: "EXPENSE_NOT_ACTIVE" }, 409);
  }
  if (row.expense_date < todayWibDate()) {
    return c.json({ error: "Pengeluaran terkunci setelah hari WIB berganti. Koreksi hanya oleh owner.", code: "EXPENSE_LOCKED" }, 403);
  }

  const body = await c.req.json<{ reason?: unknown }>().catch(() => null);
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : null;
  const now = nowWibIso();

  const softDelete = c.env.DB.prepare(
    `UPDATE expenses
     SET status = 'deleted', deleted_by = ?, deleted_at = ?, delete_reason = ?, edited_by = ?, updated_at = ?
     WHERE id = ? AND status = 'active'`
  ).bind(user.sub, now, reason, user.sub, now, id);
  const revision = revisionStatement(c.env.DB, {
    expenseId: id,
    action: "delete",
    actor: user,
    reason,
    before: row,
  });
  const audit = auditStatement(c.env.DB, user, "expense_deleted", row.branch_id, {
    expense_id: id,
    expense_date: row.expense_date,
    reason,
  });

  await c.env.DB.batch([softDelete, revision, audit]);
  return c.json({ success: true, id });
});

// ---------------- OWNER CORRECTION (replacement row) ----------------

expenseRoutes.post("/expenses/:id/correct", requireOwner, async (c) => {
  const actor = c.get("user");
  if (!isOwnerNormal(actor)) {
    return c.json({ error: "Koreksi pengeluaran hanya untuk owner normal.", code: "OWNER_ONLY" }, 403);
  }
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) {
    return c.json({ error: "ID pengeluaran tidak valid." }, 400);
  }

  const branchId = c.get("branchId");
  const row = await c.env.DB.prepare(
    `SELECT e.*, u.name AS user_name
     FROM expenses e JOIN users u ON u.id = e.user_id
     WHERE e.id = ? AND e.branch_id = ?`
  )
    .bind(id, branchId)
    .first<ExpenseRow>();

  if (!row) return c.json({ error: "Pengeluaran tidak ditemukan." }, 404);
  if (isSystemExpense(row)) {
    return c.json({ error: "Pengeluaran sistem tidak dapat dikoreksi melalui endpoint manual.", code: "EXPENSE_SYSTEM" }, 403);
  }
  if (row.status !== "active") {
    return c.json({ error: "Hanya pengeluaran aktif yang dapat dikoreksi.", code: "EXPENSE_NOT_ACTIVE" }, 409);
  }

  const body = await c.req
    .json<{
      reason?: unknown;
      title?: unknown;
      category?: unknown;
      amount?: unknown;
      notes?: unknown;
      receipt_url?: unknown;
    }>()
    .catch(() => null);

  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) {
    return c.json({ error: "Alasan koreksi wajib diisi (3-500 karakter).", code: "INVALID_REASON" }, 400);
  }

  const next = {
    title: row.title,
    category: row.category,
    amount: row.amount,
    notes: row.notes,
    receipt_url: row.receipt_url,
  };
  if (body && typeof body === "object") {
    if (body.title !== undefined) {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (title.length < 1 || title.length > 160) return c.json({ error: "Judul tidak valid.", code: "INVALID_TITLE" }, 400);
      next.title = title;
    }
    if (body.category !== undefined) {
      const categoryResult = normalizeCategory(body.category);
      if (!categoryResult.ok) {
        return c.json(
          { error: "Kategori tidak valid atau bukan kategori manual.", code: categoryResult.reason === "forbidden" ? "EXPENSE_CATEGORY_FORBIDDEN" : "INVALID_CATEGORY" },
          400
        );
      }
      next.category = categoryResult.value;
    }
    if (body.amount !== undefined) {
      const amount = Number(body.amount);
      if (!Number.isInteger(amount) || amount <= 0) return c.json({ error: "Nominal harus bilangan bulat > 0.", code: "INVALID_AMOUNT" }, 400);
      next.amount = amount;
    }
    if (body.notes !== undefined) {
      if (typeof body.notes !== "string") return c.json({ error: "Catatan tidak valid." }, 400);
      next.notes = body.notes.trim().slice(0, 1000);
    }
    if (body.receipt_url !== undefined) {
      const receiptUrl = validateReceiptUrl(body.receipt_url);
      if (receiptUrl === "invalid") return c.json({ error: "URL bukti tidak valid.", code: "INVALID_RECEIPT_URL" }, 400);
      next.receipt_url = receiptUrl;
    }
  }

  const now = nowWibIso();

  // Guard status atomik: hanya baris active yang bisa dikoreksi.
  const lock = await c.env.DB.prepare(
    `UPDATE expenses
     SET status = 'corrected', correction_reason = ?, corrected_by = ?, corrected_at = ?,
         edited_by = ?, updated_at = ?
     WHERE id = ? AND status = 'active'`
  )
    .bind(reason, actor.sub, now, actor.sub, now, id)
    .run();

  if ((lock.meta.changes ?? 0) !== 1) {
    return c.json({ error: "Pengeluaran sudah diproses oleh sesi lain.", code: "EXPENSE_CONFLICT" }, 409);
  }

  // Baris pengganti mempertahankan pembuat dan tanggal/cabang asli.
  const replacement = c.env.DB.prepare(
    `INSERT INTO expenses
       (branch_id, user_id, created_by, title, category, amount, notes, receipt_url,
        expense_date, status, replaces_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
  ).bind(
    row.branch_id,
    row.user_id,
    row.created_by ?? row.user_id,
    next.title,
    next.category,
    next.amount,
    next.notes,
    next.receipt_url,
    row.expense_date,
    id,
    now,
    now
  );

  const replacementRevision = c.env.DB.prepare(
    `INSERT INTO expense_revisions
       (expense_id, action, actor_user_id, actor_name, actor_username, reason, before_json, after_json, created_at)
     VALUES (last_insert_rowid(), 'replacement', ?, ?, ?, ?, NULL, ?, ?)`
  ).bind(actor.sub, actor.name, actor.username, reason, JSON.stringify(next), now);

  const correctRevision = revisionStatement(c.env.DB, {
    expenseId: id,
    action: "correct",
    actor,
    reason,
    before: row,
    after: next,
  });

  const audit = auditStatement(c.env.DB, actor, "expense_corrected", row.branch_id, {
    expense_id: id,
    expense_date: row.expense_date,
    reason,
  });

  const batchResults = await c.env.DB.batch([replacement, replacementRevision, correctRevision, audit]);
  const replacementId = Number(batchResults[0]?.meta.last_row_id);

  return c.json({ success: true, id, replacement_id: replacementId });
});
