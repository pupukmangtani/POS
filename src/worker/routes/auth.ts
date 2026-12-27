import { Hono } from "hono";
import { hashPassword, signJwt, verifyPassword } from "../lib/auth";
import { getJwtSecret, requireAuth, requireOwner, type AppEnv } from "../middleware/auth";

export const authRoutes = new Hono<AppEnv>();

authRoutes.post("/login", async (c) => {
  const body = await c.req.json<{ username?: string; password?: string }>().catch(() => null);
  const username = body?.username?.trim().toLowerCase();
  const password = body?.password ?? "";

  if (!username || !password) {
    return c.json({ error: "Username dan password wajib diisi." }, 400);
  }

  const user = await c.env.DB.prepare(
    "SELECT id, name, username, password_hash, role, is_active FROM users WHERE LOWER(username) = ?"
  )
    .bind(username)
    .first<{
      id: number;
      name: string;
      username: string;
      password_hash: string;
      role: "owner" | "kasir";
      is_active: number;
    }>();

  if (!user || user.is_active !== 1) {
    return c.json({ error: "Username tidak ditemukan atau akun nonaktif." }, 401);
  }

  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    return c.json({ error: "Password salah." }, 401);
  }

  const token = await signJwt(
    { sub: user.id, username: user.username, name: user.name, role: user.role },
    getJwtSecret(c.env)
  );

  return c.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      username: user.username,
      role: user.role,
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
    },
  });
});

authRoutes.get("/users", requireAuth, requireOwner, async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, name, username, role, is_active, created_at FROM users ORDER BY id ASC"
  ).all();
  return c.json({ users: results });
});

authRoutes.post("/users", requireAuth, requireOwner, async (c) => {
  const body = await c.req.json<{
    name?: string;
    username?: string;
    password?: string;
    role?: "owner" | "kasir";
  }>();

  const name = body.name?.trim();
  const username = body.username?.trim().toLowerCase();
  const password = body.password ?? "";
  const role = body.role === "owner" ? "owner" : "kasir";

  if (!name || !username || password.length < 6) {
    return c.json({ error: "Nama, username, dan password (min 6 karakter) wajib diisi." }, 400);
  }

  const existing = await c.env.DB.prepare("SELECT id FROM users WHERE LOWER(username) = ?")
    .bind(username)
    .first();
  if (existing) {
    return c.json({ error: "Username sudah digunakan." }, 409);
  }

  const passwordHash = await hashPassword(password);
  const res = await c.env.DB.prepare(
    "INSERT INTO users (name, username, password_hash, role, is_active) VALUES (?, ?, ?, ?, 1)"
  )
    .bind(name, username, passwordHash, role)
    .run();

  return c.json({ id: res.meta.last_row_id, name, username, role, is_active: 1 }, 201);
});

authRoutes.patch("/users/:id", requireAuth, requireOwner, async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ name?: string; is_active?: boolean; password?: string }>();

  const user = await c.env.DB.prepare("SELECT id, name, is_active FROM users WHERE id = ?")
    .bind(id)
    .first<{ id: number; name: string; is_active: number }>();

  if (!user) return c.json({ error: "Akun tidak ditemukan." }, 404);

  const nextName = body.name?.trim() || user.name;
  const nextActive = typeof body.is_active === "boolean" ? (body.is_active ? 1 : 0) : user.is_active;

  if (body.password && body.password.length >= 6) {
    const hash = await hashPassword(body.password);
    await c.env.DB.prepare("UPDATE users SET name = ?, is_active = ?, password_hash = ? WHERE id = ?")
      .bind(nextName, nextActive, hash, id)
      .run();
  } else {
    await c.env.DB.prepare("UPDATE users SET name = ?, is_active = ? WHERE id = ?")
      .bind(nextName, nextActive, id)
      .run();
  }

  return c.json({ success: true });
});
