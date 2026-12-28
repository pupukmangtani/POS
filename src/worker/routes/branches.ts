import { Hono } from "hono";
import { requireAuth, requireOwner, type AppEnv } from "../middleware/auth";

export const branchRoutes = new Hono<AppEnv>();

branchRoutes.use("*", requireAuth);

branchRoutes.get("/branches", async (c) => {
  const user = c.get("user");
  if (user.role === "owner") {
    const { results } = await c.env.DB.prepare(
      `SELECT id, name, address, phone, is_primary
       FROM branches WHERE is_active = 1 ORDER BY is_primary DESC, name ASC`
    ).all();
    return c.json({ branches: results });
  }

  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.name, b.address, b.phone, b.is_primary
     FROM users u
     JOIN branches b ON b.id = u.branch_id
     WHERE u.id = ? AND u.is_active = 1 AND b.is_active = 1`
  )
    .bind(user.sub)
    .all();
  return c.json({ branches: results });
});

branchRoutes.post("/branches", requireOwner, async (c) => {
  const body = await c.req.json<{ name?: string; address?: string; phone?: string }>();
  const name = body.name?.trim();
  if (!name) return c.json({ error: "Nama cabang wajib diisi." }, 400);

  try {
    const results = await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO branches (name, address, phone) VALUES (?, ?, ?)").bind(
        name,
        body.address?.trim() ?? "",
        body.phone?.trim() ?? ""
      ),
      c.env.DB.prepare(
        `INSERT INTO branch_inventory (branch_id, product_id, stock_base)
         SELECT b.id, p.id, 0 FROM branches b CROSS JOIN products p WHERE b.name = ?`
      ).bind(name),
    ]);
    const id = Number(results[0]?.meta.last_row_id);
    return c.json(
      {
        id,
        name,
        address: body.address?.trim() ?? "",
        phone: body.phone?.trim() ?? "",
        is_primary: 0,
      },
      201
    );
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes("unique")) {
      return c.json({ error: "Nama cabang sudah digunakan." }, 409);
    }
    throw error;
  }
});
