import { Hono } from "hono";
import { nowWibIso } from "../lib/time";
import { requireAuth, requireBranch, requireOwner, type AppEnv } from "../middleware/auth";

export const productRoutes = new Hono<AppEnv>();

productRoutes.use("*", requireAuth, requireBranch);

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
  const branchId = c.get("branchId");
  const isOwner = user.role === "owner";
  const includeInactive = c.req.query("include_inactive") === "1" && isOwner;

  const { results: products } = await c.env.DB.prepare(
    `SELECT p.id, p.category_id, c.name AS category_name, p.name, p.sku, p.base_unit,
            COALESCE(bi.stock_base, 0) AS stock_base, p.min_stock_base, p.cost_price_per_base,
            p.image_url, p.is_active, p.created_at
     FROM products p
     JOIN categories c ON c.id = p.category_id
     LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.branch_id = ?
     ${includeInactive ? "" : "WHERE p.is_active = 1"}
     ORDER BY p.name ASC`
  )
    .bind(branchId)
    .all<{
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
  const branchId = c.get("branchId");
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
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, 1, ?)`
  )
    .bind(categoryId, name, sku, baseUnit, minStockBase, costPrice, imageUrl, nowWibIso())
    .run();

  const productId = Number(res.meta.last_row_id);
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO branch_inventory (branch_id, product_id, stock_base)
       SELECT id, ?, CASE WHEN id = ? THEN ? ELSE 0 END FROM branches WHERE is_active = 1`
    ).bind(productId, branchId, stockBase),
    ...units.map((u) =>
      c.env.DB.prepare(
        "INSERT INTO product_units (product_id, unit_name, conversion_qty, sell_price) VALUES (?, ?, ?, ?)"
      ).bind(productId, u.unit_name.trim(), Number(u.conversion_qty), Number(u.sell_price))
    ),
  ];

  if (stockBase !== 0) {
    stmts.push(
      c.env.DB.prepare(
        "INSERT INTO stock_movements (branch_id, product_id, user_id, type, base_qty_change, notes, created_at) VALUES (?, ?, ?, 'in', ?, ?, ?)"
      ).bind(branchId, productId, user.sub, stockBase, "Stok awal produk baru", nowWibIso())
    );
  }

  if (stmts.length > 0) {
    await c.env.DB.batch(stmts);
  }

  return c.json({ id: productId }, 201);
});

interface BulkProductInput {
  category_id?: number;
  name?: string;
  sku?: string;
  base_unit?: string;
  stock_base?: number;
  min_stock_base?: number;
  cost_price_per_base?: number;
  image_url?: string;
  units?: UnitInput[];
}

productRoutes.post("/products/bulk", requireOwner, async (c) => {
  const user = c.get("user");
  const branchId = c.get("branchId");
  const body = await c.req.json<{ products?: BulkProductInput[] }>();
  const input = body.products ?? [];

  if (input.length === 0) return c.json({ error: "Tidak ada produk untuk diimpor." }, 400);
  if (input.length > 100) return c.json({ error: "Maksimal 100 produk per impor." }, 400);

  let products: Array<{
    categoryId: number;
    name: string;
    sku: string;
    baseUnit: string;
    stockBase: number;
    minStockBase: number;
    costPrice: number;
    imageUrl: string;
    units: UnitInput[];
  }>;
  try {
    products = input.map((raw, index) => {
    const name = raw.name?.trim() ?? "";
    const sku = raw.sku?.trim().toUpperCase() ?? "";
    const categoryId = Number(raw.category_id);
    const baseUnit = raw.base_unit?.trim() || "kg";
    const stockBase = Number(raw.stock_base ?? 0);
    const minStockBase = Number(raw.min_stock_base ?? 0);
    const costPrice = Number(raw.cost_price_per_base ?? 0);
    const units = (raw.units ?? []).filter(
      (u) => u.unit_name?.trim() && Number(u.conversion_qty) > 0 && Number(u.sell_price) >= 0
    );

    if (!name || !sku || !categoryId || units.length === 0) {
      throw new Error(`Baris produk ${index + 1}: nama, SKU, kategori, dan satuan jual wajib diisi.`);
    }
    if (![stockBase, minStockBase, costPrice].every(Number.isFinite) || stockBase < 0 || minStockBase < 0 || costPrice < 0) {
      throw new Error(`Baris produk ${index + 1} (${sku}): angka stok, minimum, dan HPP tidak valid.`);
    }
      return {
      categoryId,
      name,
      sku,
      baseUnit,
      stockBase,
      minStockBase,
      costPrice,
      imageUrl: raw.image_url?.trim() ?? "",
      units,
      };
    });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : "Data impor tidak valid." }, 400);
  }

  const seen = new Set<string>();
  for (const product of products) {
    if (seen.has(product.sku)) return c.json({ error: `SKU ${product.sku} muncul lebih dari sekali.` }, 409);
    seen.add(product.sku);
    const duplicate = await c.env.DB.prepare("SELECT id FROM products WHERE UPPER(sku) = ?")
      .bind(product.sku)
      .first();
    if (duplicate) return c.json({ error: `SKU ${product.sku} sudah terdaftar.` }, 409);
    const category = await c.env.DB.prepare("SELECT id FROM categories WHERE id = ?")
      .bind(product.categoryId)
      .first();
    if (!category) return c.json({ error: `Kategori pada SKU ${product.sku} tidak ditemukan.` }, 400);
  }

  const statements: D1PreparedStatement[] = [];
  const now = nowWibIso();
  for (const product of products) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO products (category_id, name, sku, base_unit, stock_base, min_stock_base, cost_price_per_base, image_url, is_active, created_at)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?, 1, ?)`
      ).bind(
        product.categoryId,
        product.name,
        product.sku,
        product.baseUnit,
        product.minStockBase,
        product.costPrice,
        product.imageUrl,
        now
      )
    );
  }

  // Insert products first so their generated IDs are available for unit and movement rows.
  const inserted = await c.env.DB.batch(statements);
  const followUp: D1PreparedStatement[] = [];
  for (let i = 0; i < products.length; i++) {
    const productId = Number(inserted[i]?.meta.last_row_id);
    const product = products[i];
    followUp.push(
      c.env.DB.prepare(
        `INSERT INTO branch_inventory (branch_id, product_id, stock_base)
         SELECT id, ?, CASE WHEN id = ? THEN ? ELSE 0 END FROM branches WHERE is_active = 1`
      ).bind(productId, branchId, product.stockBase)
    );
    for (const unit of product.units) {
      followUp.push(
        c.env.DB.prepare(
          "INSERT INTO product_units (product_id, unit_name, conversion_qty, sell_price) VALUES (?, ?, ?, ?)"
        ).bind(productId, unit.unit_name.trim(), Number(unit.conversion_qty), Number(unit.sell_price))
      );
    }
    if (product.stockBase !== 0) {
      followUp.push(
        c.env.DB.prepare(
          "INSERT INTO stock_movements (branch_id, product_id, user_id, type, base_qty_change, notes, created_at) VALUES (?, ?, ?, 'in', ?, ?, ?)"
        ).bind(branchId, productId, user.sub, product.stockBase, "Stok awal dari impor massal", now)
      );
    }
  }
  for (let i = 0; i < followUp.length; i += 100) {
    await c.env.DB.batch(followUp.slice(i, i + 100));
  }

  return c.json({ imported: products.length }, 201);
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
  const branchId = c.get("branchId");
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{
    type?: "in" | "adjustment";
    qty?: number;
    conversion_qty?: number;
    unit_label?: string;
    notes?: string;
  }>();

  const product = await c.env.DB.prepare(
    `SELECT p.id, p.name, p.base_unit, COALESCE(bi.stock_base, 0) AS stock_base
     FROM products p
     LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.branch_id = ?
     WHERE p.id = ?`
  )
    .bind(branchId, id)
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
    c.env.DB.prepare(
      "UPDATE branch_inventory SET stock_base = stock_base + ? WHERE branch_id = ? AND product_id = ?"
    ).bind(baseChange, branchId, id),
    c.env.DB.prepare(
      "INSERT INTO stock_movements (branch_id, product_id, user_id, type, base_qty_change, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(branchId, id, user.sub, type, baseChange, noteText, nowWibIso()),
  ]);

  return c.json({ success: true, stock_base: nextStock });
});

productRoutes.get("/products/:id/movements", async (c) => {
  const id = Number(c.req.param("id"));
  const branchId = c.get("branchId");
  const { results } = await c.env.DB.prepare(
    `SELECT sm.id, sm.type, sm.base_qty_change, sm.notes, sm.created_at, u.name AS user_name
     FROM stock_movements sm
     JOIN users u ON u.id = sm.user_id
     WHERE sm.product_id = ? AND sm.branch_id = ?
     ORDER BY sm.id DESC
     LIMIT 50`
  )
    .bind(id, branchId)
    .all();
  return c.json({ movements: results });
});
