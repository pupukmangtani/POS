import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import { jakartaDateKey, verifyJwt, type TokenPayload } from "../lib/auth";
import {
  closeAttendanceSessionAcrossDays,
  closeAttendanceSessionNow,
  touchSessionActivity,
  wibDateKeyFromIso,
  type CheckoutSource,
} from "../lib/attendance";

export interface AppBindings {
  DB: D1Database;
  APP_TIMEZONE?: string;
  STORE_NAME?: string;
  JWT_SECRET?: string;
}

export interface AppEnv {
  Bindings: AppBindings;
  Variables: {
    user: TokenPayload;
    branchId: number;
  };
}

export function getJwtSecret(env: AppBindings): string {
  return env.JWT_SECRET || "mangtani-pos-dev-secret-2026";
}

interface EndSessionOptions {
  attendance?: "now" | "across_days";
  checkoutSource?: CheckoutSource | null;
  auditReason?: string;
  lastActivityAt?: string | null;
  startedAt?: string | null;
}

async function endSession(
  c: Context<AppEnv>,
  user: TokenPayload,
  reason: string,
  options: EndSessionOptions = {}
) {
  const endedAt = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE auth_sessions SET ended_at = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL"
    ).bind(endedAt, reason, user.session_id),
    c.env.DB.prepare(
      `INSERT INTO audit_logs
       (actor_user_id, actor_username, actor_role, action, target_user_id,
        target_username, branch_id, session_id, details_json, created_at)
       VALUES (?, ?, ?, 'session_access_revoked', ?, ?, ?, ?, ?, ?)`
    ).bind(
      user.sub,
      user.username,
      user.role,
      user.sub,
      user.username,
      user.branch_id,
      user.session_id,
      JSON.stringify({ reason: options.auditReason ?? reason }),
      endedAt
    ),
  ]);

  if (options.attendance === "across_days") {
    await closeAttendanceSessionAcrossDays(c.env.DB, {
      authSessionId: user.session_id,
      lastActivityAt: options.lastActivityAt ?? null,
      startedAt: options.startedAt ?? endedAt,
      endedAt,
      endReason: reason,
      actor: user,
      targetUserId: user.sub,
      targetUsername: user.username,
      auditSessionId: user.session_id,
    });
    return;
  }

  await closeAttendanceSessionNow(c.env.DB, {
    authSessionId: user.session_id,
    endedAt,
    endReason: reason,
    checkoutSource: options.checkoutSource ?? null,
    needsReview: false,
    actor: user,
    targetUserId: user.sub,
    targetUsername: user.username,
    auditSessionId: user.session_id,
  });
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return c.json({ error: "Sesi berakhir, silakan login ulang." }, 401);
  }
  const token = authHeader.slice(7).trim();
  const payload = await verifyJwt(token, getJwtSecret(c.env));
  if (!payload?.session_id) {
    const expiredPayload = await verifyJwt(token, getJwtSecret(c.env), {
      allowExpired: true,
    });
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (expiredPayload?.session_id && expiredPayload.exp < nowSeconds) {
      const stale = await c.env.DB.prepare(
        `SELECT s.id, s.user_id, s.branch_id, s.mode, s.valid_for_date,
                s.started_at, s.last_activity_at, u.username, u.role
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.id = ? AND s.ended_at IS NULL`
      )
        .bind(expiredPayload.session_id)
        .first<{
          id: string;
          user_id: number;
          branch_id: number | null;
          mode: TokenPayload["mode"];
          valid_for_date: string | null;
          started_at: string;
          last_activity_at: string | null;
          username: string;
          role: TokenPayload["role"];
        }>();
      if (stale) {
        const staleUser: TokenPayload = {
          ...expiredPayload,
          sub: stale.user_id,
          username: stale.username,
          role: stale.role,
          branch_id: stale.branch_id,
          mode: stale.mode,
          valid_for_date: stale.valid_for_date,
          session_id: stale.id,
        };
        await endSession(c, staleUser, "token_expired", {
          attendance: "across_days",
          lastActivityAt: stale.last_activity_at,
          startedAt: stale.started_at,
          auditReason: "token_expired",
        });
      }
    }
    return c.json({ error: "Token tidak valid atau kedaluwarsa." }, 401);
  }

  const session = await c.env.DB.prepare(
    `SELECT s.id, s.user_id, s.branch_id, s.mode, s.valid_for_date,
            s.started_at, s.last_activity_at,
            u.username, u.role, u.is_active
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.ended_at IS NULL`
  )
    .bind(payload.session_id)
    .first<{
      id: string;
      user_id: number;
      branch_id: number | null;
      mode: TokenPayload["mode"];
      valid_for_date: string | null;
      started_at: string;
      last_activity_at: string | null;
      username: string;
      role: TokenPayload["role"];
      is_active: number;
    }>();

  if (
    !session ||
    session.is_active !== 1 ||
    session.user_id !== payload.sub ||
    session.username !== payload.username ||
    session.role !== payload.role ||
    session.branch_id !== payload.branch_id ||
    session.mode !== payload.mode ||
    session.valid_for_date !== payload.valid_for_date
  ) {
    return c.json({ error: "Sesi tidak aktif atau akun tidak lagi tersedia." }, 401);
  }

  const today = jakartaDateKey();
  if (session.valid_for_date && session.valid_for_date !== today) {
    await endSession(c, payload, "date_expired", {
      attendance: "across_days",
      lastActivityAt: session.last_activity_at,
      startedAt: session.started_at,
      auditReason: "date_expired",
    });
    return c.json({ error: "Masa penugasan sesi sudah berakhir." }, 401);
  }

  if (
    session.mode === "cashier" &&
    wibDateKeyFromIso(session.started_at) !== today
  ) {
    await endSession(c, payload, "date_expired", {
      attendance: "across_days",
      lastActivityAt: session.last_activity_at,
      startedAt: session.started_at,
      auditReason: "session_day_expired",
    });
    return c.json(
      { error: "Sesi hari sebelumnya sudah berakhir, silakan login ulang." },
      401
    );
  }

  if (payload.role === "kasir" && payload.branch_id) {
    const absence = await c.env.DB.prepare(
      `SELECT id FROM cashier_absences
       WHERE user_id = ? AND absence_date = ? AND cancelled_at IS NULL`
    )
      .bind(payload.sub, today)
      .first();
    if (absence) {
      await endSession(c, payload, "cashier_absent", {
        checkoutSource: "owner_correction",
        auditReason: "cashier_absent",
      });
      return c.json({ error: "Akun kasir ditandai tidak hadir hari ini." }, 403);
    }

    const permission = await c.env.DB.prepare(
      `SELECT 1 AS allowed
       FROM user_branch_permissions
       WHERE user_id = ? AND branch_id = ?
       UNION ALL
       SELECT 1 AS allowed
       FROM substitute_assignments sa
       JOIN cashier_absences a ON a.id = sa.absence_id
       WHERE sa.replacement_user_id = ? AND sa.branch_id = ? AND sa.work_date = ?
         AND sa.cancelled_at IS NULL AND a.cancelled_at IS NULL
       LIMIT 1`
    )
      .bind(payload.sub, payload.branch_id, payload.sub, payload.branch_id, today)
      .first();
    if (!permission) {
      await endSession(c, payload, "branch_permission_revoked", {
        auditReason: "branch_permission_revoked",
      });
      return c.json({ error: "Izin cabang untuk sesi ini sudah tidak aktif." }, 403);
    }
  }

  if (payload.role === "owner" && payload.mode === "substitute" && payload.branch_id) {
    const assignment = await c.env.DB.prepare(
      `SELECT 1
       FROM cashier_absences a
       JOIN users absent_user ON absent_user.id = a.user_id
       JOIN user_branch_permissions p ON p.user_id = a.user_id
       WHERE p.branch_id = ? AND a.absence_date = ?
         AND a.cancelled_at IS NULL AND absent_user.is_active = 1`
    )
      .bind(payload.branch_id, today)
      .first();
    if (!assignment) {
      await endSession(c, payload, "substitution_ended", {
        auditReason: "substitution_ended",
      });
      return c.json({ error: "Tidak ada penugasan pengganti aktif untuk cabang hari ini." }, 403);
    }
  }

  if (c.req.path !== "/api/attendance/heartbeat") {
    await touchSessionActivity(
      c.env.DB,
      payload.session_id,
      session.last_activity_at
    );
  }

  c.set("user", payload);
  await next();
});

export const requireOwner = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get("user");
  if (!user || user.role !== "owner" || user.mode !== "normal") {
    return c.json({ error: "Akses ditolak. Fitur ini khusus Owner." }, 403);
  }
  await next();
});

export const requireBranch = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get("user");
  let branchId: number;

  if (user.role === "kasir") {
    if (user.mode !== "cashier" || !user.branch_id) {
      return c.json({ error: "Akun kasir belum ditugaskan ke cabang aktif." }, 403);
    }
    branchId = user.branch_id;
  } else if (user.mode === "substitute") {
    if (!user.branch_id) {
      return c.json({ error: "Sesi pengganti tidak memiliki cabang." }, 403);
    }
    branchId = user.branch_id;
  } else {
    const requestedId = Number(c.req.header("X-Branch-Id"));
    if (!Number.isSafeInteger(requestedId) || requestedId <= 0) {
      return c.json({ error: "Pilih cabang terlebih dahulu." }, 400);
    }

    const branch = await c.env.DB.prepare(
      "SELECT id FROM branches WHERE id = ? AND is_active = 1"
    )
      .bind(requestedId)
      .first<{ id: number }>();
    if (!branch) return c.json({ error: "Cabang tidak ditemukan atau tidak aktif." }, 404);
    branchId = branch.id;
  }

  if (user.role === "kasir" || user.mode === "substitute") {
    const branch = await c.env.DB.prepare(
      "SELECT id FROM branches WHERE id = ? AND is_active = 1"
    )
      .bind(branchId)
      .first<{ id: number }>();
    if (!branch) return c.json({ error: "Cabang tidak ditemukan atau tidak aktif." }, 404);
  }

  c.set("branchId", branchId);
  await next();
});
