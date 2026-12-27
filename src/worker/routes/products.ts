import { Hono } from "hono";
import { nowWibIso } from "../lib/time";
import { requireAuth, requireOwner, type AppEnv } from "../middleware/auth";

export const productRoutes = new Hono<AppEnv>();

productRoutes.use("*", requireAuth);

productRoutes.get("/categories", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, name FROM categories ORDER BY id ASC").all();
  return c.json({ categories: results });
});

productRoutes.post("/categories", requireOwner, async (c) => {
  const body = await c.req.json<{ name?: string }>();
  const name = body.name?.trim();
  if (!name) return c.json({ error: "Nama kategori wajib diisi." }, 400);

  const res = await c.env.DB.prepare("INSERT INTO categories (name) VALUES (?)")
    .bind(name)
    .run();
  return c.json({ id: res.meta.last_row_id, name }, 201);
});

productRoutes.get("/products", async (c) => {
  const user = c.get("user");
  const isOwner = user.role === "owner";
  const includeInactive = c.req.query("include_inactive") === "1" && isOwner;

  const { results: products } = await c.env.DB.prepare(
    `SELECT p.id, p.category_id, c.name AS category_name, p.name, p.sku, p.base_unit,
            p.stock_base, p.min_stock_base, p.cost_price_per_base, p.image_url, p.is_active, p.created_at
     FROM products p
     JOIN categories c ON c.id = p.category_id
     ${includeInactive ? "" : "WHERE p.is_active = 1"}
     ORDER BY p.name ASC`
  ).all<{
    id: number;
    category_id: number;
    category_name: string;
    name: string;
    sku: string;
    base_unit: string;
    stock_base: number;
    min_stock_base: number;
    cost_price_per_base: number;
    image_url: string;
    is_active: number;
    created_at: string;
  }>();

  const { results: units } = await c.env.DB.prepare(
    "SELECT id, product_id, unit_name, conversion_qty, sell_price FROM product_units ORDER BY conversion_qty DESC"
  ).all<{
    id: number;
    product_id: number;
    unit_name: string;
    conversion_qty: number;
    sell_price: number;
  }>();

  const unitMap = new Map<number, typeof units>();
  for (const u of units) {
    const list = unitMap.get(u.product_id) ?? [];
    list.push(u);
    unitMap.set(u.product_id, list);
  }

  const enriched = products.map((p) => {
    const base = {
      id: p.id,
      category_id: p.category_id,
      category_name: p.category_name,
      name: p.name,
      sku: p.sku,
      base_unit: p.base_unit,
      stock_base: p.stock_base,
      min_stock_base: p.min_stock_base,
      image_url: p.image_url || "",
      is_active: p.is_active,
      is_low_stock: p.stock_base <= p.min_stock_base,
      units: unitMap.get(p.id) ?? [],
    };
    return isOwner ? { ...base, cost_price_per_base: p.cost_price_per_base } : base;
  });

  return c.json({ products: enriched });
});

interface UnitInput {
  unit_name: string;
  conversion_qty: number;
  sell_price: number;
}

productRoutes.post("/products", requireOwner, async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{
    category_id?: number;
    name?: string;
    sku?: string;
    base_unit?: string;
    stock_base?: number;
    min_stock_base?: number;
    cost_price_per_base?: number;
    image_url?: string;
    units?: UnitInput[];
  }>();

  const name = body.name?.trim();
  const sku = body.sku?.trim().toUpperCase();
  const baseUnit = body.base_unit?.trim() || "kg";
  const categoryId = Number(body.category_id);
  const stockBase = Number(body.stock_base ?? 0);
  const minStockBase = Number(body.min_stock_base ?? 0);
  const costPrice = Number(body.cost_price_per_base ?? 0);
  const imageUrl = body.image_url?.trim() ?? "";
  const units = (body.units ?? []).filter((u) => u.unit_name?.trim() && u.conversion_qty > 0 && u.sell_price >= 0);

  if (!name || !sku || !categoryId || units.length === 0) {
    return c.json({ error: "Nama, SKU, kategori, dan minimal 1 satuan jual wajib diisi." }, 400);
  }

  const dup = await c.env.DB.prepare("SELECT id FROM products WHERE UPPER(sku) = ?").bind(sku).first();
  if (dup) {
    return c.json({ error: `SKU ${sku} sudah terdaftar.` }, 409);
  }

  const res = await c.env.DB.prepare(
    `INSERT INTO products (category_id, name, sku, base_unit, stock_base, min_stock_base, cost_price_per_base, image_url, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  )
    .bind(categoryId, name, sku, baseUnit, stockBase, minStockBase, costPrice, imageUrl, nowWibIso())
    .run();

  const productId = Number(res.meta.last_row_id);
  const stmts: D1PreparedStatement[] = units.map((u) =>
    c.env.DB.prepare(
      "INSERT INTO product_units (product_id, unit_name, conversion_qty, sell_price) VALUES (?, ?, ?, ?)"
    ).bind(productId, u.unit_name.trim(), Number(u.conversion_qty), Number(u.sell_price))
  );

  if (stockBase !== 0) {
    stmts.push(
      c.env.DB.prepare(
        "INSERT INTO stock_movements (product_id, user_id, type, base_qty_change, notes, created_at) VALUES (?, ?, 'in', ?, ?, ?)"
      ).bind(productId, user.sub, stockBase, "Stok awal produk baru", nowWibIso())
    );
  }

  if (stmts.length > 0) {
    await c.env.DB.batch(stmts);
  }

  return c.json({ id: productId }, 201);
});

productRoutes.put("/products/:id", requireOwner, async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{
    category_id?: number;
    name?: string;
    sku?: string;
    base_unit?: string;
    min_stock_base?: number;
    cost_price_per_base?: number;
    image_url?: string;
    is_active?: number;
    units?: UnitInput[];
  }>();

  const existing = await c.env.DB.prepare("SELECT id FROM products WHERE id = ?").bind(id).first();
  if (!existing) return c.json({ error: "Produk tidak ditemukan." }, 404);

  const name = body.name?.trim();
  const sku = body.sku?.trim().toUpperCase();
  const baseUnit = body.base_unit?.trim() || "kg";
  const categoryId = Number(body.category_id);
  const minStockBase = Number(body.min_stock_base ?? 0);
  const costPrice = Number(body.cost_price_per_base ?? 0);
  const imageUrl = body.image_url?.trim() ?? "";
  const isActive = body.is_active === 0 ? 0 : 1;
  const units = (body.units ?? []).filter((u) => u.unit_name?.trim() && u.conversion_qty > 0 && u.sell_price >= 0);

  if (!name || !sku || !categoryId || units.length === 0) {
    return c.json({ error: "Data produk dan satuan jual tidak lengkap." }, 400);
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE products
       SET category_id = ?, name = ?, sku = ?, base_unit = ?, min_stock_base = ?, cost_price_per_base = ?, image_url = ?, is_active = ?
       WHERE id = ?`
    ).bind(categoryId, name, sku, baseUnit, minStockBase, costPrice, imageUrl, isActive, id),
    c.env.DB.prepare("DELETE FROM product_units WHERE product_id = ?").bind(id),
    ...units.map((u) =>
      c.env.DB.prepare(
        "INSERT INTO product_units (product_id, unit_name, conversion_qty, sell_price) VALUES (?, ?, ?, ?)"
      ).bind(id, u.unit_name.trim(), Number(u.conversion_qty), Number(u.sell_price))
    ),
  ];

  await c.env.DB.batch(stmts);
  return c.json({ success: true });
});

productRoutes.post("/products/:id/stock", requireOwner, async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{
    type?: "in" | "adjustment";
    qty?: number;
    conversion_qty?: number;
    unit_label?: string;
    notes?: string;
  }>();

  const product = await c.env.DB.prepare("SELECT id, name, base_unit, stock_base FROM products WHERE id = ?")
    .bind(id)
    .first<{ id: number; name: string; base_unit: string; stock_base: number }>();

  if (!product) return c.json({ error: "Produk tidak ditemukan." }, 404);

  const type = body.type === "adjustment" ? "adjustment" : "in";
  const qty = Number(body.qty ?? 0);
  const conv = Number(body.conversion_qty ?? 1);
  const baseChange = qty * conv;

  if (!Number.isFinite(baseChange) || baseChange === 0) {
    return c.json({ error: "Jumlah perubahan stok tidak boleh 0." }, 400);
  }

  const nextStock = product.stock_base + baseChange;
  if (nextStock < 0) {
    return c.json({ error: "Stok akhir tidak boleh kurang dari 0." }, 400);
  }

  const unitLabel = body.unit_label || product.base_unit;
  const noteText = body.notes?.trim() || `${type === "in" ? "Kulakan masuk" : "Penyesuaian"} (${qty} ${unitLabel})`;

  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE products SET stock_base = stock_base + ? WHERE id = ?").bind(baseChange, id),
    c.env.DB.prepare(
      "INSERT INTO stock_movements (product_id, user_id, type, base_qty_change, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(id, user.sub, type, baseChange, noteText, nowWibIso()),
  ]);

  return c.json({ success: true, stock_base: nextStock });
});

productRoutes.get("/products/:id/movements", async (c) => {
  const id = Number(c.req.param("id"));
  const { results } = await c.env.DB.prepare(
    `SELECT sm.id, sm.type, sm.base_qty_change, sm.notes, sm.created_at, u.name AS user_name
     FROM stock_movements sm
     JOIN users u ON u.id = sm.user_id
     WHERE sm.product_id = ?
     ORDER BY sm.id DESC
     LIMIT 50`
  )
    .bind(id)
    .all();
  return c.json({ movements: results });
});
