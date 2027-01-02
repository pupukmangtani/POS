import { Hono } from "hono";
import { requireAuth, requireOwner, type AppEnv } from "../middleware/auth";
import type { TokenPayload } from "../lib/auth";
import {
  catalogDomainStatements,
  detectDecisionConflict,
  validateCatalogSubmission,
  type CatalogRequestType,
} from "../lib/catalogApproval";

export const approvalRoutes = new Hono<AppEnv>();

const ALLOWED_REQUEST_TYPES = [
  "stock_purchase",
  "stock_adjustment",
  "price_change",
  "new_product",
  "new_category",
  "general",
] as const;

type ApprovalRequestType = (typeof ALLOWED_REQUEST_TYPES)[number];

const ALLOWED_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;

const HPP_SENSITIVE_KEYS = new Set([
  "cost_price_per_base",
  "avg_cost_per_base",
  "cost_price",
  "purchase_price",
  "unit_cost",
  "hpp",
  "avg_cost",
  "purchase_cost",
  "modal",
  "laba_kotor",
  "margin",
  "profit",
  "gross_profit",
  "net_profit",
]);

function isOwnerNormal(user: TokenPayload): boolean {
  return user.role === "owner" && user.mode === "normal";
}

function positiveId(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string" && /^[1-9]\d*$/.test(value)) {
    const num = Number(value);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  return null;
}

function stripSensitiveFields(input: unknown): unknown {
  if (Array.isArray(input)) {
    return input.map(stripSensitiveFields);
  }
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (HPP_SENSITIVE_KEYS.has(k.toLowerCase())) continue;
      out[k] = stripSensitiveFields(v);
    }
    return out;
  }
  return input;
}

function sanitizePayloadJson(raw: string, role: "owner" | "kasir"): string {
  if (role === "owner") return raw || "{}";
  try {
    const parsed = JSON.parse(raw || "{}");
    return JSON.stringify(stripSensitiveFields(parsed));
  } catch {
    return "{}";
  }
}

function auditStatement(
  db: D1Database,
  actor: TokenPayload,
  action: string,
  options: {
    targetUserId?: number | null;
    targetUsername?: string | null;
    branchId?: number | null;
    details?: Record<string, unknown>;
    createdAt?: string;
  } = {}
) {
  const createdAt = options.createdAt ?? new Date().toISOString();
  return db
    .prepare(
      `INSERT INTO audit_logs
       (actor_user_id, actor_username, actor_role, action, target_user_id,
        target_username, branch_id, session_id, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      actor.sub,
      actor.username,
      actor.role,
      action,
      options.targetUserId ?? null,
      options.targetUsername ?? null,
      options.branchId ?? null,
      actor.session_id,
      JSON.stringify(options.details ?? {}),
      createdAt
    );
}

function notificationStatement(
  db: D1Database,
  params: {
    recipientUserId?: number | null;
    recipientRole: "owner" | "kasir";
    branchId?: number | null;
    type: string;
    title: string;
    message?: string;
    referenceType?: string | null;
    referenceId?: string | null;
    createdAt?: string;
  }
) {
  return db
    .prepare(
      `INSERT INTO notifications
       (recipient_user_id, recipient_role, branch_id, type, title, message,
        reference_type, reference_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.recipientUserId ?? null,
      params.recipientRole,
      params.branchId ?? null,
      params.type,
      params.title,
      params.message ?? "",
      params.referenceType ?? null,
      params.referenceId ?? null,
      params.createdAt ?? new Date().toISOString()
    );
}

const TYPE_LABELS: Record<ApprovalRequestType, string> = {
  stock_purchase: "Pembelian Stok",
  stock_adjustment: "Penyesuaian Stok",
  price_change: "Perubahan Harga",
  new_product: "Produk Baru",
  new_category: "Kategori Baru",
  general: "Pengajuan Umum",
};

// ---------------- NOTIFICATIONS ----------------

approvalRoutes.get("/notifications", requireAuth, async (c) => {
  const user = c.get("user");
  const unreadOnly = c.req.query("unread_only") === "1";
  const requestedLimit = Number(c.req.query("limit") ?? 40);
  const limit = Number.isSafeInteger(requestedLimit)
    ? Math.min(Math.max(requestedLimit, 1), 100)
    : 40;

  const whereUnread = unreadOnly ? "AND n.read_at IS NULL" : "";

  const [listResult, countResult] = await Promise.all([
    c.env.DB.prepare(
      `SELECT n.id, n.recipient_user_id, n.recipient_role, n.branch_id, b.name AS branch_name,
              n.type, n.title, n.message, n.reference_type, n.reference_id, n.read_at, n.created_at
       FROM notifications n
       LEFT JOIN branches b ON b.id = n.branch_id
       WHERE (n.recipient_user_id = ? OR (n.recipient_user_id IS NULL AND n.recipient_role = ?))
         ${whereUnread}
       ORDER BY n.id DESC
       LIMIT ?`
    )
      .bind(user.sub, user.role, limit)
      .all(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt
       FROM notifications n
       WHERE (n.recipient_user_id = ? OR (n.recipient_user_id IS NULL AND n.recipient_role = ?))
         AND n.read_at IS NULL`
    )
      .bind(user.sub, user.role)
      .first<{ cnt: number }>(),
  ]);

  return c.json({
    notifications: listResult.results,
    unread_count: Number(countResult?.cnt ?? 0),
  });
});

approvalRoutes.post("/notifications/:id/read", requireAuth, async (c) => {
  const user = c.get("user");
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID notifikasi tidak valid." }, 400);

  const now = new Date().toISOString();
  const result = await c.env.DB.prepare(
    `UPDATE notifications
     SET read_at = ?
     WHERE id = ?
       AND read_at IS NULL
       AND (recipient_user_id = ? OR (recipient_user_id IS NULL AND recipient_role = ?))`
  )
    .bind(now, id, user.sub, user.role)
    .run();

  return c.json({ success: true, updated: result.meta.changes ?? 0 });
});

approvalRoutes.post("/notifications/read-all", requireAuth, async (c) => {
  const user = c.get("user");
  const now = new Date().toISOString();
  const result = await c.env.DB.prepare(
    `UPDATE notifications
     SET read_at = ?
     WHERE read_at IS NULL
       AND (recipient_user_id = ? OR (recipient_user_id IS NULL AND recipient_role = ?))`
  )
    .bind(now, user.sub, user.role)
    .run();

  return c.json({ success: true, updated: result.meta.changes ?? 0 });
});

// ---------------- APPROVALS ----------------

approvalRoutes.get("/approvals", requireAuth, async (c) => {
  const user = c.get("user");
  const ownerNormal = isOwnerNormal(user);
  const status = c.req.query("status");
  const requestType = c.req.query("request_type");
  const branchIdParam = c.req.query("branch_id");
  const requestedLimit = Number(c.req.query("limit") ?? 50);
  const limit = Number.isSafeInteger(requestedLimit)
    ? Math.min(Math.max(requestedLimit, 1), 200)
    : 50;

  const conditions: string[] = [];
  const binds: unknown[] = [];

  if (user.role === "kasir" || user.mode === "substitute") {
    conditions.push("a.requested_by = ?");
    binds.push(user.sub);
  } else if (branchIdParam) {
    const branchId = positiveId(branchIdParam);
    if (!branchId) return c.json({ error: "branch_id tidak valid." }, 400);
    conditions.push("a.branch_id = ?");
    binds.push(branchId);
  }

  if (status && status !== "all") {
    if (!ALLOWED_STATUSES.includes(status as (typeof ALLOWED_STATUSES)[number])) {
      return c.json({ error: "Status approval tidak valid." }, 400);
    }
    conditions.push("a.status = ?");
    binds.push(status);
  }

  if (requestType && requestType !== "all") {
    if (!ALLOWED_REQUEST_TYPES.includes(requestType as ApprovalRequestType)) {
      return c.json({ error: "Jenis pengajuan tidak valid." }, 400);
    }
    conditions.push("a.request_type = ?");
    binds.push(requestType);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const [rowsResult, pendingCountResult] = await Promise.all([
    c.env.DB.prepare(
      `SELECT a.id, a.request_type, a.status, a.branch_id, b.name AS branch_name,
              a.requested_by, a.requested_by_name, a.requested_by_username,
              a.title, a.summary, a.payload_json,
              a.decided_by, a.decided_by_name, a.decision_reason, a.decided_at,
              a.created_at, a.updated_at
       FROM approval_requests a
       LEFT JOIN branches b ON b.id = a.branch_id
       ${whereClause}
       ORDER BY CASE WHEN a.status = 'pending' THEN 0 ELSE 1 END, a.id DESC
       LIMIT ?`
    )
      .bind(...binds, limit)
      .all<{
        id: number;
        payload_json: string;
        [key: string]: unknown;
      }>(),
    ownerNormal
      ? c.env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM approval_requests WHERE status = 'pending'"
        ).first<{ cnt: number }>()
      : c.env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM approval_requests WHERE status = 'pending' AND requested_by = ?"
        )
          .bind(user.sub)
          .first<{ cnt: number }>(),
  ]);

  const approvals = rowsResult.results.map((row) => ({
    ...row,
    payload_json: sanitizePayloadJson(
      String(row.payload_json ?? "{}"),
      ownerNormal ? "owner" : "kasir"
    ),
  }));

  return c.json({
    approvals,
    pending_count: Number(pendingCountResult?.cnt ?? 0),
  });
});

approvalRoutes.post("/approvals", requireAuth, async (c) => {
  const user = c.get("user");
  const body = await c.req
    .json<{
      request_type?: string;
      title?: string;
      summary?: string;
      payload?: Record<string, unknown>;
      branch_id?: number | string;
    }>()
    .catch(() => null);

  if (!body || typeof body !== "object") {
    return c.json({ error: "Payload pengajuan tidak valid." }, 400);
  }

  const requestType = body.request_type as ApprovalRequestType | undefined;
  if (!requestType || !ALLOWED_REQUEST_TYPES.includes(requestType)) {
    return c.json({ error: "Jenis pengajuan tidak valid." }, 400);
  }

  // Tahap 3F1: approval stok melalui endpoint ini belum didukung.
  // Pembelian stok memakai endpoint /api/purchases; penyesuaian stok
  // belum memiliki applier domain.
  if (requestType === "stock_purchase" || requestType === "stock_adjustment") {
    return c.json(
      {
        error:
          "Pengajuan stok melalui approval umum belum didukung. Pembelian memakai menu Pembelian; penyesuaian stok memakai alur penyesuaian khusus.",
        code: "UNSUPPORTED_APPROVAL_TYPE",
      },
      400
    );
  }

  const isCatalogType =
    requestType === "price_change" || requestType === "new_product" || requestType === "new_category";

  // Owner normal tidak mengajukan approval katalog untuk dirinya sendiri;
  // owner mengelola produk/kategori/harga langsung melalui endpoint owner.
  if (isCatalogType && user.role === "owner" && user.mode === "normal") {
    return c.json(
      { error: "Owner normal mengelola katalog dan harga langsung, bukan melalui pengajuan approval.", code: "OWNER_DIRECT_CATALOG" },
      403
    );
  }

  // Branch context: kasir and owner substitute ALWAYS come from server session
  let branchId: number | null = null;
  if (user.role === "kasir" || user.mode === "substitute") {
    branchId = user.branch_id;
  } else {
    const headerBranch = positiveId(c.req.header("X-Branch-Id"));
    const bodyBranch = body.branch_id !== undefined ? positiveId(body.branch_id) : null;
    branchId = bodyBranch ?? headerBranch ?? null;
  }

  if (branchId !== null) {
    const branch = await c.env.DB.prepare(
      "SELECT id FROM branches WHERE id = ? AND is_active = 1"
    )
      .bind(branchId)
      .first();
    if (!branch) return c.json({ error: "Cabang tidak ditemukan atau tidak aktif." }, 404);
  }

  let title: string;
  let summary: string;
  let payloadJson: string;

  if (isCatalogType) {
    // Perubahan harga jual global hanya boleh diajukan dari cabang pusat.
    if (requestType === "price_change" && (user.role === "kasir" || user.mode === "substitute")) {
      if (!branchId) {
        return c.json({ error: "Cabang pusat tidak teridentifikasi dari sesi.", code: "PRICE_CENTRAL_ONLY" }, 403);
      }
      const central = await c.env.DB.prepare("SELECT is_primary FROM branches WHERE id = ?").bind(branchId).first<{ is_primary: number }>();
      if (!central || central.is_primary !== 1) {
        return c.json(
          { error: "Perubahan harga hanya dapat diajukan dari cabang pusat (Palasari Cibiru).", code: "PRICE_CENTRAL_ONLY" },
          403
        );
      }
    }

    const result = await validateCatalogSubmission(
      c.env.DB,
      requestType as CatalogRequestType,
      body.payload
    );
    if (!result.ok) {
      return c.json({ error: result.error, code: result.code, details: result.details }, result.status as 400 | 409);
    }
    title = result.title;
    summary = result.summary;
    payloadJson = JSON.stringify(result.payload);
  } else {
    title = typeof body.title === "string" ? body.title.trim() : "";
    summary = typeof body.summary === "string" ? body.summary.trim() : "";
    if (title.length < 3 || title.length > 160) {
      return c.json({ error: "Judul pengajuan harus 3 sampai 160 karakter." }, 400);
    }
    if (summary.length > 1000) {
      return c.json({ error: "Ringkasan maksimal 1000 karakter." }, 400);
    }
    const safePayloadObj =
      body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
        ? user.role === "kasir" || user.mode === "substitute"
          ? stripSensitiveFields(body.payload)
          : body.payload
        : {};
    payloadJson = JSON.stringify(safePayloadObj);
  }

  if (payloadJson.length > 10000) {
    return c.json({ error: "Detail pengajuan terlalu besar." }, 400);
  }

  const now = new Date().toISOString();
  const insertResult = await c.env.DB.prepare(
    `INSERT INTO approval_requests
     (request_type, status, branch_id, requested_by, requested_by_name,
      requested_by_username, title, summary, payload_json, created_at, updated_at)
     VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      requestType,
      branchId,
      user.sub,
      user.name,
      user.username,
      title,
      summary,
      payloadJson,
      now,
      now
    )
    .run();

  const requestId = Number(insertResult.meta.last_row_id);
  const label = TYPE_LABELS[requestType];

  await c.env.DB.batch([
    auditStatement(c.env.DB, user, "approval_requested", {
      targetUserId: user.sub,
      targetUsername: user.username,
      branchId,
      details: {
        approval_id: requestId,
        request_type: requestType,
        title,
      },
      createdAt: now,
    }),
    notificationStatement(c.env.DB, {
      recipientRole: "owner",
      branchId,
      type: "approval_requested",
      title: `Pengajuan baru: ${label}`,
      message: `${user.name} mengajukan "${title}".`,
      referenceType: "approval",
      referenceId: String(requestId),
      createdAt: now,
    }),
  ]);

  return c.json({ id: requestId, status: "pending" }, 201);
});

approvalRoutes.post("/approvals/:id/decide", requireAuth, requireOwner, async (c) => {
  const actor = c.get("user");
  if (!isOwnerNormal(actor)) {
    return c.json({ error: "Keputusan approval hanya untuk owner normal." }, 403);
  }
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID pengajuan tidak valid." }, 400);

  const body = await c.req
    .json<{ decision?: string; reason?: string }>()
    .catch(() => null);
  const decision = body?.decision;
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";

  if (decision !== "approved" && decision !== "rejected") {
    return c.json({ error: "Keputusan harus 'approved' atau 'rejected'." }, 400);
  }
  if (decision === "rejected" && reason.length < 3) {
    return c.json({ error: "Penolakan wajib menyertakan alasan minimal 3 karakter." }, 400);
  }
  if (reason.length > 500) {
    return c.json({ error: "Alasan maksimal 500 karakter." }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, request_type, status, branch_id, requested_by, requested_by_name,
            requested_by_username, title, payload_json
     FROM approval_requests
     WHERE id = ?`
  )
    .bind(id)
    .first<{
      id: number;
      request_type: ApprovalRequestType;
      status: string;
      branch_id: number | null;
      requested_by: number;
      requested_by_name: string;
      requested_by_username: string;
      title: string;
      payload_json: string;
    }>();

  if (!existing) return c.json({ error: "Pengajuan tidak ditemukan." }, 404);
  if (existing.status !== "pending") {
    return c.json({ error: `Pengajuan sudah berstatus '${existing.status}'.` }, 409);
  }

  const now = new Date().toISOString();

  // ---------- Tahap 3F1: applier domain approval harga/katalog ----------
  if (
    decision === "approved" &&
    (existing.request_type === "price_change" ||
      existing.request_type === "new_product" ||
      existing.request_type === "new_category")
  ) {
    const catalogType = existing.request_type as CatalogRequestType;
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(existing.payload_json || "{}") as Record<string, unknown>;
    } catch {
      payload = {};
    }

    // 1) Deteksi konflik sebelum penulisan apa pun. Jika konflik, approval
    //    tetap pending dan tidak ada perubahan domain.
    const conflict = await detectDecisionConflict(c.env.DB, catalogType, payload);
    if (conflict) {
      return c.json({ error: conflict.error, code: conflict.code, details: conflict.details }, 409);
    }

    // 2) Klaim status + terapkan domain dalam satu batch atomik. Semua write
    //    domain dikondisikan pada approval approved oleh aktor ini, sehingga
    //    decide konkurren tidak menerapkan domain dua kali.
    const claim = c.env.DB.prepare(
      `UPDATE approval_requests
       SET status = 'approved', decided_by = ?, decided_by_name = ?,
           decision_reason = ?, decided_at = ?, updated_at = ?
       WHERE id = ? AND status = 'pending'`
    ).bind(actor.sub, actor.name, reason || null, now, now, id);

    const domainStatements = catalogDomainStatements(c.env.DB, catalogType, payload, id, actor.sub, now);
    const batchResults = await c.env.DB.batch([claim, ...domainStatements]);

    if ((batchResults[0]?.meta.changes ?? 0) !== 1) {
      return c.json({ error: "Pengajuan sudah diproses oleh sesi lain." }, 409);
    }

    // 3) Ambil ID hasil untuk respons dan audit domain.
    let applied: Record<string, unknown> = {};
    let domainAction = "catalog_approved";
    const domainDetails: Record<string, unknown> = { approval_id: id };

    if (catalogType === "price_change") {
      const items = Array.isArray(payload.items) ? payload.items : [];
      applied = { items };
      domainAction = "catalog_price_approved";
      domainDetails.items = items;
    } else if (catalogType === "new_category") {
      const name = String(payload.name ?? "");
      const row = await c.env.DB.prepare("SELECT id FROM categories WHERE LOWER(name) = LOWER(?) ORDER BY id DESC LIMIT 1").bind(name).first<{ id: number }>();
      applied = { category_id: row?.id ?? null, name };
      domainAction = "catalog_category_created";
      domainDetails.category_id = row?.id ?? null;
      domainDetails.name = name;
    } else {
      const sku = String(payload.sku ?? "");
      const row = await c.env.DB.prepare("SELECT id FROM products WHERE UPPER(sku) = UPPER(?) LIMIT 1").bind(sku).first<{ id: number }>();
      applied = { product_id: row?.id ?? null, sku };
      domainAction = "catalog_product_created";
      domainDetails.product_id = row?.id ?? null;
      domainDetails.sku = sku;
    }

    const typeLabel = TYPE_LABELS[existing.request_type];
    await c.env.DB.batch([
      auditStatement(c.env.DB, actor, "approval_approved", {
        targetUserId: existing.requested_by,
        targetUsername: existing.requested_by_username,
        branchId: existing.branch_id,
        details: { approval_id: id, request_type: existing.request_type, title: existing.title, applied },
        createdAt: now,
      }),
      auditStatement(c.env.DB, actor, domainAction, {
        targetUserId: existing.requested_by,
        targetUsername: existing.requested_by_username,
        branchId: existing.branch_id,
        details: domainDetails,
        createdAt: now,
      }),
      notificationStatement(c.env.DB, {
        recipientUserId: existing.requested_by,
        recipientRole: "kasir",
        branchId: existing.branch_id,
        type: "approval_approved",
        title: `${typeLabel} Disetujui`,
        message: `"${existing.title}" telah disetujui oleh ${actor.name} dan perubahan katalog sudah diterapkan.`,
        referenceType: "approval",
        referenceId: String(id),
        createdAt: now,
      }),
    ]);

    return c.json({ success: true, id, status: "approved", applied });
  }

  // Atomic status guard prevents double-approve/double-reject race conditions
  const updateResult = await c.env.DB.prepare(
    `UPDATE approval_requests
     SET status = ?, decided_by = ?, decided_by_name = ?,
         decision_reason = ?, decided_at = ?, updated_at = ?
     WHERE id = ? AND status = 'pending'`
  )
    .bind(decision, actor.sub, actor.name, reason || null, now, now, id)
    .run();

  if ((updateResult.meta.changes ?? 0) !== 1) {
    return c.json({ error: "Pengajuan sudah diproses oleh sesi lain." }, 409);
  }

  const action = decision === "approved" ? "approval_approved" : "approval_rejected";
  const decisionLabel = decision === "approved" ? "Disetujui" : "Ditolak";
  const typeLabel = TYPE_LABELS[existing.request_type];

  await c.env.DB.batch([
    auditStatement(c.env.DB, actor, action, {
      targetUserId: existing.requested_by,
      targetUsername: existing.requested_by_username,
      branchId: existing.branch_id,
      details: {
        approval_id: id,
        request_type: existing.request_type,
        title: existing.title,
        reason: reason || null,
      },
      createdAt: now,
    }),
    notificationStatement(c.env.DB, {
      recipientUserId: existing.requested_by,
      recipientRole: "kasir",
      branchId: existing.branch_id,
      type: action,
      title: `${typeLabel} ${decisionLabel}`,
      message:
        decision === "rejected"
          ? `"${existing.title}" ditolak oleh ${actor.name}. Alasan: ${reason}`
          : `"${existing.title}" telah disetujui oleh ${actor.name}.${reason ? ` Catatan: ${reason}` : ""}`,
      referenceType: "approval",
      referenceId: String(id),
      createdAt: now,
    }),
  ]);

  return c.json({ success: true, id, status: decision });
});

approvalRoutes.post("/approvals/:id/cancel", requireAuth, async (c) => {
  const actor = c.get("user");
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID pengajuan tidak valid." }, 400);

  const existing = await c.env.DB.prepare(
    `SELECT id, request_type, status, branch_id, requested_by, title
     FROM approval_requests
     WHERE id = ?`
  )
    .bind(id)
    .first<{
      id: number;
      request_type: ApprovalRequestType;
      status: string;
      branch_id: number | null;
      requested_by: number;
      title: string;
    }>();

  if (!existing) return c.json({ error: "Pengajuan tidak ditemukan." }, 404);
  if (existing.requested_by !== actor.sub) {
    return c.json({ error: "Hanya pengaju yang dapat membatalkan pengajuan ini." }, 403);
  }
  if (existing.status !== "pending") {
    return c.json({ error: `Pengajuan sudah berstatus '${existing.status}'.` }, 409);
  }

  const now = new Date().toISOString();
  const updateResult = await c.env.DB.prepare(
    `UPDATE approval_requests
     SET status = 'cancelled', decided_at = ?, updated_at = ?
     WHERE id = ? AND requested_by = ? AND status = 'pending'`
  )
    .bind(now, now, id, actor.sub)
    .run();

  if ((updateResult.meta.changes ?? 0) !== 1) {
    return c.json({ error: "Pengajuan tidak lagi dapat dibatalkan." }, 409);
  }

  await c.env.DB.batch([
    auditStatement(c.env.DB, actor, "approval_cancelled", {
      targetUserId: actor.sub,
      targetUsername: actor.username,
      branchId: existing.branch_id,
      details: {
        approval_id: id,
        request_type: existing.request_type,
        title: existing.title,
      },
      createdAt: now,
    }),
    notificationStatement(c.env.DB, {
      recipientRole: "owner",
      branchId: existing.branch_id,
      type: "approval_cancelled",
      title: "Pengajuan dibatalkan",
      message: `${actor.name} membatalkan pengajuan "${existing.title}".`,
      referenceType: "approval",
      referenceId: String(id),
      createdAt: now,
    }),
  ]);

  return c.json({ success: true, id, status: "cancelled" });
});
