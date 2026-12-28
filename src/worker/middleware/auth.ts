import { createMiddleware } from "hono/factory";
import { verifyJwt, type TokenPayload } from "../lib/auth";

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

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return c.json({ error: "Sesi berakhir, silakan login ulang." }, 401);
  }
  const token = authHeader.slice(7).trim();
  const payload = await verifyJwt(token, getJwtSecret(c.env));
  if (!payload) {
    return c.json({ error: "Token tidak valid atau kedaluwarsa." }, 401);
  }
  c.set("user", payload);
  await next();
});

export const requireOwner = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get("user");
  if (!user || user.role !== "owner") {
    return c.json({ error: "Akses ditolak. Fitur ini khusus Owner." }, 403);
  }
  await next();
});

export const requireBranch = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get("user");
  let branchId: number;

  if (user.role === "kasir") {
    const assignment = await c.env.DB.prepare(
      `SELECT u.branch_id, b.is_active
       FROM users u
       LEFT JOIN branches b ON b.id = u.branch_id
       WHERE u.id = ? AND u.is_active = 1`
    )
      .bind(user.sub)
      .first<{ branch_id: number | null; is_active: number | null }>();

    if (!assignment || !assignment.branch_id || assignment.is_active !== 1) {
      return c.json({ error: "Akun kasir belum ditugaskan ke cabang aktif." }, 403);
    }
    branchId = assignment.branch_id;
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

  c.set("branchId", branchId);
  await next();
});
