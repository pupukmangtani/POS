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
