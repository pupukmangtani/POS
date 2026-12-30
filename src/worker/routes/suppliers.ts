import { Hono } from "hono";
import type { TokenPayload } from "../lib/auth";
import { nowWibIso } from "../lib/time";
import { requireAuth, requireBranch, type AppEnv } from "../middleware/auth";

export const supplierRoutes = new Hono<AppEnv>();

supplierRoutes.use("*", requireAuth, requireBranch);

function isOwnerNormal(user: TokenPayload): boolean {
  return user.role === "owner" && user.mode === "normal";
}

function positiveId(value: unknown): number | null {
  const id = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function hasOnlyKeys(body: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(body).every((key) => allowed.includes(key));
}

function serializeSupplier(
  row: {
    id: number;
    name: string;
    phone: string;
    address: string;
    is_active: number;
    total_debt: number;
    created_at: string;
    updated_at: string;
  },
  showDebt: boolean
) {
  const result = {
    id: row.id,
    name: row.name,
    phone: row.phone,
    address: row.address,
    is_active: row.is_active,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  return showDebt ? { ...result, total_debt: row.total_debt } : result;
}

supplierRoutes.get("/suppliers", async (c) => {
  const user = c.get("user");
  const showInactive = isOwnerNormal(user) && c.req.query("include_inactive") === "1";
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, phone, address, is_active, total_debt, created_at, updated_at
     FROM suppliers
     ${showInactive ? "" : "WHERE is_active = 1"}
     ORDER BY name COLLATE NOCASE ASC, id ASC`
  ).all<{
    id: number;
    name: string;
    phone: string;
    address: string;
    is_active: number;
    total_debt: number;
    created_at: string;
    updated_at: string;
  }>();

  return c.json({
    suppliers: results.map((row) => serializeSupplier(row, isOwnerNormal(user))),
  });
});

supplierRoutes.post("/suppliers", async (c) => {
  const user = c.get("user");
  if (!isOwnerNormal(user)) {
    return c.json({ error: "Hanya owner normal yang dapat membuat supplier." }, 403);
  }

  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body || !hasOnlyKeys(body, ["name", "phone", "address"])) {
    return c.json({ error: "Data supplier tidak valid." }, 400);
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const address = typeof body.address === "string" ? body.address.trim() : "";
  if (!name || name.length > 160 || phone.length > 80 || address.length > 500) {
    return c.json({ error: "Nama, telepon, atau alamat supplier tidak valid." }, 400);
  }

  const now = nowWibIso();
  try {
    const result = await c.env.DB.prepare(
      `INSERT INTO suppliers (name, phone, address, total_debt, is_active, created_at, updated_at)
       VALUES (?, ?, ?, 0, 1, ?, ?)`
    )
      .bind(name, phone, address, now, now)
      .run();
    return c.json({
      supplier: {
        id: Number(result.meta.last_row_id),
        name,
        phone,
        address,
        total_debt: 0,
        is_active: 1,
      },
    }, 201);
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed: suppliers.name")) {
      return c.json({ error: "Nama supplier sudah terdaftar." }, 409);
    }
    throw error;
  }
});

supplierRoutes.put("/suppliers/:id", async (c) => {
  const user = c.get("user");
  if (!isOwnerNormal(user)) {
    return c.json({ error: "Hanya owner normal yang dapat mengubah supplier." }, 403);
  }
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID supplier tidak valid." }, 400);

  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body || !hasOnlyKeys(body, ["name", "phone", "address", "is_active"])) {
    return c.json({ error: "Data supplier tidak valid." }, 400);
  }

  const existing = await c.env.DB.prepare(
    "SELECT id, name, phone, address, is_active FROM suppliers WHERE id = ?"
  )
    .bind(id)
    .first<{ id: number; name: string; phone: string; address: string; is_active: number }>();
  if (!existing) return c.json({ error: "Supplier tidak ditemukan." }, 404);

  const name = body.name === undefined
    ? existing.name
    : typeof body.name === "string"
      ? body.name.trim()
      : "";
  const phone = body.phone === undefined
    ? existing.phone
    : typeof body.phone === "string"
      ? body.phone.trim()
      : "";
  const address = body.address === undefined
    ? existing.address
    : typeof body.address === "string"
      ? body.address.trim()
      : "";
  const isActive = body.is_active === undefined ? existing.is_active : body.is_active;
  if (
    !name ||
    name.length > 160 ||
    phone.length > 80 ||
    address.length > 500 ||
    (isActive !== 0 && isActive !== 1)
  ) {
    return c.json({ error: "Nama, telepon, alamat, atau status supplier tidak valid." }, 400);
  }

  try {
    await c.env.DB.prepare(
      `UPDATE suppliers
       SET name = ?, phone = ?, address = ?, is_active = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(name, phone, address, isActive, nowWibIso(), id)
      .run();
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed: suppliers.name")) {
      return c.json({ error: "Nama supplier sudah terdaftar." }, 409);
    }
    throw error;
  }

  const row = await c.env.DB.prepare(
    "SELECT id, name, phone, address, is_active, total_debt, created_at, updated_at FROM suppliers WHERE id = ?"
  )
    .bind(id)
    .first<{
      id: number;
      name: string;
      phone: string;
      address: string;
      is_active: number;
      total_debt: number;
      created_at: string;
      updated_at: string;
    }>();
  if (!row) return c.json({ error: "Supplier tidak ditemukan." }, 404);
  return c.json({ supplier: serializeSupplier(row, true) });
});
