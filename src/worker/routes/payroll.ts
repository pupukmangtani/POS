import { Hono } from "hono";
import type { Context } from "hono";
import {
  calculatePayroll,
  PayrollError,
  type PayrollAdjustmentRow,
  type PayrollCalculation,
  type PayrollAdjustmentType,
  type SalaryProfileRow,
  type SalaryType,
} from "../lib/payroll";
import { isValidDateKey } from "../lib/attendance";
import { nowWibIso } from "../lib/time";
import { requireAuth, requireOwner, type AppEnv } from "../middleware/auth";

export const payrollRoutes = new Hono<AppEnv>();

payrollRoutes.use("*", requireAuth);

interface PayrollActor {
  sub: number;
  username: string;
  role: "owner" | "kasir";
}

interface PayrollRow {
  id: number;
  user_id: number;
  period: string;
  status: "draft" | "paid";
  profile_snapshot_json: string;
  summary_json: string;
  components_json: string;
  total_rupiah: number;
  is_provisional: number;
  snapshot_json: string | null;
  paid_at: string | null;
  paid_by: number | null;
  payment_branch_id: number | null;
  payment_reference: string | null;
  version: number;
  created_by: number;
  created_at: string;
  updated_at: string;
  user_name?: string;
  user_username?: string;
  payment_branch_name?: string | null;
}

function positiveId(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function integerRupiah(
  value: unknown,
  options: { minimum: number; optional?: boolean }
): { valid: boolean; value: number | null } {
  if (value === undefined || value === null) {
    return options.optional ? { valid: true, value: null } : { valid: false, value: null };
  }
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < options.minimum
  ) {
    return { valid: false, value: null };
  }
  return { valid: true, value };
}

function auditStatement(
  c: Context<AppEnv>,
  actor: PayrollActor,
  action: string,
  details: Record<string, unknown>,
  targetUserId: number | null = null,
  branchId: number | null = null,
  createdAt = new Date().toISOString()
) {
  return c.env.DB.prepare(
    `INSERT INTO audit_logs
     (actor_user_id, actor_username, actor_role, action, target_user_id,
      target_username, branch_id, session_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    actor.sub,
    actor.username,
    actor.role,
    action,
    targetUserId,
    null,
    branchId,
    null,
    JSON.stringify(details),
    createdAt
  );
}

function encodeCalculation(calculation: PayrollCalculation) {
  return {
    profileSnapshot: JSON.stringify(calculation.profileSnapshot),
    summary: JSON.stringify(calculation.summary),
    components: JSON.stringify(calculation.components),
    totalRupiah: calculation.totalRupiah,
    isProvisional: calculation.isProvisional ? 1 : 0,
  };
}

function decodePayroll(row: PayrollRow, adjustments: PayrollAdjustmentRow[]) {
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name,
    user_username: row.user_username,
    period: row.period,
    status: row.status,
    profile: JSON.parse(row.profile_snapshot_json) as Record<string, unknown>,
    summary: JSON.parse(row.summary_json) as Record<string, unknown>,
    components: JSON.parse(row.components_json) as Record<string, unknown>,
    total_rupiah: row.total_rupiah,
    is_provisional: Boolean(row.is_provisional),
    paid_at: row.paid_at,
    paid_by: row.paid_by,
    payment_branch_id: row.payment_branch_id,
    payment_branch_name: row.payment_branch_name ?? null,
    snapshot: row.snapshot_json
      ? JSON.parse(row.snapshot_json) as Record<string, unknown>
      : null,
    adjustments,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function adjustmentsFor(
  c: Context<AppEnv>,
  payrollId: number
): Promise<PayrollAdjustmentRow[]> {
  const { results } = await c.env.DB.prepare(
    `SELECT id, payroll_id, adjustment_type, amount_rupiah, reason,
            created_by, created_at
     FROM payroll_adjustments
     WHERE payroll_id = ?
     ORDER BY id ASC`
  )
    .bind(payrollId)
    .all<PayrollAdjustmentRow>();
  return results;
}

async function payrollFor(
  c: Context<AppEnv>,
  payrollId: number
): Promise<PayrollRow | null> {
  return c.env.DB.prepare(
    `SELECT p.*, u.name AS user_name, u.username AS user_username,
            b.name AS payment_branch_name
     FROM payrolls p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN branches b ON b.id = p.payment_branch_id
     WHERE p.id = ?`
  )
    .bind(payrollId)
    .first<PayrollRow>();
}

async function payrollDetail(c: Context<AppEnv>, payrollId: number) {
  const row = await payrollFor(c, payrollId);
  if (!row) return null;
  const adjustments = await adjustmentsFor(c, payrollId);
  return decodePayroll(row, adjustments);
}

function payrollErrorResponse(c: Context<AppEnv>, error: unknown) {
  if (error instanceof PayrollError) {
    return c.json({ error: error.message }, error.status as 400);
  }
  throw error;
}

async function requestJson(c: Context<AppEnv>): Promise<Record<string, unknown> | null> {
  const body = await c.req.json<unknown>().catch(() => null);
  return body !== null && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : null;
}

payrollRoutes.get("/profiles", requireOwner, async (c) => {
  const userIdRaw = c.req.query("user_id")?.trim();
  const binds: number[] = [];
  let userFilter = "";
  if (userIdRaw) {
    const userId = positiveId(userIdRaw);
    if (!userId) return c.json({ error: "user_id tidak valid." }, 400);
    userFilter = "AND u.id = ?";
    binds.push(userId);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT u.id AS user_id, u.name AS user_name, u.username,
            u.is_active AS user_is_active, u.branch_id AS cashier_branch_id,
            sp.id, sp.salary_type, sp.monthly_salary, sp.daily_rate,
            sp.shift_rate, sp.meal_allowance_per_day,
            sp.transport_allowance_per_day, sp.denominator_branch_id,
            b.name AS denominator_branch_name, sp.effective_from,
            sp.is_active, sp.created_by, sp.updated_by,
            sp.created_at, sp.updated_at
     FROM users u
     LEFT JOIN salary_profiles sp ON sp.user_id = u.id
     LEFT JOIN branches b ON b.id = sp.denominator_branch_id
     WHERE u.role = 'kasir' ${userFilter}
     ORDER BY u.name COLLATE NOCASE ASC, u.id ASC`
  )
    .bind(...binds)
    .all();
  return c.json({ profiles: results });
});

payrollRoutes.put("/profiles/:userId", requireOwner, async (c) => {
  const userId = positiveId(c.req.param("userId"));
  if (!userId) return c.json({ error: "ID kasir tidak valid." }, 400);
  const body = await requestJson(c);
  if (!body) return c.json({ error: "Body profil gaji tidak valid." }, 400);

  const salaryType = body.salary_type;
  if (!["monthly", "daily", "per_shift"].includes(String(salaryType))) {
    return c.json({ error: "Jenis gaji tidak valid." }, 400);
  }
  const monthly = integerRupiah(body.monthly_salary, { minimum: 1, optional: true });
  const daily = integerRupiah(body.daily_rate, { minimum: 1, optional: true });
  const shift = integerRupiah(body.shift_rate, { minimum: 1, optional: true });
  const meal = integerRupiah(body.meal_allowance_per_day ?? 0, { minimum: 0 });
  const transport = integerRupiah(body.transport_allowance_per_day ?? 0, { minimum: 0 });
  if (!monthly.valid || !daily.valid || !shift.valid || !meal.valid || !transport.valid) {
    return c.json({ error: "Tarif dan tunjangan harus nominal rupiah integer yang valid." }, 400);
  }
  if (
    (salaryType === "monthly" && monthly.value === null) ||
    (salaryType === "daily" && daily.value === null) ||
    (salaryType === "per_shift" && shift.value === null)
  ) {
    return c.json({ error: "Tarif sesuai jenis gaji wajib diisi dan harus lebih dari Rp0." }, 400);
  }
  if (!isValidDateKey(body.effective_from)) {
    return c.json({ error: "effective_from harus berupa tanggal YYYY-MM-DD yang valid." }, 400);
  }
  const isActive = body.is_active === undefined ? true : body.is_active;
  if (typeof isActive !== "boolean") {
    return c.json({ error: "is_active harus berupa boolean." }, 400);
  }
  const requestedDenominatorBranchId =
    body.denominator_branch_id === undefined || body.denominator_branch_id === null
      ? null
      : positiveId(body.denominator_branch_id);
  if (body.denominator_branch_id !== undefined &&
      body.denominator_branch_id !== null &&
      requestedDenominatorBranchId === null) {
    return c.json({ error: "denominator_branch_id tidak valid." }, 400);
  }

  const user = await c.env.DB.prepare(
    "SELECT id, name, username, role, branch_id FROM users WHERE id = ?"
  )
    .bind(userId)
    .first<{ id: number; name: string; username: string; role: string; branch_id: number | null }>();
  if (!user || user.role !== "kasir") {
    return c.json({ error: "Kasir tidak ditemukan." }, 404);
  }
  const denominatorBranchId =
    salaryType === "monthly"
      ? requestedDenominatorBranchId ?? user.branch_id
      : body.denominator_branch_id === undefined
        ? user.branch_id
        : requestedDenominatorBranchId;
  if (salaryType === "monthly" && denominatorBranchId === null) {
    return c.json({ error: "Cabang denominator kasir belum ditentukan." }, 400);
  }
  if (denominatorBranchId !== null) {
    const branch = await c.env.DB.prepare(
      "SELECT id FROM branches WHERE id = ? AND is_active = 1"
    )
      .bind(denominatorBranchId)
      .first();
    if (!branch) return c.json({ error: "Cabang denominator tidak ditemukan atau tidak aktif." }, 400);
  }

  const actor = c.get("user");
  const now = new Date().toISOString();
  const current = await c.env.DB.prepare(
    "SELECT * FROM salary_profiles WHERE user_id = ?"
  )
    .bind(userId)
    .first<SalaryProfileRow>();
  const profileInput = {
    salary_type: salaryType as SalaryType,
    monthly_salary: monthly.value,
    daily_rate: daily.value,
    shift_rate: shift.value,
    meal_allowance_per_day: meal.value as number,
    transport_allowance_per_day: transport.value as number,
    denominator_branch_id: denominatorBranchId,
    effective_from: body.effective_from,
    is_active: isActive ? 1 : 0,
  };
  const audit = auditStatement(
    c,
    actor,
    "salary_profile_saved",
    { old_profile: current ?? null, new_profile: profileInput },
    user.id,
    denominatorBranchId
  );
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO salary_profiles
       (user_id, salary_type, monthly_salary, daily_rate, shift_rate,
        meal_allowance_per_day, transport_allowance_per_day,
        denominator_branch_id, effective_from, is_active, created_by,
        updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         salary_type = excluded.salary_type,
         monthly_salary = excluded.monthly_salary,
         daily_rate = excluded.daily_rate,
         shift_rate = excluded.shift_rate,
         meal_allowance_per_day = excluded.meal_allowance_per_day,
         transport_allowance_per_day = excluded.transport_allowance_per_day,
         denominator_branch_id = excluded.denominator_branch_id,
         effective_from = excluded.effective_from,
         is_active = excluded.is_active,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).bind(
      userId,
      profileInput.salary_type,
      profileInput.monthly_salary,
      profileInput.daily_rate,
      profileInput.shift_rate,
      profileInput.meal_allowance_per_day,
      profileInput.transport_allowance_per_day,
      profileInput.denominator_branch_id,
      profileInput.effective_from,
      profileInput.is_active,
      actor.sub,
      actor.sub,
      now,
      now
    ),
    audit,
  ]);
  const { results } = await c.env.DB.prepare(
    `SELECT sp.*, b.name AS denominator_branch_name
     FROM salary_profiles sp
     LEFT JOIN branches b ON b.id = sp.denominator_branch_id
     WHERE sp.user_id = ?`
  )
    .bind(userId)
    .all();
  return c.json({ profile: results[0] ?? null });
});

payrollRoutes.get("/preview", requireOwner, async (c) => {
  const userId = positiveId(c.req.query("user_id"));
  const period = c.req.query("period") ?? "";
  if (!userId) return c.json({ error: "user_id wajib berupa ID kasir yang valid." }, 400);
  if (!period) return c.json({ error: "Periode YYYY-MM wajib dipilih." }, 400);
  try {
    const calculation = await calculatePayroll(c.env.DB, userId, period);
    return c.json({
      preview: {
        user: calculation.user,
        period: calculation.period,
        profile: calculation.profileSnapshot,
        summary: calculation.summary,
        components: calculation.components,
        total_rupiah: calculation.totalRupiah,
        provisional: calculation.isProvisional,
      },
    });
  } catch (error) {
    return payrollErrorResponse(c, error);
  }
});

payrollRoutes.get("/", requireOwner, async (c) => {
  const conditions: string[] = [];
  const binds: (string | number)[] = [];
  const period = c.req.query("period")?.trim();
  if (period) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      return c.json({ error: "Periode harus berformat YYYY-MM." }, 400);
    }
    conditions.push("p.period = ?");
    binds.push(period);
  }
  const userIdRaw = c.req.query("user_id")?.trim();
  if (userIdRaw) {
    const userId = positiveId(userIdRaw);
    if (!userId) return c.json({ error: "user_id tidak valid." }, 400);
    conditions.push("p.user_id = ?");
    binds.push(userId);
  }
  const status = c.req.query("status")?.trim();
  if (status && status !== "all") {
    if (status !== "draft" && status !== "paid") {
      return c.json({ error: "Status payroll tidak valid." }, 400);
    }
    conditions.push("p.status = ?");
    binds.push(status);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, u.name AS user_name, u.username AS user_username,
            b.name AS payment_branch_name
     FROM payrolls p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN branches b ON b.id = p.payment_branch_id
     ${where}
     ORDER BY p.period DESC, u.name COLLATE NOCASE ASC
     LIMIT 500`
  )
    .bind(...binds)
    .all<PayrollRow>();
  const payrolls = await Promise.all(
    results.map(async (row) =>
      decodePayroll(row, await adjustmentsFor(c, row.id))
    )
  );
  return c.json({ payrolls });
});

payrollRoutes.get("/me", async (c) => {
  const user = c.get("user");
  if (user.role !== "kasir") {
    return c.json({ error: "Slip payroll hanya tersedia untuk kasir." }, 403);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, u.name AS user_name, u.username AS user_username,
            b.name AS payment_branch_name
     FROM payrolls p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN branches b ON b.id = p.payment_branch_id
     WHERE p.user_id = ? AND p.status = 'paid'
     ORDER BY p.period DESC
     LIMIT 120`
  )
    .bind(user.sub)
    .all<PayrollRow>();
  const payrolls = await Promise.all(
    results.map(async (row) =>
      decodePayroll(row, await adjustmentsFor(c, row.id))
    )
  );
  return c.json({ payrolls });
});

payrollRoutes.get("/me/:id", async (c) => {
  const user = c.get("user");
  if (user.role !== "kasir") {
    return c.json({ error: "Slip payroll hanya tersedia untuk kasir." }, 403);
  }
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID payroll tidak valid." }, 400);
  const row = await c.env.DB.prepare(
    `SELECT p.*, u.name AS user_name, u.username AS user_username,
            b.name AS payment_branch_name
     FROM payrolls p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN branches b ON b.id = p.payment_branch_id
     WHERE p.id = ? AND p.user_id = ? AND p.status = 'paid'`
  )
    .bind(id, user.sub)
    .first<PayrollRow>();
  if (!row) return c.json({ error: "Slip payroll tidak ditemukan." }, 404);
  return c.json({ payroll: decodePayroll(row, await adjustmentsFor(c, id)) });
});

payrollRoutes.get("/:id", requireOwner, async (c) => {
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID payroll tidak valid." }, 400);
  const payroll = await payrollDetail(c, id);
  if (!payroll) return c.json({ error: "Payroll tidak ditemukan." }, 404);
  return c.json({ payroll });
});

payrollRoutes.post("/", requireOwner, async (c) => {
  const body = await requestJson(c);
  if (!body) return c.json({ error: "Body payroll tidak valid." }, 400);
  const userId = positiveId(body.user_id);
  const period = typeof body.period === "string" ? body.period : "";
  if (!userId) return c.json({ error: "user_id tidak valid." }, 400);
  if (!period) return c.json({ error: "Periode YYYY-MM wajib dipilih." }, 400);
  try {
    const calculation = await calculatePayroll(c.env.DB, userId, period);
    const encoded = encodeCalculation(calculation);
    const now = new Date().toISOString();
    const actor = c.get("user");
    const results = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO payrolls
         (user_id, period, status, profile_snapshot_json, summary_json,
          components_json, total_rupiah, is_provisional, created_by,
          created_at, updated_at)
         VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        userId,
        period,
        encoded.profileSnapshot,
        encoded.summary,
        encoded.components,
        encoded.totalRupiah,
        encoded.isProvisional,
        actor.sub,
        now,
        now
      ),
      auditStatement(
        c,
        actor,
        "payroll_draft_created",
        { period, total_rupiah: encoded.totalRupiah },
        userId
      ),
    ]);
    const id = Number(results[0]?.meta.last_row_id);
    return c.json({ id, status: "draft", total_rupiah: encoded.totalRupiah }, 201);
  } catch (error) {
    if (error instanceof PayrollError) return payrollErrorResponse(c, error);
    if (error instanceof Error && /unique constraint|constraint failed/i.test(error.message)) {
      return c.json({ error: "Payroll kasir untuk periode ini sudah ada." }, 409);
    }
    throw error;
  }
});

payrollRoutes.post("/:id/recalculate", requireOwner, async (c) => {
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID payroll tidak valid." }, 400);
  const payroll = await payrollFor(c, id);
  if (!payroll) return c.json({ error: "Payroll tidak ditemukan." }, 404);
  if (payroll.status !== "draft") {
    return c.json({ error: "Payroll yang sudah dibayar tidak dapat dihitung ulang." }, 409);
  }
  const adjustments = await adjustmentsFor(c, id);
  try {
    const calculation = await calculatePayroll(
      c.env.DB,
      payroll.user_id,
      payroll.period,
      adjustments
    );
    const encoded = encodeCalculation(calculation);
    const now = new Date().toISOString();
    const actor = c.get("user");
    const results = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE payrolls
         SET profile_snapshot_json = ?, summary_json = ?, components_json = ?,
             total_rupiah = ?, is_provisional = ?, updated_at = ?, version = version + 1
         WHERE id = ? AND status = 'draft' AND version = ?`
      ).bind(
        encoded.profileSnapshot,
        encoded.summary,
        encoded.components,
        encoded.totalRupiah,
        encoded.isProvisional,
        now,
        id,
        payroll.version
      ),
      c.env.DB.prepare(
        `INSERT INTO audit_logs
         (actor_user_id, actor_username, actor_role, action, target_user_id,
          target_username, branch_id, session_id, details_json, created_at)
         SELECT ?, ?, ?, 'payroll_recalculated', ?, NULL, NULL, NULL, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM payrolls WHERE id = ? AND status = 'draft' AND version = ?
         )`
      ).bind(
        actor.sub,
        actor.username,
        actor.role,
        payroll.user_id,
        JSON.stringify({ payroll_id: id, period: payroll.period, total_rupiah: encoded.totalRupiah }),
        now,
        id,
        payroll.version + 1
      ),
    ]);
    if ((results[0]?.meta.changes ?? 0) !== 1) {
      return c.json({ error: "Draft berubah atau sudah dibayar; muat ulang payroll." }, 409);
    }
    return c.json({ success: true, payroll: await payrollDetail(c, id) });
  } catch (error) {
    return payrollErrorResponse(c, error);
  }
});

payrollRoutes.post("/:id/adjustments", requireOwner, async (c) => {
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID payroll tidak valid." }, 400);
  const body = await requestJson(c);
  if (!body) return c.json({ error: "Body penyesuaian tidak valid." }, 400);
  const type = body.adjustment_type;
  if (!["overtime", "bonus", "deduction"].includes(String(type))) {
    return c.json({ error: "Jenis penyesuaian tidak valid." }, 400);
  }
  const amount = integerRupiah(body.amount_rupiah, { minimum: 1 });
  if (!amount.valid || amount.value === null) {
    return c.json({ error: "Nominal penyesuaian harus integer rupiah lebih dari Rp0." }, 400);
  }
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!reason) return c.json({ error: "Alasan penyesuaian wajib diisi." }, 400);
  if (reason.length > 500) {
    return c.json({ error: "Alasan penyesuaian maksimal 500 karakter." }, 400);
  }
  const payroll = await payrollFor(c, id);
  if (!payroll) return c.json({ error: "Payroll tidak ditemukan." }, 404);
  if (payroll.status !== "draft") {
    return c.json({ error: "Penyesuaian payroll dibayar tidak dapat diubah." }, 409);
  }
  const currentAdjustments = await adjustmentsFor(c, id);
  const proposedAdjustments = [
    ...currentAdjustments,
    { adjustment_type: type as PayrollAdjustmentType, amount_rupiah: amount.value },
  ];
  try {
    const calculation = await calculatePayroll(
      c.env.DB,
      payroll.user_id,
      payroll.period,
      proposedAdjustments
    );
    const encoded = encodeCalculation(calculation);
    const actor = c.get("user");
    const now = new Date().toISOString();
    const nextVersion = payroll.version + 1;
    const results = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE payrolls
         SET profile_snapshot_json = ?, summary_json = ?, components_json = ?,
             total_rupiah = ?, is_provisional = ?, updated_at = ?, version = ?
         WHERE id = ? AND status = 'draft' AND version = ?`
      ).bind(
        encoded.profileSnapshot,
        encoded.summary,
        encoded.components,
        encoded.totalRupiah,
        encoded.isProvisional,
        now,
        nextVersion,
        id,
        payroll.version
      ),
      c.env.DB.prepare(
        `INSERT INTO payroll_adjustments
         (payroll_id, adjustment_type, amount_rupiah, reason, created_by, created_at)
         SELECT ?, ?, ?, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM payrolls WHERE id = ? AND status = 'draft' AND version = ?
         )`
      ).bind(
        id,
        type,
        amount.value,
        reason,
        actor.sub,
        now,
        id,
        nextVersion
      ),
      c.env.DB.prepare(
        `INSERT INTO audit_logs
         (actor_user_id, actor_username, actor_role, action, target_user_id,
          target_username, branch_id, session_id, details_json, created_at)
         SELECT ?, ?, ?, 'payroll_adjustment_added', ?, NULL, NULL, NULL, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM payrolls WHERE id = ? AND status = 'draft' AND version = ?
         )`
      ).bind(
        actor.sub,
        actor.username,
        actor.role,
        payroll.user_id,
        JSON.stringify({
          payroll_id: id,
          adjustment_type: type,
          amount_rupiah: amount.value,
          reason,
        }),
        now,
        id,
        nextVersion
      ),
    ]);
    if ((results[0]?.meta.changes ?? 0) !== 1 ||
        (results[1]?.meta.changes ?? 0) !== 1) {
      return c.json({ error: "Draft berubah atau sudah dibayar; muat ulang payroll." }, 409);
    }
    const adjustmentId = Number(results[1]?.meta.last_row_id);
    return c.json({
      success: true,
      adjustment_id: adjustmentId,
      payroll: await payrollDetail(c, id),
    }, 201);
  } catch (error) {
    return payrollErrorResponse(c, error);
  }
});

payrollRoutes.delete("/:id/adjustments/:adjustmentId", requireOwner, async (c) => {
  const id = positiveId(c.req.param("id"));
  const adjustmentId = positiveId(c.req.param("adjustmentId"));
  if (!id || !adjustmentId) {
    return c.json({ error: "ID payroll atau penyesuaian tidak valid." }, 400);
  }
  const payroll = await payrollFor(c, id);
  if (!payroll) return c.json({ error: "Payroll tidak ditemukan." }, 404);
  if (payroll.status !== "draft") {
    return c.json({ error: "Penyesuaian payroll dibayar tidak dapat diubah." }, 409);
  }
  const target = await c.env.DB.prepare(
    `SELECT id, adjustment_type, amount_rupiah, reason
     FROM payroll_adjustments WHERE id = ? AND payroll_id = ?`
  )
    .bind(adjustmentId, id)
    .first<{
      id: number;
      adjustment_type: PayrollAdjustmentType;
      amount_rupiah: number;
      reason: string;
    }>();
  if (!target) return c.json({ error: "Penyesuaian tidak ditemukan." }, 404);
  const currentAdjustments = await adjustmentsFor(c, id);
  const proposedAdjustments = currentAdjustments.filter(
    (adjustment) => adjustment.id !== adjustmentId
  );
  try {
    const calculation = await calculatePayroll(
      c.env.DB,
      payroll.user_id,
      payroll.period,
      proposedAdjustments
    );
    const encoded = encodeCalculation(calculation);
    const actor = c.get("user");
    const now = new Date().toISOString();
    const nextVersion = payroll.version + 1;
    const results = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE payrolls
         SET profile_snapshot_json = ?, summary_json = ?, components_json = ?,
             total_rupiah = ?, is_provisional = ?, updated_at = ?, version = ?
         WHERE id = ? AND status = 'draft' AND version = ?`
      ).bind(
        encoded.profileSnapshot,
        encoded.summary,
        encoded.components,
        encoded.totalRupiah,
        encoded.isProvisional,
        now,
        nextVersion,
        id,
        payroll.version
      ),
      c.env.DB.prepare(
        `DELETE FROM payroll_adjustments
         WHERE id = ? AND payroll_id = ?
           AND EXISTS (
             SELECT 1 FROM payrolls WHERE id = ? AND status = 'draft' AND version = ?
           )`
      ).bind(adjustmentId, id, id, nextVersion),
      c.env.DB.prepare(
        `INSERT INTO audit_logs
         (actor_user_id, actor_username, actor_role, action, target_user_id,
          target_username, branch_id, session_id, details_json, created_at)
         SELECT ?, ?, ?, 'payroll_adjustment_deleted', ?, NULL, NULL, NULL, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM payrolls WHERE id = ? AND status = 'draft' AND version = ?
         )`
      ).bind(
        actor.sub,
        actor.username,
        actor.role,
        payroll.user_id,
        JSON.stringify({ payroll_id: id, ...target }),
        now,
        id,
        nextVersion
      ),
    ]);
    if ((results[0]?.meta.changes ?? 0) !== 1 ||
        (results[1]?.meta.changes ?? 0) !== 1) {
      return c.json({ error: "Draft berubah atau sudah dibayar; muat ulang payroll." }, 409);
    }
    return c.json({ success: true, payroll: await payrollDetail(c, id) });
  } catch (error) {
    return payrollErrorResponse(c, error);
  }
});

payrollRoutes.post("/:id/pay", requireOwner, async (c) => {
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID payroll tidak valid." }, 400);
  const body = await requestJson(c);
  if (!body) return c.json({ error: "Body pembayaran tidak valid." }, 400);
  const branchId = positiveId(body.branch_id);
  if (!branchId) return c.json({ error: "Cabang pencatatan gaji wajib dipilih." }, 400);
  const branch = await c.env.DB.prepare(
    "SELECT id FROM branches WHERE id = ? AND is_active = 1"
  )
    .bind(branchId)
    .first();
  if (!branch) return c.json({ error: "Cabang pembayaran tidak ditemukan atau tidak aktif." }, 400);

  const payroll = await payrollFor(c, id);
  if (!payroll) return c.json({ error: "Payroll tidak ditemukan." }, 404);
  if (payroll.status !== "draft") {
    return c.json({ error: "Payroll sudah dibayar dan terkunci." }, 409);
  }
  const adjustments = await adjustmentsFor(c, id);
  const snapshot = {
    user: {
      id: payroll.user_id,
      name: payroll.user_name,
      username: payroll.user_username,
    },
    period: payroll.period,
    profile: JSON.parse(payroll.profile_snapshot_json) as Record<string, unknown>,
    summary: JSON.parse(payroll.summary_json) as Record<string, unknown>,
    components: JSON.parse(payroll.components_json) as Record<string, unknown>,
    adjustments: adjustments.map((adjustment) => ({
      id: adjustment.id,
      adjustment_type: adjustment.adjustment_type,
      amount_rupiah: adjustment.amount_rupiah,
      reason: adjustment.reason,
    })),
    total_rupiah: payroll.total_rupiah,
    is_provisional: Boolean(payroll.is_provisional),
  };
  const actor = c.get("user");
  const now = new Date().toISOString();
  const paymentCreatedAt = nowWibIso();
  const paymentReference = crypto.randomUUID();
  const title = `Gaji ${payroll.user_name ?? payroll.user_username} - ${payroll.period}`;
  const notes = `Pembayaran payroll #${payroll.id}`;
  const results = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE payrolls
       SET status = 'paid', snapshot_json = ?, paid_at = ?, paid_by = ?,
           payment_branch_id = ?, payment_reference = ?, updated_at = ?,
           version = version + 1
       WHERE id = ? AND status = 'draft' AND version = ?`
    ).bind(
      JSON.stringify(snapshot),
      now,
      actor.sub,
      branchId,
      paymentReference,
      now,
      id,
      payroll.version
    ),
    c.env.DB.prepare(
      `INSERT INTO expenses
       (branch_id, user_id, title, category, amount, notes, created_at, payroll_id)
       SELECT ?, ?, ?, 'gaji', ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM payrolls
         WHERE id = ? AND status = 'paid' AND payment_reference = ?
       )`
    ).bind(
      branchId,
      actor.sub,
      title,
      payroll.total_rupiah,
      notes,
      paymentCreatedAt,
      id,
      id,
      paymentReference
    ),
    c.env.DB.prepare(
      `INSERT INTO audit_logs
       (actor_user_id, actor_username, actor_role, action, target_user_id,
        target_username, branch_id, session_id, details_json, created_at)
       SELECT ?, ?, ?, 'payroll_paid', ?, NULL, ?, NULL, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM payrolls
         WHERE id = ? AND status = 'paid' AND payment_reference = ?
       )`
    ).bind(
      actor.sub,
      actor.username,
      actor.role,
      payroll.user_id,
      branchId,
      JSON.stringify({
        payroll_id: id,
        period: payroll.period,
        total_rupiah: payroll.total_rupiah,
        expense_category: "gaji",
      }),
      now,
      id,
      paymentReference
    ),
  ]);
  if ((results[0]?.meta.changes ?? 0) !== 1 ||
      (results[1]?.meta.changes ?? 0) !== 1) {
    return c.json({ error: "Payroll berubah atau sudah dibayar; muat ulang payroll." }, 409);
  }
  return c.json({ success: true, payroll: await payrollDetail(c, id) });
});
