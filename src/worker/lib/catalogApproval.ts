// Tahap 3F1: validasi payload terstruktur dan applier domain untuk
// approval harga/katalog (price_change, new_product, new_category).
// Semua applier bersifat aditif dan dikondisikan pada approval yang
// benar-benar dimenangkan (status approved + decided_by aktor yang sama)
// sehingga decide konkurren tidak menerapkan domain dua kali.

export type CatalogRequestType = "price_change" | "new_product" | "new_category";

export type CatalogValidationResult =
  | { ok: true; payload: Record<string, unknown>; title: string; summary: string }
  | { ok: false; status: number; error: string; code: string; details?: unknown };

type Row = Record<string, unknown>;

// Kunci terlarang: data moneter sensitif yang tidak boleh berasal dari
// pengajuan kasir/pengganti. Dicocokkan secara persis setelah normalisasi
// (lowercase + buang _/-/spasi), jadi min_stock_base TIDAK ikut tertolak.
const SENSITIVE_KEYS = new Set([
  "costpriceperbase",
  "avgcostperbase",
  "unitcost",
  "totalhpp",
  "hpp",
  "costprice",
  "cost",
  "purchaseprice",
  "purchasecost",
  "buyprice",
  "hargabeli",
  "hargapembelian",
  "modal",
  "laba_kotor",
  "labakotor",
  "margin",
  "profit",
  "grossprofit",
  "netprofit",
  "supplierdebt",
  "utangsupplier",
  "totalpembelian",
  "purchase_total",
  "purchasetotal",
  "diskonpembelian",
  "purchase_discount",
  "purchase discount",
  "freight",
  "shippingcost",
  "ongkir",
  "ongkoskirim",
  "payment",
  "paymentamount",
  "paidamount",
  "pembayaran",
  "stockbase",
  "initialstock",
  "initialstockbase",
  "stokawal",
  "stokawalbernilai",
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[\s_\-]/g, "");
}

export function findSensitiveKey(value: unknown, path = ""): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findSensitiveKey(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Row)) {
      const norm = normalizeKey(k);
      if (SENSITIVE_KEYS.has(norm)) return path ? `${path}.${k}` : k;
      const hit = findSensitiveKey(v, path ? `${path}.${k}` : k);
      if (hit) return hit;
    }
  }
  return null;
}

export function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function positiveInt(value: unknown): number | null {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function nonNegativeInt(value: unknown, fallback: number): number | null {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function validHttpUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (v.length > 500) return null;
  return /^https?:\/\/[^\s]+$/i.test(v) ? v : null;
}

async function pendingPayloads(db: D1Database, type: CatalogRequestType): Promise<Row[]> {
  const { results } = await db
    .prepare("SELECT payload_json FROM approval_requests WHERE request_type = ? AND status = 'pending'")
    .bind(type)
    .all<{ payload_json: string }>();
  const out: Row[] = [];
  for (const r of results) {
    try {
      const parsed = JSON.parse(r.payload_json || "{}") as Row;
      out.push(parsed);
    } catch {
      // abaikan payload lama yang tidak valid
    }
  }
  return out;
}

// ---------------- Price change ----------------

interface PriceItem {
  product_id: number;
  product_name: string;
  unit_id: number;
  unit_name: string;
  old_sell_price: number;
  new_sell_price: number;
}

async function validatePriceChange(
  db: D1Database,
  rawPayload: unknown
): Promise<CatalogValidationResult> {
  const p = (rawPayload ?? {}) as Row;
  const rawItems = Array.isArray(p.items) ? p.items : null;
  if (!rawItems || rawItems.length < 1 || rawItems.length > 20) {
    return { ok: false, status: 400, code: "INVALID_PRICE_ITEMS", error: "Item harga harus 1–20 baris." };
  }

  const items: PriceItem[] = [];
  const seenUnits = new Set<number>();

  for (const raw of rawItems) {
    const it = (raw ?? {}) as Row;
    const productId = positiveInt(it.product_id);
    const unitId = positiveInt(it.unit_id);
    const newPrice = positiveInt(it.new_sell_price);
    if (!productId || !unitId || !newPrice) {
      return { ok: false, status: 400, code: "INVALID_PRICE_ITEM", error: "product_id, unit_id, dan new_sell_price bilangan bulat positif wajib diisi." };
    }
    if (seenUnits.has(unitId)) {
      return { ok: false, status: 400, code: "DUPLICATE_UNIT_IN_REQUEST", error: "Unit yang sama tidak boleh muncul dua kali dalam satu pengajuan." };
    }

    const unit = await db
      .prepare(
        `SELECT pu.id AS unit_id, pu.unit_name, pu.sell_price, pu.product_id, p.name AS product_name, p.is_active
         FROM product_units pu JOIN products p ON p.id = pu.product_id
         WHERE pu.id = ?`
      )
      .bind(unitId)
      .first<{ unit_id: number; unit_name: string; sell_price: number; product_id: number; product_name: string; is_active: number }>();

    if (!unit || unit.product_id !== productId) {
      return { ok: false, status: 400, code: "PRICE_UNIT_NOT_FOUND", error: "Unit tidak ditemukan atau bukan milik produk tersebut." };
    }
    if (unit.is_active !== 1) {
      return { ok: false, status: 400, code: "PRODUCT_INACTIVE", error: "Produk sedang nonaktif." };
    }
    if (Number(unit.sell_price) === newPrice) {
      return { ok: false, status: 400, code: "PRICE_UNCHANGED", error: `Harga baru untuk ${unit.product_name} (${unit.unit_name}) sama dengan harga saat ini.` };
    }
    seenUnits.add(unitId);
    items.push({
      product_id: productId,
      product_name: unit.product_name,
      unit_id: unitId,
      unit_name: unit.unit_name,
      old_sell_price: Number(unit.sell_price),
      new_sell_price: newPrice,
    });
  }

  // Tidak boleh ada pengajuan pending lain untuk unit yang sama.
  const pending = await pendingPayloads(db, "price_change");
  for (const pp of pending) {
    const pItems = Array.isArray(pp.items) ? (pp.items as Row[]) : [];
    for (const pi of pItems) {
      const pendingUnit = Number((pi as Row).unit_id);
      if (seenUnits.has(pendingUnit)) {
        return { ok: false, status: 409, code: "PRICE_PENDING_DUPLICATE", error: "Masih ada pengajuan perubahan harga pending untuk salah satu unit yang sama." };
      }
    }
  }

  const payload: Row = { items };
  const title = `Usulan perubahan harga ${items.length} unit`;
  const summary = items
    .slice(0, 6)
    .map((i) => `${i.product_name} · ${i.unit_name}: Rp${i.old_sell_price} → Rp${i.new_sell_price}`)
    .join("; ");
  return { ok: true, payload, title, summary: summary.slice(0, 1000) };
}

// ---------------- New category ----------------

async function validateNewCategory(db: D1Database, rawPayload: unknown): Promise<CatalogValidationResult> {
  const p = (rawPayload ?? {}) as Row;
  const name = typeof p.name === "string" ? normalizeName(p.name) : "";
  if (name.length < 2 || name.length > 100) {
    return { ok: false, status: 400, code: "INVALID_CATEGORY_NAME", error: "Nama kategori wajib 2–100 karakter." };
  }

  const existing = await db.prepare("SELECT 1 AS x FROM categories WHERE LOWER(name) = LOWER(?) LIMIT 1").bind(name).first();
  if (existing) {
    return { ok: false, status: 409, code: "CATEGORY_EXISTS", error: "Kategori dengan nama tersebut sudah ada." };
  }
  const pending = await pendingPayloads(db, "new_category");
  const norm = name.toLowerCase();
  if (pending.some((pp) => typeof pp.name === "string" && normalizeName(String(pp.name)).toLowerCase() === norm)) {
    return { ok: false, status: 409, code: "CATEGORY_PENDING_DUPLICATE", error: "Pengajuan kategori dengan nama yang sama masih pending." };
  }

  return { ok: true, payload: { name }, title: `Usulan kategori baru: ${name}`, summary: `Kategori baru "${name}" menunggu persetujuan owner.` };
}

// ---------------- New product ----------------

async function validateNewProduct(db: D1Database, rawPayload: unknown): Promise<CatalogValidationResult> {
  const p = (rawPayload ?? {}) as Row;
  const name = typeof p.name === "string" ? p.name.trim() : "";
  const sku = typeof p.sku === "string" ? p.sku.trim().toUpperCase() : "";
  if (name.length < 2 || name.length > 160) {
    return { ok: false, status: 400, code: "INVALID_PRODUCT_NAME", error: "Nama produk wajib 2–160 karakter." };
  }
  if (!sku || sku.length > 100) {
    return { ok: false, status: 400, code: "INVALID_SKU", error: "SKU wajib diisi (maks 100 karakter)." };
  }
  const categoryId = positiveInt(p.category_id);
  if (!categoryId) {
    return { ok: false, status: 400, code: "INVALID_CATEGORY", error: "category_id wajib berupa bilangan bulat positif." };
  }
  const category = await db.prepare("SELECT id FROM categories WHERE id = ?").bind(categoryId).first();
  if (!category) {
    return { ok: false, status: 400, code: "CATEGORY_NOT_FOUND", error: "Kategori tidak ditemukan." };
  }

  const baseUnit = typeof p.base_unit === "string" && p.base_unit.trim() ? p.base_unit.trim().slice(0, 20) : "kg";
  const minStock = nonNegativeInt(p.min_stock, 0);
  if (minStock === null) {
    return { ok: false, status: 400, code: "INVALID_MIN_STOCK", error: "min_stock harus bilangan bulat tidak negatif." };
  }
  const imageUrl = validHttpUrl(p.image_url);
  if (imageUrl === null) {
    return { ok: false, status: 400, code: "INVALID_IMAGE_URL", error: "image_url harus berupa tautan http/https yang valid." };
  }

  const rawUnits = Array.isArray(p.units) ? p.units : [];
  if (rawUnits.length < 1 || rawUnits.length > 50) {
    return { ok: false, status: 400, code: "INVALID_UNITS", error: "Produk wajib memiliki 1–50 satuan jual." };
  }
  const units: Array<{ unit_name: string; conversion_qty: number; sell_price: number }> = [];
  const unitNames = new Set<string>();
  for (const raw of rawUnits) {
    const u = (raw ?? {}) as Row;
    const unitName = typeof u.unit_name === "string" ? u.unit_name.trim() : "";
    const conversion = Number(u.conversion_qty);
    const sellPrice = positiveInt(u.sell_price);
    if (!unitName || unitName.length > 30) {
      return { ok: false, status: 400, code: "INVALID_UNIT_NAME", error: "Nama satuan wajib diisi (maks 30 karakter)." };
    }
    if (!Number.isFinite(conversion) || conversion <= 0) {
      return { ok: false, status: 400, code: "INVALID_CONVERSION", error: "Konversi satuan harus angka lebih dari 0." };
    }
    if (!sellPrice) {
      return { ok: false, status: 400, code: "INVALID_SELL_PRICE", error: "Harga jual satuan harus bilangan bulat lebih dari 0." };
    }
    const key = unitName.toLowerCase();
    if (unitNames.has(key)) {
      return { ok: false, status: 400, code: "DUPLICATE_UNIT_NAME", error: `Nama satuan "${unitName}" dobel dalam satu produk.` };
    }
    unitNames.add(key);
    units.push({ unit_name: unitName, conversion_qty: conversion, sell_price: sellPrice });
  }

  const skuExists = await db.prepare("SELECT 1 AS x FROM products WHERE UPPER(sku) = UPPER(?) LIMIT 1").bind(sku).first();
  if (skuExists) {
    return { ok: false, status: 409, code: "SKU_EXISTS", error: `SKU ${sku} sudah terdaftar.` };
  }
  const pending = await pendingPayloads(db, "new_product");
  if (pending.some((pp) => typeof pp.sku === "string" && pp.sku.trim().toUpperCase() === sku)) {
    return { ok: false, status: 409, code: "SKU_PENDING_DUPLICATE", error: "Pengajuan produk dengan SKU yang sama masih pending." };
  }

  const notes = typeof p.notes === "string" ? p.notes.trim().slice(0, 1000) : "";
  const payload: Row = {
    name,
    sku,
    category_id: categoryId,
    base_unit: baseUnit,
    units,
    min_stock: minStock,
    image_url: imageUrl,
  };
  if (notes) payload.notes = notes;

  const unitSummary = units.slice(0, 4).map((u) => `${u.unit_name} Rp${u.sell_price}`).join(", ");
  return {
    ok: true,
    payload,
    title: `Usulan produk baru: ${name} (${sku})`.slice(0, 160),
    summary: `SKU ${sku} · ${units.length} satuan (${unitSummary}) menunggu persetujuan owner.`.slice(0, 1000),
  };
}

export async function validateCatalogSubmission(
  db: D1Database,
  type: CatalogRequestType,
  rawPayload: unknown
): Promise<CatalogValidationResult> {
  const sensitive = findSensitiveKey(rawPayload);
  if (sensitive) {
    return {
      ok: false,
      status: 400,
      code: "SENSITIVE_FIELD_FORBIDDEN",
      error: `Field ${sensitive} tidak boleh disertakan dalam pengajuan (data HPP/harga beli/pembayaran/stok awal bersifat sensitif).`,
      details: { field: sensitive },
    };
  }
  if (type === "price_change") return validatePriceChange(db, rawPayload);
  if (type === "new_category") return validateNewCategory(db, rawPayload);
  return validateNewProduct(db, rawPayload);
}

// ---------------- Konlik saat decide ----------------

export type CatalogConflict = Extract<CatalogValidationResult, { ok: false }>;

export async function detectDecisionConflict(
  db: D1Database,
  type: CatalogRequestType,
  payload: Row
): Promise<CatalogConflict | null> {
  if (type === "price_change") {
    const items = Array.isArray(payload.items) ? (payload.items as Row[]) : [];
    for (const raw of items) {
      const item = raw as unknown as PriceItem;
      const unit = await db
        .prepare(
          `SELECT pu.sell_price, pu.product_id, p.is_active
           FROM product_units pu JOIN products p ON p.id = pu.product_id WHERE pu.id = ?`
        )
        .bind(item.unit_id)
        .first<{ sell_price: number; product_id: number; is_active: number }>();
      if (!unit || unit.product_id !== item.product_id || unit.is_active !== 1) {
        return { ok: false, status: 409, code: "PRICE_CONFLICT", error: "Produk/unit pengajuan harga sudah tidak valid sebelum approval." };
      }
      if (Number(unit.sell_price) !== Number(item.old_sell_price)) {
        return {
          ok: false,
          status: 409,
          code: "PRICE_CONFLICT",
          error: `Harga ${item.product_name} · ${item.unit_name} berubah sejak pengajuan (Rp${item.old_sell_price} → Rp${unit.sell_price}). Pengajuan tetap pending.`,
          details: { unit_id: item.unit_id, old_sell_price: item.old_sell_price, current_sell_price: Number(unit.sell_price) },
        };
      }
    }
    return null;
  }
  if (type === "new_category") {
    const name = String(payload.name ?? "");
    const existing = await db.prepare("SELECT 1 FROM categories WHERE LOWER(name) = LOWER(?) LIMIT 1").bind(name).first();
    if (existing) {
      return { ok: false, status: 409, code: "CATEGORY_CONFLICT", error: "Kategori dengan nama tersebut sudah dibuat pihak lain. Pengajuan tetap pending." };
    }
    return null;
  }
  // new_product
  const sku = String(payload.sku ?? "");
  const skuRow = await db.prepare("SELECT id FROM products WHERE UPPER(sku) = UPPER(?) LIMIT 1").bind(sku).first<{ id: number }>();
  if (skuRow) {
    return { ok: false, status: 409, code: "PRODUCT_CONFLICT", error: `SKU ${sku} sudah dipakai sebelum approval. Pengajuan tetap pending.` };
  }
  const categoryId = positiveInt(payload.category_id);
  const category = categoryId ? await db.prepare("SELECT id FROM categories WHERE id = ?").bind(categoryId).first() : null;
  if (!category) {
    return { ok: false, status: 409, code: "PRODUCT_CONFLICT", error: "Kategori produk sudah tidak tersedia. Pengajuan tetap pending." };
  }
  return null;
}

// ---------------- Statement domain atomik ----------------

export function catalogDomainStatements(
  db: D1Database,
  type: CatalogRequestType,
  payload: Row,
  approvalId: number,
  actorSub: number,
  now: string
): D1PreparedStatement[] {
  // Setiap write dikondisikan pada approval yang sudah approved oleh aktor
  // yang sama pada transaksi ini, sehingga decide konkurren tidak double-apply.
  const approvedGuard = `EXISTS (SELECT 1 FROM approval_requests ar WHERE ar.id = ? AND ar.status = 'approved' AND ar.decided_by = ?)`;

  if (type === "price_change") {
    const items = Array.isArray(payload.items) ? (payload.items as unknown as PriceItem[]) : [];
    return items.map((i) =>
      db
        .prepare(
          `UPDATE product_units SET sell_price = ?
           WHERE id = ? AND product_id = ? AND ${approvedGuard}`
        )
        .bind(i.new_sell_price, i.unit_id, i.product_id, approvalId, actorSub)
    );
  }

  if (type === "new_category") {
    const name = String(payload.name);
    return [
      db
        .prepare(
          `INSERT INTO categories (name)
           SELECT ?
           WHERE NOT EXISTS (SELECT 1 FROM categories WHERE LOWER(name) = LOWER(?))
             AND ${approvedGuard}`
        )
        .bind(name, name, approvalId, actorSub),
    ];
  }

  // new_product
  const units = Array.isArray(payload.units)
    ? (payload.units as Array<{ unit_name: string; conversion_qty: number; sell_price: number }>)
    : [];
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO products
           (category_id, name, sku, base_unit, stock_base, min_stock_base,
            cost_price_per_base, is_active, image_url, created_at)
         SELECT ?, ?, ?, ?, 0, ?, 0, 1, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM products WHERE UPPER(sku) = UPPER(?))
           AND ${approvedGuard}`
      )
      .bind(
        Number(payload.category_id),
        String(payload.name),
        String(payload.sku),
        String(payload.base_unit || "kg"),
        Number(payload.min_stock ?? 0),
        String(payload.image_url ?? ""),
        now,
        String(payload.sku),
        approvalId,
        actorSub
      ),
  ];

  for (const u of units) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO product_units (product_id, unit_name, conversion_qty, sell_price)
           SELECT p.id, ?, ?, ? FROM products p
           WHERE p.sku = ? AND ${approvedGuard}`
        )
        .bind(u.unit_name, u.conversion_qty, u.sell_price, String(payload.sku), approvalId, actorSub)
    );
  }

  // Satu baris inventori stok/HPP 0 per cabang untuk produk baru.
  stmts.push(
    db
      .prepare(
        `INSERT INTO branch_inventory (branch_id, product_id, stock_base, avg_cost_per_base, cost_source, cost_updated_at)
         SELECT b.id, p.id, 0, 0, 'approval_new_product', ?
         FROM branches b CROSS JOIN products p
         WHERE p.sku = ?
           AND NOT EXISTS (SELECT 1 FROM branch_inventory bi WHERE bi.branch_id = b.id AND bi.product_id = p.id)
           AND ${approvedGuard}`
      )
      .bind(now, String(payload.sku), approvalId, actorSub)
  );

  return stmts;
}
