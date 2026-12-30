import { Hono } from "hono";
import type { Context } from "hono";
import {
  AUTH_SESSION_TTL_SECONDS,
  hashPassword,
  jakartaDateKey,
  signJwt,
  verifyPassword,
  type TokenPayload,
} from "../lib/auth";
import {
  applyAttendanceStatus,
  attendanceAuditStatement,
  closeAttendanceSessionAcrossDays,
  closeAttendanceSessionNow,
  openAttendanceSegment,
  wibDateKeyFromIso,
} from "../lib/attendance";
import { getJwtSecret, requireAuth, requireOwner, type AppEnv } from "../middleware/auth";

export const authRoutes = new Hono<AppEnv>();

type AuditActor = Pick<TokenPayload, "sub" | "username" | "role">;
type AuthUser = {
  id: number;
  name: string;
  username: string;
  password_hash: string;
  role: "owner" | "kasir";
  is_active: number;
  branch_id: number | null;
};
type BranchOption = {
  id: number;
  name: string;
  address: string;
  phone: string;
  is_primary: number;
  source: "permanent" | "substitute";
};

function auditStatement(
  c: Context<AppEnv>,
  actor: AuditActor,
  action: string,
  options: {
    targetUserId?: number | null;
    targetUsername?: string | null;
    branchId?: number | null;
    sessionId?: string | null;
    details?: Record<string, unknown>;
  } = {}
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
    options.targetUserId ?? null,
    options.targetUsername ?? null,
    options.branchId ?? null,
    options.sessionId ?? null,
    JSON.stringify(options.details ?? {}),
    new Date().toISOString()
  );
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && /unique constraint|constraint failed/i.test(error.message);
}

function positiveId(value: string | number): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function createSession(
  c: Context<AppEnv>,
  user: Pick<AuthUser, "id" | "name" | "username" | "role">,
  branchId: number | null,
  mode: TokenPayload["mode"],
  validForDate: string | null
): Promise<{ token: string; sessionId: string; startedAt: string } | null> {
  const sessionId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const claims = {
    sub: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    session_id: sessionId,
    branch_id: branchId,
    mode,
    valid_for_date: validForDate,
  };
  const token = await signJwt(claims, getJwtSecret(c.env));

  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO auth_sessions
         (id, user_id, branch_id, mode, valid_for_date, started_at, last_activity_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(sessionId, user.id, branchId, mode, validForDate, startedAt, startedAt),
      auditStatement(
        c,
        { sub: user.id, username: user.username, role: user.role },
        "login",
        {
          targetUserId: user.id,
          targetUsername: user.username,
          branchId,
          sessionId,
          details: { mode, valid_for_date: validForDate },
        }
      ),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) return null;
    throw error;
  }

  return { token, sessionId, startedAt };
}

async function expireStaleSessions(c: Context<AppEnv>, today: string): Promise<void> {
  const expiredBefore = new Date(
    Date.now() - AUTH_SESSION_TTL_SECONDS * 1000
  ).toISOString();
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.user_id, s.branch_id, s.mode, s.valid_for_date,
            s.started_at, s.last_activity_at, u.username, u.role
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.ended_at IS NULL`
  ).all<{
    id: string;
    user_id: number;
    branch_id: number | null;
    mode: TokenPayload["mode"];
    valid_for_date: string | null;
    started_at: string;
    last_activity_at: string | null;
    username: string;
    role: "owner" | "kasir";
  }>();
  if (results.length === 0) return;

  const endedAt = new Date().toISOString();
  for (const session of results) {
    let reason: "date_expired" | "token_expired" | null = null;
    if (session.valid_for_date && session.valid_for_date !== today) {
      reason = "date_expired";
    } else if (
      session.mode === "cashier" &&
      wibDateKeyFromIso(session.started_at) !== today
    ) {
      reason = "date_expired";
    } else if (session.started_at <= expiredBefore) {
      reason = "token_expired";
    }
    if (!reason) continue;

    const actor = {
      sub: session.user_id,
      username: session.username,
      role: session.role,
      session_id: session.id,
    };
    await closeAttendanceSessionAcrossDays(c.env.DB, {
      authSessionId: session.id,
      lastActivityAt: session.last_activity_at,
      startedAt: session.started_at,
      endedAt,
      endReason: reason,
      actor,
      targetUserId: session.user_id,
      targetUsername: session.username,
      auditSessionId: session.id,
    });
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE auth_sessions
         SET ended_at = ?, end_reason = ?
         WHERE id = ? AND ended_at IS NULL`
      ).bind(endedAt, reason, session.id),
      auditStatement(c, actor, "session_expired", {
        targetUserId: session.user_id,
        targetUsername: session.username,
        branchId: session.branch_id,
        sessionId: session.id,
        details: { reason },
      }),
    ]);
  }
}

authRoutes.get("/substitute-branches", async (c) => {
  const today = jakartaDateKey();
  const { results } = await c.env.DB.prepare(
    `SELECT DISTINCT b.id, b.name, b.address, b.phone, b.is_primary
     FROM branches b
     JOIN user_branch_permissions p ON p.branch_id = b.id
     JOIN cashier_absences a ON a.user_id = p.user_id
     JOIN users u ON u.id = a.user_id
     WHERE b.is_active = 1
       AND a.absence_date = ?
       AND a.cancelled_at IS NULL
       AND u.is_active = 1
       AND u.role = 'kasir'
     ORDER BY b.is_primary DESC, b.name ASC`
  )
    .bind(today)
    .all<BranchOption>();
  return c.json({ branches: results });
});

authRoutes.post("/login", async (c) => {
  const body = await c.req
    .json<{
      username?: string;
      password?: string;
      branch_id?: number | string | null;
      mode?: string;
    }>()
    .catch(() => null);
  const username =
    typeof body?.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";

  if (!username || !password) {
    return c.json({ error: "Username dan password wajib diisi." }, 400);
  }

  const user = await c.env.DB.prepare(
    "SELECT id, name, username, password_hash, role, is_active, branch_id FROM users WHERE LOWER(username) = ?"
  )
    .bind(username)
    .first<{
      id: number;
      name: string;
      username: string;
      password_hash: string;
      role: "owner" | "kasir";
      is_active: number;
      branch_id: number | null;
    }>();

  if (!user || user.is_active !== 1) {
    return c.json({ error: "Username tidak ditemukan atau akun nonaktif." }, 401);
  }
  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    return c.json({ error: "Password salah." }, 401);
  }
  const loginDate = jakartaDateKey();
  await expireStaleSessions(c, loginDate);

  const branchWasProvided =
    body?.branch_id !== undefined &&
    body.branch_id !== null &&
    !(typeof body.branch_id === "string" && body.branch_id.trim() === "");
  let requestedBranchId: number | null = null;
  if (branchWasProvided) {
    const rawBranchId = body?.branch_id;
    if (typeof rawBranchId !== "number" && typeof rawBranchId !== "string") {
      return c.json({ error: "ID cabang tidak valid." }, 400);
    }
    requestedBranchId = positiveId(rawBranchId);
    if (!requestedBranchId) return c.json({ error: "ID cabang tidak valid." }, 400);
  }

  if (user.role === "kasir") {
    if (body?.mode && body.mode !== "normal" && body.mode !== "cashier") {
      return c.json({ error: "Mode login tidak valid untuk kasir." }, 400);
    }

    const today = loginDate;
    const absence = await c.env.DB.prepare(
      `SELECT id FROM cashier_absences
       WHERE user_id = ? AND absence_date = ? AND cancelled_at IS NULL`
    )
      .bind(user.id, today)
      .first();
    if (absence) {
      return c.json({ error: "Akun kasir ditandai tidak hadir hari ini." }, 403);
    }

    const available = await c.env.DB.prepare(
      `SELECT b.id, b.name, b.address, b.phone, p.is_primary, 'permanent' AS source
       FROM user_branch_permissions p
       JOIN branches b ON b.id = p.branch_id
       WHERE p.user_id = ? AND b.is_active = 1
       UNION ALL
       SELECT b.id, b.name, b.address, b.phone, 0 AS is_primary, 'substitute' AS source
       FROM substitute_assignments sa
       JOIN cashier_absences a ON a.id = sa.absence_id
       JOIN branches b ON b.id = sa.branch_id
       WHERE sa.replacement_user_id = ? AND sa.work_date = ?
         AND sa.cancelled_at IS NULL AND a.cancelled_at IS NULL AND b.is_active = 1`
    )
      .bind(user.id, user.id, today)
      .all<BranchOption>();

    const branchesById = new Map<number, BranchOption>();
    for (const option of available.results) {
      const existing = branchesById.get(option.id);
      if (!existing || option.is_primary === 1) branchesById.set(option.id, option);
    }
    const branches = [...branchesById.values()];
    if (branches.length === 0) {
      return c.json({ error: "Akun kasir belum memiliki izin ke cabang aktif." }, 403);
    }

    let branchId = requestedBranchId;
    if (branchId === null) {
      const primary = branches.find(
        (option) => option.source === "permanent" && option.is_primary === 1
      );
      if (primary) {
        branchId = primary.id;
      } else if (branches.length === 1) {
        branchId = branches[0].id;
      } else {
        return c.json(
          {
            error: "Pilih cabang untuk melanjutkan login.",
            code: "BRANCH_SELECTION_REQUIRED",
            requires_branch_selection: true,
            branches,
          },
          409
        );
      }
    }

    const selectedBranch = branches.find((option) => option.id === branchId);
    if (!selectedBranch) {
      return c.json(
        {
          error: "Kasir tidak memiliki izin ke cabang tersebut.",
          code: "BRANCH_NOT_ALLOWED",
          branches,
        },
        403
      );
    }

    const mode = "cashier" as const;
    const validForDate =
      selectedBranch.source === "substitute" &&
      !(await c.env.DB.prepare(
        "SELECT 1 FROM user_branch_permissions WHERE user_id = ? AND branch_id = ?"
      )
        .bind(user.id, branchId)
        .first())
        ? today
        : null;
    const session = await createSession(c, user, branchId, mode, validForDate);
    if (!session) {
      return c.json(
        {
          error: "Akun atau cabang sudah memiliki sesi aktif.",
          code: "SESSION_ALREADY_ACTIVE",
        },
        409
      );
    }
    try {
      await openAttendanceSegment(c.env.DB, {
        authSessionId: session.sessionId,
        userId: user.id,
        branchId,
        mode: "cashier",
        startedAt: session.startedAt,
      });
    } catch (error) {
      await c.env.DB.prepare(
        `UPDATE auth_sessions
         SET ended_at = ?, end_reason = 'attendance_setup_failed'
         WHERE id = ? AND ended_at IS NULL`
      )
        .bind(new Date().toISOString(), session.sessionId)
        .run();
      throw error;
    }

    return c.json({
      token: session.token,
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        role: user.role,
        branch_id: branchId,
        mode,
        session_id: session.sessionId,
      },
    });
  }

  const requestedMode = body?.mode ?? "normal";
  if (requestedMode !== "normal" && requestedMode !== "substitute") {
    return c.json({ error: "Mode login tidak valid untuk owner." }, 400);
  }

  let ownerBranchId: number | null = null;
  let validForDate: string | null = null;
  if (requestedMode === "substitute") {
    if (!requestedBranchId) {
      return c.json({ error: "Cabang wajib dipilih untuk Mode Pengganti." }, 400);
    }
    const today = loginDate;
    const branch = await c.env.DB.prepare(
      "SELECT id FROM branches WHERE id = ? AND is_active = 1"
    )
      .bind(requestedBranchId)
      .first();
    if (!branch) return c.json({ error: "Cabang tidak ditemukan atau tidak aktif." }, 404);

    const absentCashier = await c.env.DB.prepare(
      `SELECT 1
       FROM cashier_absences a
       JOIN users absent_user ON absent_user.id = a.user_id
       JOIN user_branch_permissions p ON p.user_id = a.user_id
       WHERE p.branch_id = ? AND a.absence_date = ?
         AND a.cancelled_at IS NULL AND absent_user.is_active = 1`
    )
      .bind(requestedBranchId, today)
      .first();
    if (!absentCashier) {
      return c.json(
        { error: "Tidak ada kasir yang ditandai tidak hadir untuk cabang hari ini." },
        403
      );
    }
    ownerBranchId = requestedBranchId;
    validForDate = today;
  } else if (requestedBranchId !== null) {
    return c.json({ error: "Pilih Mode Pengganti untuk login dengan cabang." }, 400);
  }

  const mode = requestedMode;
  const session = await createSession(c, user, ownerBranchId, mode, validForDate);
  if (!session) {
    return c.json(
      {
        error: "Akun atau cabang sudah memiliki sesi aktif.",
        code: "SESSION_ALREADY_ACTIVE",
      },
      409
    );
  }
  if (mode === "substitute") {
    try {
      await openAttendanceSegment(c.env.DB, {
        authSessionId: session.sessionId,
        userId: user.id,
        branchId: ownerBranchId,
        mode: "owner_substitute",
        startedAt: session.startedAt,
      });
    } catch (error) {
      await c.env.DB.prepare(
        `UPDATE auth_sessions
         SET ended_at = ?, end_reason = 'attendance_setup_failed'
         WHERE id = ? AND ended_at IS NULL`
      )
        .bind(new Date().toISOString(), session.sessionId)
        .run();
      throw error;
    }
  }

  return c.json({
    token: session.token,
    user: {
      id: user.id,
      name: user.name,
      username: user.username,
      role: user.role,
      branch_id: ownerBranchId,
      mode,
      session_id: session.sessionId,
    },
  });
});

authRoutes.get("/me", requireAuth, async (c) => {
  const user = c.get("user");
  return c.json({
    user: {
      id: user.sub,
      name: user.name,
      username: user.username,
      role: user.role,
      branch_id: user.branch_id,
      mode: user.mode,
      session_id: user.session_id,
    },
  });
});

authRoutes.post("/logout", requireAuth, async (c) => {
  const user = c.get("user");
  const endedAt = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE auth_sessions SET ended_at = ?, ended_by = ?, end_reason = 'logout' WHERE id = ? AND ended_at IS NULL"
    ).bind(endedAt, user.sub, user.session_id),
    auditStatement(c, user, "logout", {
      targetUserId: user.sub,
      targetUsername: user.username,
      branchId: user.branch_id,
      sessionId: user.session_id,
    }),
  ]);
  await closeAttendanceSessionNow(c.env.DB, {
    authSessionId: user.session_id,
    endedAt,
    endReason: "logout",
    checkoutSource: "logout",
    needsReview: false,
    actor: user,
    targetUserId: user.sub,
    targetUsername: user.username,
    auditSessionId: user.session_id,
  });
  return c.json({ success: true });
});

authRoutes.get("/sessions", requireAuth, requireOwner, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.user_id, u.name, u.username, u.role, s.branch_id, b.name AS branch_name,
            s.mode, s.valid_for_date, s.started_at
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN branches b ON b.id = s.branch_id
     WHERE s.ended_at IS NULL
     ORDER BY s.started_at DESC`
  ).all();
  return c.json({ sessions: results });
});

authRoutes.delete("/sessions/:id", requireAuth, requireOwner, async (c) => {
  const sessionId = c.req.param("id");
  const session = await c.env.DB.prepare(
    `SELECT s.id, s.user_id, s.branch_id, u.username
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.ended_at IS NULL`
  )
    .bind(sessionId)
    .first<{
      id: string;
      user_id: number;
      branch_id: number | null;
      username: string;
    }>();
  if (!session) return c.json({ error: "Sesi aktif tidak ditemukan." }, 404);

  const actor = c.get("user");
  const endedAt = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE auth_sessions SET ended_at = ?, ended_by = ?, end_reason = 'force_logout' WHERE id = ? AND ended_at IS NULL"
    ).bind(endedAt, actor.sub, sessionId),
    auditStatement(c, actor, "force_logout", {
      targetUserId: session.user_id,
      targetUsername: session.username,
      branchId: session.branch_id,
      sessionId,
    }),
    c.env.DB.prepare(
      `INSERT INTO notifications
       (recipient_user_id, recipient_role, branch_id, type, title, message,
        reference_type, reference_id, created_at)
       VALUES (NULL, 'owner', ?, 'force_logout', 'Force logout sesi', ?, 'session', ?, ?)`
    ).bind(
      session.branch_id,
      `${actor.name} memaksa logout akun ${session.username}.`,
      sessionId,
      endedAt
    ),
  ]);
  await closeAttendanceSessionNow(c.env.DB, {
    authSessionId: session.id,
    endedAt,
    endReason: "force_logout",
    checkoutSource: "force_logout",
    needsReview: false,
    actor,
    targetUserId: session.user_id,
    targetUsername: session.username,
    auditSessionId: session.id,
  });
  return c.json({ success: true });
});

authRoutes.get("/users/:id/branch-permissions", requireAuth, requireOwner, async (c) => {
  const userId = positiveId(c.req.param("id"));
  if (!userId) return c.json({ error: "ID pengguna tidak valid." }, 400);
  const target = await c.env.DB.prepare("SELECT id, role FROM users WHERE id = ?")
    .bind(userId)
    .first<{ id: number; role: "owner" | "kasir" }>();
  if (!target) return c.json({ error: "Akun tidak ditemukan." }, 404);
  if (target.role !== "kasir") {
    return c.json({ error: "Izin banyak cabang hanya berlaku untuk kasir." }, 400);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT p.branch_id, b.name, b.address, b.phone, p.is_primary
     FROM user_branch_permissions p
     JOIN branches b ON b.id = p.branch_id
     WHERE p.user_id = ?
     ORDER BY p.is_primary DESC, b.name ASC`
  )
    .bind(userId)
    .all();
  return c.json({ permissions: results });
});

authRoutes.put("/users/:id/branch-permissions", requireAuth, requireOwner, async (c) => {
  const userId = positiveId(c.req.param("id"));
  if (!userId) return c.json({ error: "ID pengguna tidak valid." }, 400);
  const body = await c.req
    .json<{ permissions?: Array<{ branch_id?: number | string; is_primary?: boolean }> }>()
    .catch(() => null);
  const permissions = body?.permissions;
  if (!Array.isArray(permissions) || permissions.length === 0 || permissions.length > 100) {
    return c.json({ error: "Izin cabang harus berjumlah 1 sampai 100." }, 400);
  }

  const branchIds: number[] = [];
  let primaryBranchId: number | null = null;
  for (const permission of permissions) {
    if (!permission || typeof permission !== "object") {
      return c.json({ error: "Format izin cabang tidak valid." }, 400);
    }
    if (
      permission.is_primary !== undefined &&
      typeof permission.is_primary !== "boolean"
    ) {
      return c.json({ error: "Status cabang utama tidak valid." }, 400);
    }
    const branchId =
      permission.branch_id === undefined ? null : positiveId(permission.branch_id);
    if (branchId === null) {
      return c.json({ error: "ID cabang tidak valid." }, 400);
    }
    if (branchIds.includes(branchId)) {
      return c.json({ error: "Cabang tidak boleh dipilih lebih dari sekali." }, 400);
    }
    branchIds.push(branchId);
    if (permission.is_primary === true) {
      if (primaryBranchId !== null) {
        return c.json({ error: "Pilih tepat satu cabang utama." }, 400);
      }
      primaryBranchId = branchId;
    }
  }
  if (primaryBranchId === null) {
    return c.json({ error: "Pilih tepat satu cabang utama." }, 400);
  }

  const target = await c.env.DB.prepare(
    "SELECT id, username, role FROM users WHERE id = ?"
  )
    .bind(userId)
    .first<{ id: number; username: string; role: "owner" | "kasir" }>();
  if (!target) return c.json({ error: "Akun tidak ditemukan." }, 404);
  if (target.role !== "kasir") {
    return c.json({ error: "Izin banyak cabang hanya berlaku untuk kasir." }, 400);
  }

  const placeholders = branchIds.map(() => "?").join(", ");
  const activeBranches = await c.env.DB.prepare(
    `SELECT id FROM branches WHERE is_active = 1 AND id IN (${placeholders})`
  )
    .bind(...branchIds)
    .all<{ id: number }>();
  if (activeBranches.results.length !== branchIds.length) {
    return c.json({ error: "Semua cabang harus aktif dan valid." }, 400);
  }

  const actor = c.get("user");
  const now = new Date().toISOString();
  const { results: activeSessions } = await c.env.DB.prepare(
    `SELECT s.id, s.user_id, u.username
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.user_id = ? AND s.ended_at IS NULL`
  )
    .bind(userId)
    .all<{ id: string; user_id: number; username: string }>();
  const statements = [
    c.env.DB.prepare(
      `UPDATE auth_sessions
       SET ended_at = ?, ended_by = ?, end_reason = 'branch_permissions_changed'
       WHERE user_id = ? AND ended_at IS NULL`
    ).bind(now, actor.sub, userId),
    c.env.DB.prepare("DELETE FROM user_branch_permissions WHERE user_id = ?").bind(userId),
    ...permissions.map((permission) =>
      c.env.DB.prepare(
        `INSERT INTO user_branch_permissions
         (user_id, branch_id, is_primary, granted_by, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(
        userId,
        permission.branch_id,
        permission.is_primary === true ? 1 : 0,
        actor.sub,
        now
      )
    ),
    c.env.DB.prepare("UPDATE users SET branch_id = ? WHERE id = ?").bind(primaryBranchId, userId),
    auditStatement(c, actor, "branch_permissions_changed", {
      targetUserId: target.id,
      targetUsername: target.username,
      branchId: primaryBranchId,
      details: { branch_ids: branchIds, primary_branch_id: primaryBranchId },
    }),
  ];
  await c.env.DB.batch(statements);
  for (const session of activeSessions) {
    await closeAttendanceSessionNow(c.env.DB, {
      authSessionId: session.id,
      endedAt: now,
      endReason: "branch_permissions_changed",
      checkoutSource: null,
      needsReview: false,
      actor,
      targetUserId: session.user_id,
      targetUsername: session.username,
      auditSessionId: session.id,
    });
  }
  return c.json({ success: true, permissions });
});

authRoutes.get("/absences", requireAuth, requireOwner, async (c) => {
  const date = c.req.query("date") ?? null;
  if (date && !isDateKey(date)) return c.json({ error: "Format tanggal harus YYYY-MM-DD." }, 400);
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.user_id, u.name AS cashier_name, u.username AS cashier_username,
            a.absence_date, a.reason, a.marked_at,
            sa.id AS substitution_id, sa.replacement_user_id,
            r.name AS replacement_name, r.username AS replacement_username,
            sa.branch_id, b.name AS branch_name, sa.assigned_at
     FROM cashier_absences a
     JOIN users u ON u.id = a.user_id
     LEFT JOIN substitute_assignments sa
       ON sa.absence_id = a.id AND sa.cancelled_at IS NULL
     LEFT JOIN users r ON r.id = sa.replacement_user_id
     LEFT JOIN branches b ON b.id = sa.branch_id
     WHERE a.cancelled_at IS NULL AND (? IS NULL OR a.absence_date = ?)
     ORDER BY a.absence_date DESC, a.id DESC`
  )
    .bind(date, date)
    .all();
  return c.json({ absences: results });
});

authRoutes.post("/absences", requireAuth, requireOwner, async (c) => {
  const body = await c.req
    .json<{ user_id?: number | string; date?: string; reason?: string }>()
    .catch(() => null);
  const userId = body?.user_id;
  const date = body?.date;
  if (body?.reason !== undefined && typeof body.reason !== "string") {
    return c.json({ error: "Alasan tidak valid." }, 400);
  }
  const reason = body?.reason?.trim() ?? "";
  const normalizedUserId = userId === undefined ? null : positiveId(userId);
  if (normalizedUserId === null || !isDateKey(date)) {
    return c.json({ error: "ID kasir dan tanggal YYYY-MM-DD wajib diisi." }, 400);
  }
  if (reason.length > 500) return c.json({ error: "Alasan maksimal 500 karakter." }, 400);

  const target = await c.env.DB.prepare(
    "SELECT id, username, role, is_active FROM users WHERE id = ?"
  )
    .bind(normalizedUserId)
    .first<{
      id: number;
      username: string;
      role: "owner" | "kasir";
      is_active: number;
    }>();
  if (!target || target.role !== "kasir" || target.is_active !== 1) {
    return c.json({ error: "Kasir aktif tidak ditemukan." }, 404);
  }

  const existingAbsence = await c.env.DB.prepare(
    `SELECT id FROM cashier_absences
     WHERE user_id = ? AND absence_date = ? AND cancelled_at IS NULL`
  )
    .bind(normalizedUserId, date)
    .first();
  if (existingAbsence) {
    return c.json({ error: "Kasir sudah ditandai tidak hadir pada tanggal tersebut." }, 409);
  }

  const actor = c.get("user");
  try {
    const result = await applyAttendanceStatus(c.env.DB, actor, {
      userId: target.id,
      targetUsername: target.username,
      workDate: date,
      status: "tidak_hadir",
      reason: reason || "Ditandai tidak hadir oleh owner",
    });
    await attendanceAuditStatement(c.env.DB, actor, "absence_marked", {
      targetUserId: target.id,
      targetUsername: target.username,
      details: { date, reason },
    }).run();
    return c.json({ id: result.absenceId }, 201);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return c.json({ error: "Kasir sudah ditandai tidak hadir pada tanggal tersebut." }, 409);
    }
    throw error;
  }
});

authRoutes.post("/absences/:id/substitutions", requireAuth, requireOwner, async (c) => {
  const absenceId = positiveId(c.req.param("id"));
  if (!absenceId) return c.json({ error: "ID absensi tidak valid." }, 400);
  const body = await c.req
    .json<{ replacement_user_id?: number | string; branch_id?: number | string }>()
    .catch(() => null);
  const replacementUserId =
    body?.replacement_user_id === undefined ? null : positiveId(body.replacement_user_id);
  const branchId = body?.branch_id === undefined ? null : positiveId(body.branch_id);
  if (replacementUserId === null || branchId === null) {
    return c.json({ error: "Kasir pengganti dan cabang wajib dipilih." }, 400);
  }

  const absence = await c.env.DB.prepare(
    `SELECT a.id, a.user_id, a.absence_date, u.username
     FROM cashier_absences a JOIN users u ON u.id = a.user_id
     WHERE a.id = ? AND a.cancelled_at IS NULL`
  )
    .bind(absenceId)
    .first<{
      id: number;
      user_id: number;
      absence_date: string;
      username: string;
    }>();
  if (!absence) return c.json({ error: "Penandaan absen aktif tidak ditemukan." }, 404);
  if (replacementUserId === absence.user_id) {
    return c.json({ error: "Kasir yang absen tidak dapat menjadi pengganti." }, 400);
  }

  const replacement = await c.env.DB.prepare(
    "SELECT id, username, role, is_active FROM users WHERE id = ?"
  )
    .bind(replacementUserId)
    .first<{
      id: number;
      username: string;
      role: "owner" | "kasir";
      is_active: number;
    }>();
  if (!replacement || replacement.role !== "kasir" || replacement.is_active !== 1) {
    return c.json({ error: "Kasir pengganti aktif tidak ditemukan." }, 404);
  }

  const replacementAbsent = await c.env.DB.prepare(
    `SELECT id FROM cashier_absences
     WHERE user_id = ? AND absence_date = ? AND cancelled_at IS NULL`
  )
    .bind(replacementUserId, absence.absence_date)
    .first();
  if (replacementAbsent) {
    return c.json({ error: "Kasir pengganti juga ditandai tidak hadir pada tanggal tersebut." }, 400);
  }

  const [branch, absentPermission] = await Promise.all([
    c.env.DB.prepare("SELECT id FROM branches WHERE id = ? AND is_active = 1")
      .bind(branchId)
      .first(),
    c.env.DB.prepare(
      "SELECT 1 FROM user_branch_permissions WHERE user_id = ? AND branch_id = ?"
    )
      .bind(absence.user_id, branchId)
      .first(),
  ]);
  if (!branch) return c.json({ error: "Cabang tidak ditemukan atau tidak aktif." }, 404);
  if (!absentPermission) {
    return c.json({ error: "Cabang bukan bagian dari izin tetap kasir yang absen." }, 400);
  }

  const actor = c.get("user");
  const now = new Date().toISOString();
  try {
    const results = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO substitute_assignments
         (absence_id, replacement_user_id, branch_id, work_date, assigned_by, assigned_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(absenceId, replacementUserId, branchId, absence.absence_date, actor.sub, now),
      auditStatement(c, actor, "substitute_assigned", {
        targetUserId: replacement.id,
        targetUsername: replacement.username,
        branchId,
        details: {
          absence_id: absenceId,
          absent_user_id: absence.user_id,
          absent_username: absence.username,
          work_date: absence.absence_date,
        },
      }),
    ]);
    return c.json({ id: results[0]?.meta.last_row_id }, 201);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return c.json({ error: "Absensi atau kasir pengganti sudah memiliki penugasan aktif." }, 409);
    }
    throw error;
  }
});

authRoutes.delete("/absences/:id", requireAuth, requireOwner, async (c) => {
  const absenceId = positiveId(c.req.param("id"));
  if (!absenceId) return c.json({ error: "ID absensi tidak valid." }, 400);
  const absence = await c.env.DB.prepare(
    `SELECT a.id, a.user_id, a.absence_date, u.username
     FROM cashier_absences a JOIN users u ON u.id = a.user_id
     WHERE a.id = ? AND a.cancelled_at IS NULL`
  )
    .bind(absenceId)
    .first<{
      id: number;
      user_id: number;
      absence_date: string;
      username: string;
    }>();
  if (!absence) return c.json({ error: "Penandaan absen aktif tidak ditemukan." }, 404);

  const assignment = await c.env.DB.prepare(
    `SELECT sa.id, sa.replacement_user_id, r.username, sa.branch_id, sa.work_date
     FROM substitute_assignments sa
     LEFT JOIN users r ON r.id = sa.replacement_user_id
     WHERE sa.absence_id = ? AND sa.cancelled_at IS NULL`
  )
    .bind(absenceId)
    .first<{
      id: number;
      replacement_user_id: number | null;
      username: string | null;
      branch_id: number | null;
      work_date: string;
    }>();

  const actor = c.get("user");
  await applyAttendanceStatus(c.env.DB, actor, {
    userId: absence.user_id,
    targetUsername: absence.username,
    workDate: absence.absence_date,
    status: "hadir",
    reason: "Pembatalan penandaan tidak hadir",
  });
  await attendanceAuditStatement(c.env.DB, actor, "absence_cancelled", {
    targetUserId: absence.user_id,
    targetUsername: absence.username,
    branchId: assignment?.branch_id,
    details: { absence_id: absenceId, date: absence.absence_date },
  }).run();
  return c.json({ success: true });
});

authRoutes.delete(
  "/absences/:id/substitutions/:assignmentId",
  requireAuth,
  requireOwner,
  async (c) => {
    const absenceId = positiveId(c.req.param("id"));
    const assignmentId = positiveId(c.req.param("assignmentId"));
    if (!absenceId || !assignmentId) {
      return c.json({ error: "ID absensi atau penugasan tidak valid." }, 400);
    }
    const assignment = await c.env.DB.prepare(
      `SELECT sa.id, sa.absence_id, sa.replacement_user_id, r.username,
              sa.branch_id, sa.work_date
       FROM substitute_assignments sa
       LEFT JOIN users r ON r.id = sa.replacement_user_id
       WHERE sa.id = ? AND sa.absence_id = ? AND sa.cancelled_at IS NULL`
    )
      .bind(assignmentId, absenceId)
      .first<{
        id: number;
        absence_id: number;
        replacement_user_id: number | null;
        username: string | null;
        branch_id: number | null;
        work_date: string;
      }>();
    if (!assignment) return c.json({ error: "Penugasan pengganti aktif tidak ditemukan." }, 404);

    const actor = c.get("user");
    const now = new Date().toISOString();
    let affectedSessions: Array<{ id: string; user_id: number; username: string }> = [];
    if (
      assignment.work_date === jakartaDateKey() &&
      assignment.branch_id !== null &&
      assignment.replacement_user_id !== null
    ) {
      const { results } = await c.env.DB.prepare(
        `SELECT s.id, s.user_id, u.username
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.user_id = ? AND s.branch_id = ? AND s.mode = 'cashier'
           AND s.ended_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM user_branch_permissions p
             WHERE p.user_id = s.user_id AND p.branch_id = s.branch_id
           )`
      )
        .bind(assignment.replacement_user_id, assignment.branch_id)
        .all<{ id: string; user_id: number; username: string }>();
      affectedSessions = results;
    }
    const statements = [
      c.env.DB.prepare(
        "UPDATE substitute_assignments SET cancelled_at = ?, cancelled_by = ? WHERE id = ? AND cancelled_at IS NULL"
      ).bind(now, actor.sub, assignmentId),
    ];
    if (assignment.work_date === jakartaDateKey() && assignment.branch_id !== null) {
      if (assignment.replacement_user_id !== null) {
        statements.push(
          c.env.DB.prepare(
            `UPDATE auth_sessions
             SET ended_at = ?, ended_by = ?, end_reason = 'substitution_cancelled'
             WHERE user_id = ? AND branch_id = ? AND mode = 'cashier' AND ended_at IS NULL
               AND NOT EXISTS (
                 SELECT 1 FROM user_branch_permissions p
                 WHERE p.user_id = auth_sessions.user_id
                   AND p.branch_id = auth_sessions.branch_id
               )`
          ).bind(now, actor.sub, assignment.replacement_user_id, assignment.branch_id)
        );
      }
    }
    statements.push(
      auditStatement(c, actor, "substitute_cancelled", {
        targetUserId: assignment.replacement_user_id,
        targetUsername: assignment.username,
        branchId: assignment.branch_id,
        details: { assignment_id: assignment.id, absence_id: absenceId },
      })
    );
    await c.env.DB.batch(statements);
    for (const session of affectedSessions) {
      await closeAttendanceSessionNow(c.env.DB, {
        authSessionId: session.id,
        endedAt: now,
        endReason: "substitution_cancelled",
        checkoutSource: null,
        needsReview: false,
        actor,
        targetUserId: session.user_id,
        targetUsername: session.username,
        auditSessionId: session.id,
      });
    }
    return c.json({ success: true });
  }
);

authRoutes.get("/audit-logs", requireAuth, requireOwner, async (c) => {
  const requestedLimit = Number(c.req.query("limit") ?? 50);
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1) {
    return c.json({ error: "Limit harus bilangan bulat positif." }, 400);
  }
  const limit = Math.min(requestedLimit, 200);
  const beforeIdRaw = c.req.query("before_id");
  const beforeId = beforeIdRaw === undefined ? null : positiveId(beforeIdRaw);
  if (beforeIdRaw !== undefined && beforeId === null) {
    return c.json({ error: "before_id tidak valid." }, 400);
  }

  const action = c.req.query("action")?.trim() || "";
  const query = c.req.query("q")?.trim() || "";
  const branchIdRaw = c.req.query("branch_id")?.trim() || "";
  const conditions: string[] = [];
  const binds: unknown[] = [];

  if (beforeId !== null) {
    conditions.push("id < ?");
    binds.push(beforeId);
  }
  if (action && action !== "all") {
    conditions.push("action = ?");
    binds.push(action);
  }
  if (branchIdRaw) {
    const branchId = positiveId(branchIdRaw);
    if (!branchId) return c.json({ error: "branch_id tidak valid." }, 400);
    conditions.push("branch_id = ?");
    binds.push(branchId);
  }
  if (query) {
    const pattern = `%${query}%`;
    conditions.push(
      "(actor_username LIKE ? OR COALESCE(target_username, '') LIKE ? OR action LIKE ? OR details_json LIKE ?)"
    );
    binds.push(pattern, pattern, pattern, pattern);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `SELECT id, actor_user_id, actor_username, actor_role, action,
            target_user_id, target_username, branch_id, session_id,
            details_json, created_at
     FROM audit_logs
     ${whereClause}
     ORDER BY id DESC
     LIMIT ?`
  )
    .bind(...binds, limit)
    .all();
  return c.json({ logs: results });
});

authRoutes.get("/users", requireAuth, requireOwner, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.name, u.username, u.role, u.is_active, u.branch_id, b.name AS branch_name, u.created_at
     FROM users u
     LEFT JOIN branches b ON b.id = u.branch_id
     ORDER BY u.id ASC`
  ).all();
  return c.json({ users: results });
});

authRoutes.post("/users", requireAuth, requireOwner, async (c) => {
  const body = await c.req.json<{
    name?: string;
    username?: string;
    password?: string;
    role?: "owner" | "kasir";
    branch_id?: number | null;
  }>();

  const name = body.name?.trim();
  const username = body.username?.trim().toLowerCase();
  const password = body.password ?? "";
  const role = body.role === "owner" ? "owner" : "kasir";
  const branchId = role === "kasir" ? Number(body.branch_id) : null;

  if (!name || !username || password.length < 6) {
    return c.json({ error: "Nama, username, dan password (min 6 karakter) wajib diisi." }, 400);
  }
  if (role === "kasir" && (branchId === null || !Number.isSafeInteger(branchId) || branchId <= 0)) {
    return c.json({ error: "Kasir wajib ditugaskan ke cabang." }, 400);
  }
  if (branchId !== null) {
    const branch = await c.env.DB.prepare("SELECT id FROM branches WHERE id = ? AND is_active = 1")
      .bind(branchId)
      .first();
    if (!branch) return c.json({ error: "Cabang tidak ditemukan atau tidak aktif." }, 400);
  }

  const existing = await c.env.DB.prepare("SELECT id FROM users WHERE LOWER(username) = ?")
    .bind(username)
    .first();
  if (existing) {
    return c.json({ error: "Username sudah digunakan." }, 409);
  }

  const passwordHash = await hashPassword(password);
  const actor = c.get("user");
  const statements = [
    c.env.DB.prepare(
      "INSERT INTO users (name, username, password_hash, role, branch_id, is_active) VALUES (?, ?, ?, ?, ?, 1)"
    ).bind(name, username, passwordHash, role, branchId),
  ];
  if (role === "kasir" && branchId !== null) {
    const now = new Date().toISOString();
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO user_branch_permissions
         (user_id, branch_id, is_primary, granted_by, created_at)
         SELECT id, ?, 1, ?, ? FROM users WHERE username = ?`
      ).bind(branchId, actor.sub, now, username),
      c.env.DB.prepare(
        `INSERT INTO audit_logs
         (actor_user_id, actor_username, actor_role, action, target_user_id,
          target_username, branch_id, details_json, created_at)
         SELECT ?, ?, ?, 'branch_permissions_changed', id, username, ?, ?, ?
         FROM users WHERE username = ?`
      ).bind(
        actor.sub,
        actor.username,
        actor.role,
        branchId,
        JSON.stringify({ branch_ids: [branchId], primary_branch_id: branchId }),
        now,
        username
      )
    );
  }

  let results: D1Result[];
  try {
    results = await c.env.DB.batch(statements);
  } catch (error) {
    if (isUniqueConstraintError(error)) return c.json({ error: "Username sudah digunakan." }, 409);
    throw error;
  }

  return c.json({
    id: results[0]?.meta.last_row_id,
    name,
    username,
    role,
    branch_id: branchId,
    is_active: 1,
  }, 201);
});

authRoutes.patch("/users/:id", requireAuth, requireOwner, async (c) => {
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID pengguna tidak valid." }, 400);
  const body = await c.req.json<{
    name?: string;
    is_active?: boolean;
    password?: string;
    branch_id?: number | null;
  }>();

  const user = await c.env.DB.prepare(
    "SELECT id, name, username, role, is_active, branch_id FROM users WHERE id = ?"
  )
    .bind(id)
    .first<{
      id: number;
      name: string;
      username: string;
      role: "owner" | "kasir";
      is_active: number;
      branch_id: number | null;
    }>();

  if (!user) return c.json({ error: "Akun tidak ditemukan." }, 404);

  const nextName = body.name?.trim() || user.name;
  const nextActive = typeof body.is_active === "boolean" ? (body.is_active ? 1 : 0) : user.is_active;
  const nextBranchId =
    user.role === "kasir" && body.branch_id !== undefined ? Number(body.branch_id) : user.branch_id;

  if (
    user.role === "kasir" &&
    (!nextBranchId || !Number.isSafeInteger(nextBranchId))
  ) {
    return c.json({ error: "Kasir wajib ditugaskan ke cabang." }, 400);
  }
  if (user.role === "kasir" && body.branch_id !== undefined) {
    const branch = await c.env.DB.prepare("SELECT id FROM branches WHERE id = ? AND is_active = 1")
      .bind(nextBranchId)
      .first();
    if (!branch) return c.json({ error: "Cabang tidak ditemukan atau tidak aktif." }, 400);
  }

  const actor = c.get("user");
  const now = new Date().toISOString();
  const primaryChanged =
    user.role === "kasir" &&
    body.branch_id !== undefined &&
    nextBranchId !== user.branch_id;
  const deactivated = user.is_active === 1 && nextActive === 0;
  const statements: D1PreparedStatement[] = [];
  let activeSessions: Array<{ id: string; user_id: number; username: string }> = [];

  if (primaryChanged || deactivated) {
    const { results } = await c.env.DB.prepare(
      `SELECT s.id, s.user_id, u.username
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.user_id = ? AND s.ended_at IS NULL`
    )
      .bind(id)
      .all<{ id: string; user_id: number; username: string }>();
    activeSessions = results;
    statements.push(
      c.env.DB.prepare(
        `UPDATE auth_sessions
         SET ended_at = ?, ended_by = ?, end_reason = ?
         WHERE user_id = ? AND ended_at IS NULL`
      ).bind(
        now,
        actor.sub,
        primaryChanged ? "branch_permissions_changed" : "account_deactivated",
        id
      )
    );
  }
  if (primaryChanged && nextBranchId !== null) {
    statements.push(
      c.env.DB.prepare(
        "UPDATE user_branch_permissions SET is_primary = 0 WHERE user_id = ?"
      ).bind(id),
      c.env.DB.prepare(
        `INSERT INTO user_branch_permissions
         (user_id, branch_id, is_primary, granted_by, created_at)
         VALUES (?, ?, 1, ?, ?)
         ON CONFLICT(user_id, branch_id) DO UPDATE SET
           is_primary = 1, granted_by = excluded.granted_by, created_at = excluded.created_at`
      ).bind(id, nextBranchId, actor.sub, now)
    );
  }

  if (body.password && body.password.length >= 6) {
    const hash = await hashPassword(body.password);
    statements.push(
      c.env.DB.prepare(
        "UPDATE users SET name = ?, is_active = ?, branch_id = ?, password_hash = ? WHERE id = ?"
      ).bind(nextName, nextActive, nextBranchId, hash, id)
    );
  } else {
    statements.push(
      c.env.DB.prepare("UPDATE users SET name = ?, is_active = ?, branch_id = ? WHERE id = ?").bind(
        nextName,
        nextActive,
        nextBranchId,
        id
      )
    );
  }

  if (primaryChanged) {
    statements.push(
      auditStatement(c, actor, "branch_permissions_changed", {
        targetUserId: user.id,
        targetUsername: user.username,
        branchId: nextBranchId,
        details: { primary_branch_id: nextBranchId, source: "user_update" },
      })
    );
  }
  if (deactivated) {
    statements.push(
      auditStatement(c, actor, "user_deactivated", {
        targetUserId: user.id,
        targetUsername: user.username,
      })
    );
  }
  await c.env.DB.batch(statements);
  const sessionEndReason = primaryChanged
    ? "branch_permissions_changed"
    : "account_deactivated";
  for (const session of activeSessions) {
    await closeAttendanceSessionNow(c.env.DB, {
      authSessionId: session.id,
      endedAt: now,
      endReason: sessionEndReason,
      checkoutSource: null,
      needsReview: false,
      actor,
      targetUserId: session.user_id,
      targetUsername: session.username,
      auditSessionId: session.id,
    });
  }
  return c.json({ success: true });
});
