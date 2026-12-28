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
  if (user.role === "kasir") {
    const branch = user.branch_id
      ? await c.env.DB.prepare("SELECT id FROM branches WHERE id = ? AND is_active = 1")
          .bind(user.branch_id)
          .first()
      : null;
    if (!branch) return c.json({ error: "Akun kasir belum ditugaskan ke cabang aktif." }, 403);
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
      branch_id: user.branch_id,
    },
  });
});

authRoutes.get("/me", requireAuth, async (c) => {
  const user = c.get("user");
  const account = await c.env.DB.prepare("SELECT branch_id FROM users WHERE id = ?")
    .bind(user.sub)
    .first<{ branch_id: number | null }>();
  return c.json({
    user: {
      id: user.sub,
      name: user.name,
      username: user.username,
      role: user.role,
      branch_id: account?.branch_id ?? null,
    },
  });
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
  const res = await c.env.DB.prepare(
    "INSERT INTO users (name, username, password_hash, role, branch_id, is_active) VALUES (?, ?, ?, ?, ?, 1)"
  )
    .bind(name, username, passwordHash, role, branchId)
    .run();

  return c.json({ id: res.meta.last_row_id, name, username, role, branch_id: branchId, is_active: 1 }, 201);
});

authRoutes.patch("/users/:id", requireAuth, requireOwner, async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{
    name?: string;
    is_active?: boolean;
    password?: string;
    branch_id?: number | null;
  }>();

  const user = await c.env.DB.prepare(
    "SELECT id, name, role, is_active, branch_id FROM users WHERE id = ?"
  )
    .bind(id)
    .first<{
      id: number;
      name: string;
      role: "owner" | "kasir";
      is_active: number;
      branch_id: number | null;
    }>();

  if (!user) return c.json({ error: "Akun tidak ditemukan." }, 404);

  const nextName = body.name?.trim() || user.name;
  const nextActive = typeof body.is_active === "boolean" ? (body.is_active ? 1 : 0) : user.is_active;
  const nextBranchId =
    user.role === "kasir" && body.branch_id !== undefined ? Number(body.branch_id) : user.branch_id;

  if (user.role === "kasir" && (!nextBranchId || !Number.isSafeInteger(nextBranchId))) {
    return c.json({ error: "Kasir wajib ditugaskan ke cabang." }, 400);
  }
  if (user.role === "kasir" && body.branch_id !== undefined) {
    const branch = await c.env.DB.prepare("SELECT id FROM branches WHERE id = ? AND is_active = 1")
      .bind(nextBranchId)
      .first();
    if (!branch) return c.json({ error: "Cabang tidak ditemukan atau tidak aktif." }, 400);
  }

  if (body.password && body.password.length >= 6) {
    const hash = await hashPassword(body.password);
    await c.env.DB.prepare(
      "UPDATE users SET name = ?, is_active = ?, branch_id = ?, password_hash = ? WHERE id = ?"
    )
      .bind(nextName, nextActive, nextBranchId, hash, id)
      .run();
  } else {
    await c.env.DB.prepare("UPDATE users SET name = ?, is_active = ?, branch_id = ? WHERE id = ?")
      .bind(nextName, nextActive, nextBranchId, id)
      .run();
  }

  return c.json({ success: true });
});
