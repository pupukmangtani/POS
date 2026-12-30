import { Hono } from "hono";
import type { TokenPayload } from "../lib/auth";
import { invoiceDatePartWib, nowWibIso } from "../lib/time";
import { requireAuth, requireBranch, type AppEnv } from "../middleware/auth";

export const purchaseRoutes = new Hono<AppEnv>();

purchaseRoutes.use("*", requireAuth, requireBranch);

const MAX_ITEMS = 20;
const MAX_AMOUNT = Number.MAX_SAFE_INTEGER;
const EPSILON = 0.000001;
const PURCHASE_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
const PAYMENT_METHODS = ["tunai", "transfer", "qris", "utang_supplier"] as const;
const SUBMITTER_FIELDS = ["supplier_id", "supplier_name", "items", "notes"] as const;
const OWNER_FIELDS = [
  ...SUBMITTER_FIELDS,
  "header_discount",
  "freight",
  "payment_method",
  "paid_amount",
  "due_date",
] as const;
const SUBMITTER_ITEM_FIELDS = ["product_id", "unit_id", "qty"] as const;
const OWNER_ITEM_FIELDS = [
  ...SUBMITTER_ITEM_FIELDS,
  "unit_purchase_price",
  "item_discount",
] as const;

type PurchaseItemInput = {
  product_id?: unknown;
  unit_id?: unknown;
  qty?: unknown;
  unit_purchase_price?: unknown;
  item_discount?: unknown;
};

type PurchaseBody = Record<string, unknown> & {
  supplier_id?: unknown;
  supplier_name?: unknown;
  items?: unknown;
  notes?: unknown;
  header_discount?: unknown;
  freight?: unknown;
  payment_method?: unknown;
  paid_amount?: unknown;
  due_date?: unknown;
};

type PurchaseItemDraft = {
  productId: number;
  productName: string;
  unitName: string;
  conversionQty: number;
  qty: number;
  baseQty: number;
  unitPurchasePrice: number | null;
  itemDiscount: number;
  headerDiscountAllocation: number;
  netAmount: number | null;
  netCostPerBase: number | null;
  position: number;
};

type PurchaseAmounts = {
  grossSubtotal: number;
  itemDiscountTotal: number;
  headerDiscount: number;
  netItemTotal: number;
  freight: number;
  totalAmount: number;
  paymentMethod: (typeof PAYMENT_METHODS)[number];
  paidAmount: number;
  supplierDebt: number;
  paymentStatus: "unpaid" | "partial" | "paid";
  dueDate: string | null;
};

type PurchaseRow = {
  id: number;
  purchase_code: string;
  branch_id: number;
  branch_name: string;
  supplier_id: number | null;
  supplier_name_snapshot: string | null;
  supplier_current_name: string | null;
  requested_by: number;
  requested_by_name: string;
  requested_by_username: string;
  requester_role: "owner" | "kasir";
  status: (typeof PURCHASE_STATUSES)[number];
  notes: string;
  gross_subtotal: number | null;
  item_discount_total: number | null;
  header_discount: number | null;
  net_item_total: number | null;
  freight: number | null;
  total_amount: number | null;
  payment_method: (typeof PAYMENT_METHODS)[number] | null;
  paid_amount: number | null;
  supplier_debt: number | null;
  payment_status: "unpaid" | "partial" | "paid" | null;
  due_date: string | null;
  reviewed_by: number | null;
  reviewer_name: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  cancelled_by: number | null;
  cancelled_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

type PurchaseItemRow = {
  id: number;
  purchase_id: number;
  product_id: number;
  product_name_snapshot: string;
  unit_name_snapshot: string;
  conversion_qty: number;
  qty: number;
  base_qty: number;
  unit_purchase_price: number | null;
  item_discount: number;
  header_discount_allocation: number;
  net_amount: number | null;
  net_cost_per_base: number | null;
  position: number;
};

type PurchaseSupplier = {
  id: number | null;
  name: string | null;
};

function isOwnerNormal(user: TokenPayload): boolean {
  return user.role === "owner" && user.mode === "normal";
}

function isSubmitter(user: TokenPayload): boolean {
  return user.role === "kasir" || user.mode === "substitute";
}

function positiveId(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string" && /^[1-9]\d*$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function finiteAmount(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= MAX_AMOUNT ? parsed : null;
}

function hasOnlyKeys(body: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(body).every((key) => allowed.includes(key));
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function nextDateKey(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

function normalizeNotes(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const notes = value.trim();
  return notes.length <= 1000 ? notes : null;
}

function validateCashierPayload(body: PurchaseBody): boolean {
  if (!hasOnlyKeys(body, SUBMITTER_FIELDS)) return false;
  if (!Array.isArray(body.items)) return false;
  return body.items.every(
    (item) =>
      item !== null &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      hasOnlyKeys(item as Record<string, unknown>, SUBMITTER_ITEM_FIELDS)
  );
}

async function resolveSupplier(
  db: D1Database,
  supplierIdInput: unknown,
  supplierNameInput: unknown
): Promise<{ supplier: PurchaseSupplier | null; error: string | null }> {
  const hasId = supplierIdInput !== undefined && supplierIdInput !== null && supplierIdInput !== "";
  const freeName =
    supplierNameInput === undefined || supplierNameInput === null
      ? ""
      : typeof supplierNameInput === "string"
        ? supplierNameInput.trim()
        : null;
  if (freeName === null || (hasId && freeName)) {
    return { supplier: null, error: "Data supplier tidak valid." };
  }

  if (hasId) {
    const supplierId = positiveId(supplierIdInput);
    if (!supplierId) return { supplier: null, error: "Supplier tidak valid." };
    const supplier = await db
      .prepare("SELECT id, name FROM suppliers WHERE id = ? AND is_active = 1")
      .bind(supplierId)
      .first<{ id: number; name: string }>();
    if (!supplier) return { supplier: null, error: "Supplier aktif tidak ditemukan." };
    return { supplier: { id: supplier.id, name: supplier.name }, error: null };
  }

  if (freeName && freeName.length > 160) {
    return { supplier: null, error: "Nama supplier maksimal 160 karakter." };
  }
  return {
    supplier: freeName ? { id: null, name: freeName } : null,
    error: null,
  };
}

async function resolveItems(
  db: D1Database,
  branchId: number,
  input: unknown,
  priced: boolean,
  submitter: boolean
): Promise<{ items: PurchaseItemDraft[] | null; error: string | null; status: number }> {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_ITEMS) {
    return {
      items: null,
      error: `Pembelian harus memiliki 1 sampai ${MAX_ITEMS} item.`,
      status: 400,
    };
  }

  const items: PurchaseItemDraft[] = [];
  for (let position = 0; position < input.length; position++) {
    const raw = input[position];
    if (
      raw === null ||
      typeof raw !== "object" ||
      Array.isArray(raw) ||
      !hasOnlyKeys(
        raw as Record<string, unknown>,
        submitter ? SUBMITTER_ITEM_FIELDS : OWNER_ITEM_FIELDS
      )
    ) {
      return {
        items: null,
        error: submitter
          ? "Data pengajuan kasir hanya boleh memuat produk, satuan, dan jumlah."
          : "Data item pembelian tidak valid.",
        status: 400,
      };
    }

    const item = raw as PurchaseItemInput;
    const productId = positiveId(item.product_id);
    const unitId = positiveId(item.unit_id);
    const qty = finiteAmount(item.qty);
    if (!productId || !unitId || qty === null || qty <= 0) {
      return { items: null, error: "Produk, satuan, atau jumlah item tidak valid.", status: 400 };
    }

    const product = await db
      .prepare(
        `SELECT p.id, p.name, p.is_active, pu.unit_name, pu.conversion_qty,
                bi.product_id AS inventory_product_id
         FROM products p
         JOIN product_units pu ON pu.product_id = p.id
         LEFT JOIN branch_inventory bi
           ON bi.product_id = p.id AND bi.branch_id = ?
         WHERE p.id = ? AND pu.id = ?`
      )
      .bind(branchId, productId, unitId)
      .first<{
        id: number;
        name: string;
        is_active: number;
        unit_name: string;
        conversion_qty: number;
        inventory_product_id: number | null;
      }>();
    if (!product) {
      return { items: null, error: "Produk atau satuan tidak ditemukan.", status: 404 };
    }
    if (product.is_active !== 1) {
      return { items: null, error: "Produk tidak aktif.", status: 409 };
    }
    if (product.inventory_product_id === null) {
      return { items: null, error: "Inventori produk untuk cabang belum disiapkan.", status: 409 };
    }
    if (!Number.isFinite(product.conversion_qty) || product.conversion_qty <= 0) {
      return { items: null, error: "Konversi satuan produk tidak valid.", status: 409 };
    }

    const baseQty = qty * product.conversion_qty;
    if (!Number.isFinite(baseQty) || baseQty <= 0 || baseQty > MAX_AMOUNT) {
      return { items: null, error: "Jumlah satuan dasar tidak valid.", status: 400 };
    }

    let unitPurchasePrice: number | null = null;
    let itemDiscount = 0;
    if (priced) {
      unitPurchasePrice = finiteAmount(item.unit_purchase_price);
      itemDiscount = finiteAmount(item.item_discount ?? 0) ?? -1;
      if (unitPurchasePrice === null || itemDiscount < 0) {
        return { items: null, error: "Harga beli atau diskon item tidak valid.", status: 400 };
      }
      const grossLine = qty * unitPurchasePrice;
      if (
        !Number.isFinite(grossLine) ||
        grossLine > MAX_AMOUNT ||
        itemDiscount > grossLine + EPSILON
      ) {
        return { items: null, error: "Diskon item tidak boleh melebihi nilai kotor item.", status: 400 };
      }
    }

    items.push({
      productId,
      productName: product.name,
      unitName: product.unit_name,
      conversionQty: product.conversion_qty,
      qty,
      baseQty,
      unitPurchasePrice,
      itemDiscount,
      headerDiscountAllocation: 0,
      netAmount: null,
      netCostPerBase: null,
      position,
    });
  }

  return { items, error: null, status: 200 };
}

function calculateAmounts(
  items: PurchaseItemDraft[],
  body: PurchaseBody,
  supplier: PurchaseSupplier | null
): { amounts: PurchaseAmounts | null; error: string | null } {
  const headerDiscount = finiteAmount(body.header_discount ?? 0);
  const freight = finiteAmount(body.freight ?? 0);
  if (headerDiscount === null || freight === null) {
    return { amounts: null, error: "Diskon header atau ongkir tidak valid." };
  }

  let grossSubtotal = 0;
  let itemDiscountTotal = 0;
  let weightedBaseSubtotal = 0;
  for (const item of items) {
    if (item.unitPurchasePrice === null) {
      return { amounts: null, error: "Harga beli semua item wajib diisi owner." };
    }
    const grossLine = item.qty * item.unitPurchasePrice;
    const remainingLine = grossLine - item.itemDiscount;
    if (
      !Number.isFinite(grossLine) ||
      !Number.isFinite(remainingLine) ||
      remainingLine < -EPSILON
    ) {
      return { amounts: null, error: "Nilai item pembelian tidak valid." };
    }
    grossSubtotal += grossLine;
    itemDiscountTotal += item.itemDiscount;
    weightedBaseSubtotal += Math.max(0, remainingLine);
  }

  if (
    ![grossSubtotal, itemDiscountTotal, weightedBaseSubtotal].every(Number.isFinite) ||
    grossSubtotal > MAX_AMOUNT ||
    itemDiscountTotal > MAX_AMOUNT ||
    headerDiscount > weightedBaseSubtotal + EPSILON
  ) {
    return { amounts: null, error: "Diskon header melebihi nilai bersih item." };
  }

  let lastPositiveWeight = -1;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const lineWeight =
      item.qty * (item.unitPurchasePrice ?? 0) - item.itemDiscount;
    if (lineWeight > 0) lastPositiveWeight = i;
  }

  let remainingHeaderDiscount = headerDiscount;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const grossLine = item.qty * (item.unitPurchasePrice ?? 0);
    const lineBeforeHeader = Math.max(0, grossLine - item.itemDiscount);
    const allocation =
      i === lastPositiveWeight
        ? remainingHeaderDiscount
        : weightedBaseSubtotal > 0
          ? (headerDiscount * lineBeforeHeader) / weightedBaseSubtotal
          : 0;
    item.headerDiscountAllocation = Math.max(0, allocation);
    remainingHeaderDiscount -= item.headerDiscountAllocation;
    const netAmount = lineBeforeHeader - item.headerDiscountAllocation;
    if (!Number.isFinite(netAmount) || netAmount < -EPSILON) {
      return { amounts: null, error: "Alokasi diskon header tidak valid." };
    }
    item.netAmount = Math.max(0, netAmount);
    item.netCostPerBase = item.netAmount / item.baseQty;
    if (!Number.isFinite(item.netCostPerBase) || item.netCostPerBase < 0) {
      return { amounts: null, error: "HPP bersih item tidak valid." };
    }
  }

  const netItemTotal = items.reduce((total, item) => total + (item.netAmount ?? 0), 0);
  const totalAmount = netItemTotal + freight;
  if (
    !Number.isFinite(netItemTotal) ||
    !Number.isFinite(totalAmount) ||
    netItemTotal > MAX_AMOUNT ||
    totalAmount > MAX_AMOUNT
  ) {
    return { amounts: null, error: "Total pembelian tidak valid." };
  }

  const rawMethod = body.payment_method;
  if (typeof rawMethod !== "string" || !PAYMENT_METHODS.includes(rawMethod as PurchaseAmounts["paymentMethod"])) {
    return { amounts: null, error: "Metode pembayaran tidak valid." };
  }
  const paymentMethod = rawMethod as PurchaseAmounts["paymentMethod"];
  let paidAmount =
    body.paid_amount === undefined
      ? paymentMethod === "utang_supplier"
        ? 0
        : totalAmount
      : finiteAmount(body.paid_amount);
  if (paidAmount === null || paidAmount > totalAmount + EPSILON) {
    return { amounts: null, error: "Jumlah pembayaran tidak valid." };
  }
  if (paymentMethod !== "utang_supplier" && Math.abs(paidAmount - totalAmount) > EPSILON) {
    return { amounts: null, error: "Pembayaran selain utang supplier harus lunas." };
  }
  if (paidAmount > totalAmount) paidAmount = totalAmount;

  let supplierDebt = totalAmount - paidAmount;
  if (supplierDebt < EPSILON) supplierDebt = 0;
  if (supplierDebt > 0 && (!supplier?.id || !isDateKey(body.due_date))) {
    return {
      amounts: null,
      error: "Supplier terdaftar dan tanggal jatuh tempo wajib diisi bila masih ada utang.",
    };
  }
  const hasDueDate =
    body.due_date !== undefined && body.due_date !== null && body.due_date !== "";
  if (hasDueDate && !isDateKey(body.due_date)) {
    return { amounts: null, error: "Tanggal jatuh tempo harus berformat YYYY-MM-DD." };
  }
  const dueDate = hasDueDate && isDateKey(body.due_date) ? body.due_date : null;
  const paymentStatus: PurchaseAmounts["paymentStatus"] =
    supplierDebt === 0 ? "paid" : paidAmount === 0 ? "unpaid" : "partial";

  return {
    amounts: {
      grossSubtotal,
      itemDiscountTotal,
      headerDiscount,
      netItemTotal,
      freight,
      totalAmount,
      paymentMethod,
      paidAmount,
      supplierDebt,
      paymentStatus,
      dueDate,
    },
    error: null,
  };
}

function purchaseAuditStatement(
  db: D1Database,
  actor: TokenPayload,
  action: string,
  purchase: {
    id: number;
    purchaseCode: string;
    branchId: number;
    status: string;
    supplierId: number | null;
    itemCount: number;
    targetUserId?: number | null;
    targetUsername?: string | null;
  },
  createdAt: string
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_logs
       (actor_user_id, actor_username, actor_role, action, target_user_id,
        target_username, branch_id, session_id, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      actor.sub,
      actor.username,
      actor.role,
      action,
      purchase.targetUserId ?? null,
      purchase.targetUsername ?? null,
      purchase.branchId,
      actor.session_id,
      JSON.stringify({
        purchase_id: purchase.id,
        purchase_code: purchase.purchaseCode,
        branch_id: purchase.branchId,
        status: purchase.status,
        supplier_id: purchase.supplierId,
        item_count: purchase.itemCount,
      }),
      createdAt
    );
}

function purchaseAuditByCodeStatement(
  db: D1Database,
  actor: TokenPayload,
  branchId: number,
  purchaseCode: string,
  itemCount: number,
  createdAt: string
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_logs
       (actor_user_id, actor_username, actor_role, action, branch_id,
        session_id, details_json, created_at)
       SELECT ?, ?, ?, 'purchase_requested', p.branch_id, ?,
              json_object(
                'purchase_id', p.id,
                'purchase_code', p.purchase_code,
                'branch_id', p.branch_id,
                'status', p.status,
                'supplier_id', p.supplier_id,
                'item_count', ?
              ), ?
       FROM purchases p
       WHERE p.purchase_code = ? AND p.branch_id = ?`
    )
    .bind(
      actor.sub,
      actor.username,
      actor.role,
      actor.session_id,
      itemCount,
      createdAt,
      purchaseCode,
      branchId
    );
}

function purchaseRequestNotificationByCodeStatement(
  db: D1Database,
  branchId: number,
  purchaseCode: string,
  requesterName: string,
  createdAt: string
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO notifications
       (recipient_user_id, recipient_role, branch_id, type, title, message,
        reference_type, reference_id, created_at)
       SELECT NULL, 'owner', p.branch_id, 'purchase_requested',
              'Pengajuan pembelian baru',
              ?, 'purchase', CAST(p.id AS TEXT), ?
       FROM purchases p
       WHERE p.purchase_code = ? AND p.branch_id = ?`
    )
    .bind(
      `${requesterName} mengajukan pembelian ${purchaseCode}.`,
      createdAt,
      purchaseCode,
      branchId
    );
}

function purchaseDecisionNotificationStatement(
  db: D1Database,
  params: {
    userId: number;
    branchId: number;
    purchaseId: number;
    purchaseCode: string;
    status: "approved" | "rejected" | "cancelled";
    createdAt: string;
  }
): D1PreparedStatement {
  const title =
    params.status === "approved"
      ? "Pengajuan pembelian disetujui"
      : params.status === "rejected"
        ? "Pengajuan pembelian ditolak"
        : "Pengajuan pembelian dibatalkan";
  return db
    .prepare(
      `INSERT INTO notifications
       (recipient_user_id, recipient_role, branch_id, type, title, message,
        reference_type, reference_id, created_at)
       SELECT u.id, u.role, ?, ?, ?, ?, 'purchase', ?, ?
       FROM users u
       WHERE u.id = ?`
    )
    .bind(
      params.branchId,
      `purchase_${params.status}`,
      title,
      `Pengajuan ${params.purchaseCode} ${params.status}.`,
      String(params.purchaseId),
      params.createdAt,
      params.userId
    );
}

function appendPurchaseGuard(
  statements: D1PreparedStatement[],
  db: D1Database,
  operation: "purchase_transition" | "purchase_inventory" | "supplier_debt"
): void {
  statements.push(
    db
      .prepare(
        "INSERT INTO purchase_atomic_guard (operation, rows_changed) VALUES (?, changes())"
      )
      .bind(operation),
    db.prepare("DELETE FROM purchase_atomic_guard WHERE operation = ?").bind(operation)
  );
}

function isPurchaseGuardError(error: unknown, code: string): boolean {
  return error instanceof Error && error.message.includes(code);
}

function isPurchaseCodeConflict(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes("UNIQUE constraint failed: purchases.purchase_code")
  );
}

function itemInsertStatement(
  db: D1Database,
  purchaseId: number,
  item: PurchaseItemDraft
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO purchase_items
       (purchase_id, product_id, product_name_snapshot, unit_name_snapshot,
        conversion_qty, qty, base_qty, unit_purchase_price, item_discount,
        header_discount_allocation, net_amount, net_cost_per_base, position)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      purchaseId,
      item.productId,
      item.productName,
      item.unitName,
      item.conversionQty,
      item.qty,
      item.baseQty,
      item.unitPurchasePrice,
      item.itemDiscount,
      item.headerDiscountAllocation,
      item.netAmount,
      item.netCostPerBase,
      item.position
    );
}

function itemInsertByCodeStatement(
  db: D1Database,
  purchaseCode: string,
  item: PurchaseItemDraft
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO purchase_items
       (purchase_id, product_id, product_name_snapshot, unit_name_snapshot,
        conversion_qty, qty, base_qty, unit_purchase_price, item_discount,
        header_discount_allocation, net_amount, net_cost_per_base, position)
       SELECT p.id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       FROM purchases p
       WHERE p.purchase_code = ?`
    )
    .bind(
      item.productId,
      item.productName,
      item.unitName,
      item.conversionQty,
      item.qty,
      item.baseQty,
      item.unitPurchasePrice,
      item.itemDiscount,
      item.headerDiscountAllocation,
      item.netAmount,
      item.netCostPerBase,
      item.position,
      purchaseCode
    );
}

async function allocatePurchaseCode(db: D1Database): Promise<string> {
  const prefix = `PB-${invoiceDatePartWib()}-`;
  const row = await db
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(purchase_code, 13) AS INTEGER)), 0) AS max_sequence
       FROM purchases
       WHERE purchase_code LIKE ?`
    )
    .bind(`${prefix}%`)
    .first<{ max_sequence: number }>();
  return `${prefix}${String(Number(row?.max_sequence ?? 0) + 1).padStart(4, "0")}`;
}

const PURCHASE_SELECT = `
  SELECT p.*, b.name AS branch_name, s.name AS supplier_current_name,
         requester.role AS requester_role, reviewer.name AS reviewer_name
  FROM purchases p
  JOIN branches b ON b.id = p.branch_id
  LEFT JOIN suppliers s ON s.id = p.supplier_id
  JOIN users requester ON requester.id = p.requested_by
  LEFT JOIN users reviewer ON reviewer.id = p.reviewed_by
`;

function serializePurchase(row: PurchaseRow, showMoney: boolean) {
  const common = {
    id: row.id,
    purchase_code: row.purchase_code,
    branch_id: row.branch_id,
    branch_name: row.branch_name,
    supplier_id: row.supplier_id,
    supplier_name: row.supplier_name_snapshot ?? row.supplier_current_name,
    requested_by: row.requested_by,
    requested_by_name: row.requested_by_name,
    requested_by_username: row.requested_by_username,
    status: row.status,
    notes: row.notes,
    rejection_reason: row.rejection_reason,
    reviewed_by: row.reviewed_by,
    reviewer_name: row.reviewer_name,
    reviewed_at: row.reviewed_at,
    cancelled_at: row.cancelled_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };

  if (!showMoney) return common;
  return {
    ...common,
    gross_subtotal: row.gross_subtotal,
    item_discount_total: row.item_discount_total,
    header_discount: row.header_discount,
    net_item_total: row.net_item_total,
    freight: row.freight,
    total_amount: row.total_amount,
    payment_method: row.payment_method,
    paid_amount: row.paid_amount,
    supplier_debt: row.supplier_debt,
    payment_status: row.payment_status,
    due_date: row.due_date,
  };
}

function serializePurchaseItem(item: PurchaseItemRow, showMoney: boolean) {
  const common = {
    id: item.id,
    product_id: item.product_id,
    product_name: item.product_name_snapshot,
    unit_name: item.unit_name_snapshot,
    conversion_qty: item.conversion_qty,
    qty: item.qty,
    base_qty: item.base_qty,
    position: item.position,
  };
  if (!showMoney) return common;
  return {
    ...common,
    unit_purchase_price: item.unit_purchase_price,
    item_discount: item.item_discount,
    header_discount_allocation: item.header_discount_allocation,
    net_amount: item.net_amount,
    net_cost_per_base: item.net_cost_per_base,
  };
}

function makeHeaderValues(
  supplier: PurchaseSupplier | null,
  notes: string,
  amounts: PurchaseAmounts | null
) {
  return {
    supplierId: supplier?.id ?? null,
    supplierName: supplier?.name ?? null,
    notes,
    grossSubtotal: amounts?.grossSubtotal ?? null,
    itemDiscountTotal: amounts?.itemDiscountTotal ?? null,
    headerDiscount: amounts?.headerDiscount ?? null,
    netItemTotal: amounts?.netItemTotal ?? null,
    freight: amounts?.freight ?? null,
    totalAmount: amounts?.totalAmount ?? null,
    paymentMethod: amounts?.paymentMethod ?? null,
    paidAmount: amounts?.paidAmount ?? null,
    supplierDebt: amounts?.supplierDebt ?? null,
    paymentStatus: amounts?.paymentStatus ?? null,
    dueDate: amounts?.dueDate ?? null,
  };
}

function parseOwnerPurchaseInput(body: PurchaseBody): string | null {
  if (!hasOnlyKeys(body, OWNER_FIELDS)) return "Data pembelian mengandung field yang tidak didukung.";
  if (body.status !== undefined) return "Status pembelian ditentukan oleh server.";
  if (body.notes !== undefined && typeof body.notes !== "string") {
    return "Catatan pembelian tidak valid.";
  }
  if (normalizeNotes(body.notes) === null) return "Catatan maksimal 1000 karakter.";
  return null;
}

purchaseRoutes.get("/purchases", async (c) => {
  const user = c.get("user");
  const ownerNormal = isOwnerNormal(user);
  const branchId = c.get("branchId");
  const conditions: string[] = [];
  const bindings: unknown[] = [];
  const status = c.req.query("status");
  const branchFilter = c.req.query("branch_id");
  const from = c.req.query("from");
  const to = c.req.query("to");

  if (!ownerNormal) {
    conditions.push("p.branch_id = ?");
    bindings.push(branchId);
  } else if (branchFilter && branchFilter !== "all") {
    const requestedBranch = positiveId(branchFilter);
    if (!requestedBranch) return c.json({ error: "Filter cabang tidak valid." }, 400);
    conditions.push("p.branch_id = ?");
    bindings.push(requestedBranch);
  }

  if (status && status !== "all") {
    if (!PURCHASE_STATUSES.includes(status as (typeof PURCHASE_STATUSES)[number])) {
      return c.json({ error: "Filter status tidak valid." }, 400);
    }
    conditions.push("p.status = ?");
    bindings.push(status);
  }
  if (from && !isDateKey(from)) return c.json({ error: "Tanggal awal harus YYYY-MM-DD." }, 400);
  if (to && !isDateKey(to)) return c.json({ error: "Tanggal akhir harus YYYY-MM-DD." }, 400);
  if (from && to && from > to) {
    return c.json({ error: "Tanggal awal tidak boleh melewati tanggal akhir." }, 400);
  }
  if (from) {
    conditions.push("p.created_at >= ?");
    bindings.push(`${from}T00:00:00+07:00`);
  }
  if (to) {
    conditions.push("p.created_at < ?");
    bindings.push(`${nextDateKey(to)}T00:00:00+07:00`);
  }

  const limitValue = Number(c.req.query("limit") ?? 50);
  const limit = Number.isSafeInteger(limitValue)
    ? Math.max(1, Math.min(100, limitValue))
    : 50;
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `${PURCHASE_SELECT}
     ${where}
     ORDER BY CASE WHEN p.status = 'pending' THEN 0 ELSE 1 END,
              p.created_at DESC, p.id DESC
     LIMIT ?`
  )
    .bind(...bindings, limit)
    .all<PurchaseRow>();

  return c.json({
    purchases: results.map((row) => serializePurchase(row, ownerNormal)),
  });
});

purchaseRoutes.get("/purchases/:id", async (c) => {
  const user = c.get("user");
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID pembelian tidak valid." }, 400);

  const ownerNormal = isOwnerNormal(user);
  const branchId = c.get("branchId");
  const purchase = await c.env.DB.prepare(
    `${PURCHASE_SELECT}
     WHERE p.id = ? ${ownerNormal ? "" : "AND p.branch_id = ?"}`
  )
    .bind(...(ownerNormal ? [id] : [id, branchId]))
    .first<PurchaseRow>();
  if (!purchase) return c.json({ error: "Pembelian tidak ditemukan." }, 404);

  const { results: items } = await c.env.DB.prepare(
    `SELECT id, purchase_id, product_id, product_name_snapshot, unit_name_snapshot,
            conversion_qty, qty, base_qty, unit_purchase_price, item_discount,
            header_discount_allocation, net_amount, net_cost_per_base, position
     FROM purchase_items
     WHERE purchase_id = ?
     ORDER BY position ASC, id ASC`
  )
    .bind(id)
    .all<PurchaseItemRow>();
  return c.json({
    purchase: serializePurchase(purchase, ownerNormal),
    items: items.map((item) => serializePurchaseItem(item, ownerNormal)),
  });
});

purchaseRoutes.post("/purchases", async (c) => {
  const user = c.get("user");
  const ownerNormal = isOwnerNormal(user);
  const submitter = isSubmitter(user);
  if (!ownerNormal && !submitter) {
    return c.json({ error: "Mode akun tidak dapat mengajukan pembelian." }, 403);
  }

  const body = await c.req.json<PurchaseBody>().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ error: "Payload pembelian tidak valid." }, 400);
  }
  if (
    (submitter && !validateCashierPayload(body)) ||
    (ownerNormal && parseOwnerPurchaseInput(body) !== null)
  ) {
    return c.json(
      {
        error: submitter
          ? "Data pengajuan kasir hanya boleh memuat supplier, produk, satuan, jumlah, dan catatan."
          : parseOwnerPurchaseInput(body) ?? "Data pembelian tidak valid.",
      },
      400
    );
  }

  const branchId = c.get("branchId");
  const notes = normalizeNotes(body.notes);
  if (notes === null) return c.json({ error: "Catatan maksimal 1000 karakter." }, 400);

  const supplierResult = await resolveSupplier(c.env.DB, body.supplier_id, body.supplier_name);
  if (supplierResult.error) return c.json({ error: supplierResult.error }, 400);
  const itemResult = await resolveItems(c.env.DB, branchId, body.items, ownerNormal, submitter);
  if (!itemResult.items) {
    return c.json({ error: itemResult.error }, itemResult.status as 400 | 404 | 409);
  }

  let amounts: PurchaseAmounts | null = null;
  if (ownerNormal) {
    const calculated = calculateAmounts(
      itemResult.items,
      body,
      supplierResult.supplier
    );
    if (!calculated.amounts) return c.json({ error: calculated.error }, 400);
    amounts = calculated.amounts;
  }

  const now = nowWibIso();
  const values = makeHeaderValues(supplierResult.supplier, notes, amounts);
  for (let attempt = 0; attempt < 5; attempt++) {
    const purchaseCode = await allocatePurchaseCode(c.env.DB);
    const statements: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT INTO purchases
         (purchase_code, branch_id, supplier_id, supplier_name_snapshot,
          requested_by, requested_by_name, requested_by_username, status, notes,
          gross_subtotal, item_discount_total, header_discount, net_item_total,
          freight, total_amount, payment_method, paid_amount, supplier_debt,
          payment_status, due_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        purchaseCode,
        branchId,
        values.supplierId,
        values.supplierName,
        user.sub,
        user.name,
        user.username,
        values.notes,
        values.grossSubtotal,
        values.itemDiscountTotal,
        values.headerDiscount,
        values.netItemTotal,
        values.freight,
        values.totalAmount,
        values.paymentMethod,
        values.paidAmount,
        values.supplierDebt,
        values.paymentStatus,
        values.dueDate,
        now,
        now
      ),
      ...itemResult.items.map((item) =>
        itemInsertByCodeStatement(c.env.DB, purchaseCode, item)
      ),
      purchaseAuditByCodeStatement(
        c.env.DB,
        user,
        branchId,
        purchaseCode,
        itemResult.items.length,
        now
      ),
    ];
    if (submitter) {
      statements.push(
        purchaseRequestNotificationByCodeStatement(
          c.env.DB,
          branchId,
          purchaseCode,
          user.name,
          now
        )
      );
    }

    try {
      const result = await c.env.DB.batch(statements);
      return c.json({
        id: Number(result[0]?.meta.last_row_id),
        purchase_code: purchaseCode,
        status: "pending",
      }, 201);
    } catch (error) {
      if (attempt < 4 && isPurchaseCodeConflict(error)) continue;
      if (isPurchaseCodeConflict(error)) {
        return c.json({ error: "Kode pembelian sedang digunakan. Silakan coba kembali." }, 409);
      }
      throw error;
    }
  }

  return c.json({ error: "Kode pembelian sedang digunakan. Silakan coba kembali." }, 409);
});

purchaseRoutes.put("/purchases/:id", async (c) => {
  const user = c.get("user");
  if (!isOwnerNormal(user)) {
    return c.json({ error: "Hanya owner normal yang dapat mengedit pengajuan." }, 403);
  }
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID pembelian tidak valid." }, 400);

  const body = await c.req.json<PurchaseBody>().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ error: "Payload pembelian tidak valid." }, 400);
  }
  const bodyError = parseOwnerPurchaseInput(body);
  if (bodyError) return c.json({ error: bodyError }, 400);

  const existing = await c.env.DB.prepare(
    `SELECT id, purchase_code, branch_id, requested_by, requested_by_username,
            status, version
     FROM purchases
     WHERE id = ?`
  )
    .bind(id)
    .first<{
      id: number;
      purchase_code: string;
      branch_id: number;
      requested_by: number;
      requested_by_username: string;
      status: string;
      version: number;
    }>();
  if (!existing) return c.json({ error: "Pembelian tidak ditemukan." }, 404);
  if (existing.status !== "pending") {
    return c.json({ error: "Pembelian yang sudah diproses tidak dapat diedit." }, 409);
  }

  const notes = normalizeNotes(body.notes);
  if (notes === null) return c.json({ error: "Catatan maksimal 1000 karakter." }, 400);
  const supplierResult = await resolveSupplier(c.env.DB, body.supplier_id, body.supplier_name);
  if (supplierResult.error) return c.json({ error: supplierResult.error }, 400);
  const itemResult = await resolveItems(c.env.DB, existing.branch_id, body.items, true, false);
  if (!itemResult.items) {
    return c.json({ error: itemResult.error }, itemResult.status as 400 | 404 | 409);
  }
  const calculated = calculateAmounts(
    itemResult.items,
    body,
    supplierResult.supplier
  );
  if (!calculated.amounts) return c.json({ error: calculated.error }, 400);

  const amounts = calculated.amounts;
  const now = nowWibIso();
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE purchases
       SET supplier_id = ?, supplier_name_snapshot = ?, notes = ?,
           gross_subtotal = ?, item_discount_total = ?, header_discount = ?,
           net_item_total = ?, freight = ?, total_amount = ?, payment_method = ?,
           paid_amount = ?, supplier_debt = ?, payment_status = ?, due_date = ?,
           updated_at = ?, version = version + 1
       WHERE id = ? AND status = 'pending' AND version = ?`
    ).bind(
      supplierResult.supplier?.id ?? null,
      supplierResult.supplier?.name ?? null,
      notes,
      amounts.grossSubtotal,
      amounts.itemDiscountTotal,
      amounts.headerDiscount,
      amounts.netItemTotal,
      amounts.freight,
      amounts.totalAmount,
      amounts.paymentMethod,
      amounts.paidAmount,
      amounts.supplierDebt,
      amounts.paymentStatus,
      amounts.dueDate,
      now,
      id,
      existing.version
    ),
  ];
  appendPurchaseGuard(statements, c.env.DB, "purchase_transition");
  statements.push(
    c.env.DB.prepare("DELETE FROM purchase_items WHERE purchase_id = ?").bind(id),
    ...itemResult.items.map((item) => itemInsertStatement(c.env.DB, id, item)),
    purchaseAuditStatement(
      c.env.DB,
      user,
      "purchase_updated",
      {
        id,
        purchaseCode: existing.purchase_code,
        branchId: existing.branch_id,
        status: "pending",
        supplierId: supplierResult.supplier?.id ?? null,
        itemCount: itemResult.items.length,
        targetUserId: existing.requested_by,
        targetUsername: existing.requested_by_username,
      },
      now
    )
  );

  try {
    await c.env.DB.batch(statements);
  } catch (error) {
    if (isPurchaseGuardError(error, "PURCHASE_NOT_PENDING")) {
      return c.json({ error: "Pengajuan sudah diproses dan tidak dapat diedit." }, 409);
    }
    throw error;
  }
  return c.json({ success: true, id, status: "pending" });
});

purchaseRoutes.post("/purchases/:id/approve", async (c) => {
  const actor = c.get("user");
  if (!isOwnerNormal(actor)) {
    return c.json({ error: "Hanya owner normal yang dapat menyetujui pembelian." }, 403);
  }
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID pembelian tidak valid." }, 400);

  const purchase = await c.env.DB.prepare(
    `SELECT p.id, p.purchase_code, p.branch_id, p.supplier_id, p.requested_by,
            p.requested_by_username, requester.role AS requester_role, p.status, p.version,
            p.gross_subtotal, p.item_discount_total, p.header_discount, p.net_item_total,
            p.freight, p.total_amount, p.payment_method, p.paid_amount, p.supplier_debt,
            p.payment_status, p.due_date
     FROM purchases p
     JOIN users requester ON requester.id = p.requested_by
     WHERE p.id = ?`
  )
    .bind(id)
    .first<{
      id: number;
      purchase_code: string;
      branch_id: number;
      supplier_id: number | null;
      requested_by: number;
      requested_by_username: string;
      requester_role: "owner" | "kasir";
      status: string;
      version: number;
      gross_subtotal: number | null;
      item_discount_total: number | null;
      header_discount: number | null;
      net_item_total: number | null;
      freight: number | null;
      total_amount: number | null;
      payment_method: string | null;
      paid_amount: number | null;
      supplier_debt: number | null;
      payment_status: string | null;
      due_date: string | null;
    }>();
  if (!purchase) return c.json({ error: "Pembelian tidak ditemukan." }, 404);
  if (purchase.status !== "pending") {
    return c.json({ error: "Pengajuan bukan berstatus pending." }, 409);
  }
  if (
    [
      purchase.gross_subtotal,
      purchase.item_discount_total,
      purchase.header_discount,
      purchase.net_item_total,
      purchase.freight,
      purchase.total_amount,
      purchase.paid_amount,
      purchase.supplier_debt,
    ].some((value) => value === null || !Number.isFinite(value) || value < 0)
  ) {
    return c.json({ error: "Harga semua item dan data pembayaran harus diisi owner sebelum approve." }, 400);
  }

  const { results: items } = await c.env.DB.prepare(
    `SELECT product_id, product_name_snapshot, base_qty, net_amount,
            net_cost_per_base, unit_purchase_price
     FROM purchase_items
     WHERE purchase_id = ?
     ORDER BY position ASC, id ASC`
  )
    .bind(id)
    .all<{
      product_id: number;
      product_name_snapshot: string;
      base_qty: number;
      net_amount: number | null;
      net_cost_per_base: number | null;
      unit_purchase_price: number | null;
    }>();
  if (items.length === 0) return c.json({ error: "Pembelian tidak memiliki item." }, 409);
  if (
    items.some(
      (item) =>
        item.unit_purchase_price === null ||
        item.net_amount === null ||
        item.net_cost_per_base === null ||
        !Number.isFinite(item.base_qty) ||
        item.base_qty <= 0 ||
        !Number.isFinite(item.net_amount) ||
        item.net_amount < 0 ||
        !Number.isFinite(item.net_cost_per_base) ||
        item.net_cost_per_base < 0
    )
  ) {
    return c.json({ error: "Harga semua item dan HPP bersih wajib valid sebelum approve." }, 400);
  }

  const grouped = new Map<number, { baseQty: number; netAmount: number; name: string }>();
  for (const item of items) {
    const current = grouped.get(item.product_id) ?? {
      baseQty: 0,
      netAmount: 0,
      name: item.product_name_snapshot,
    };
    current.baseQty += item.base_qty;
    current.netAmount += item.net_amount ?? 0;
    if (
      !Number.isFinite(current.baseQty) ||
      current.baseQty > MAX_AMOUNT ||
      !Number.isFinite(current.netAmount) ||
      current.netAmount > MAX_AMOUNT
    ) {
      return c.json({ error: "Akumulasi item pembelian tidak valid." }, 400);
    }
    grouped.set(item.product_id, current);
  }

  for (const productId of grouped.keys()) {
    const product = await c.env.DB.prepare(
      `SELECT p.is_active, bi.stock_base, bi.avg_cost_per_base
       FROM products p
       LEFT JOIN branch_inventory bi
         ON bi.product_id = p.id AND bi.branch_id = ?
       WHERE p.id = ?`
    )
      .bind(purchase.branch_id, productId)
      .first<{
        is_active: number;
        stock_base: number | null;
        avg_cost_per_base: number | null;
      }>();
    if (!product || product.is_active !== 1) {
      return c.json({ error: "Semua produk pembelian harus masih aktif." }, 409);
    }
    if (
      product.stock_base === null ||
      product.avg_cost_per_base === null ||
      !Number.isFinite(product.stock_base) ||
      !Number.isFinite(product.avg_cost_per_base) ||
      product.stock_base < 0 ||
      product.avg_cost_per_base < 0 ||
      product.stock_base > MAX_AMOUNT ||
      product.avg_cost_per_base > MAX_AMOUNT
    ) {
      return c.json({ error: "Inventori produk pada cabang pembelian belum valid." }, 409);
    }
  }

  const now = nowWibIso();
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE purchases
       SET status = 'approved', reviewed_by = ?, reviewed_at = ?,
           updated_at = ?, version = version + 1
       WHERE id = ? AND status = 'pending' AND version = ?`
    ).bind(actor.sub, now, now, id, purchase.version),
  ];
  appendPurchaseGuard(statements, c.env.DB, "purchase_transition");

  for (const [productId, incoming] of grouped) {
    const incomingUnitCost = incoming.netAmount / incoming.baseQty;
    if (!Number.isFinite(incomingUnitCost) || incomingUnitCost < 0) {
      return c.json({ error: "HPP bersih item tidak valid." }, 400);
    }
    statements.push(
      c.env.DB.prepare(
        `UPDATE branch_inventory
         SET avg_cost_per_base =
               CASE WHEN stock_base <= 0 THEN ?
                    ELSE (stock_base * avg_cost_per_base + ?) /
                         (stock_base + ?) END,
             stock_base = stock_base + ?,
             cost_source = 'purchase',
             cost_updated_at = ?
         WHERE branch_id = ? AND product_id = ?
           AND stock_base >= 0 AND avg_cost_per_base >= 0
           AND stock_base + ? <= ?`
      ).bind(
        incomingUnitCost,
        incoming.netAmount,
        incoming.baseQty,
        incoming.baseQty,
        now,
        purchase.branch_id,
        productId,
        incoming.baseQty,
        MAX_AMOUNT
      )
    );
    appendPurchaseGuard(statements, c.env.DB, "purchase_inventory");
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO stock_movements
         (branch_id, product_id, user_id, type, base_qty_change, notes, created_at, purchase_id)
         VALUES (?, ?, ?, 'in', ?, ?, ?, ?)`
      ).bind(
        purchase.branch_id,
        productId,
        actor.sub,
        incoming.baseQty,
        `Pembelian ${purchase.purchase_code}`,
        now,
        id
      )
    );
  }

  const supplierDebt = purchase.supplier_debt ?? 0;
  if (supplierDebt > 0 && purchase.supplier_id !== null) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE suppliers
         SET total_debt = total_debt + ?, updated_at = ?
         WHERE id = ?`
      ).bind(supplierDebt, now, purchase.supplier_id)
    );
    appendPurchaseGuard(statements, c.env.DB, "supplier_debt");
  }

  if ((purchase.freight ?? 0) > 0) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO expenses
         (branch_id, user_id, title, category, amount, notes, created_at, purchase_id)
         VALUES (?, ?, ?, 'Operasional', ?, ?, ?, ?)`
      ).bind(
        purchase.branch_id,
        actor.sub,
        `Ongkir pembelian ${purchase.purchase_code}`,
        purchase.freight,
        `Ongkir terkait pembelian ${purchase.purchase_code}.`,
        now,
        id
      )
    );
  }

  statements.push(
    purchaseAuditStatement(
      c.env.DB,
      actor,
      "purchase_approved",
      {
        id,
        purchaseCode: purchase.purchase_code,
        branchId: purchase.branch_id,
        status: "approved",
        supplierId: purchase.supplier_id,
        itemCount: items.length,
        targetUserId: purchase.requested_by,
        targetUsername: purchase.requested_by_username,
      },
      now
    ),
    purchaseDecisionNotificationStatement(c.env.DB, {
      userId: purchase.requested_by,
      branchId: purchase.branch_id,
      purchaseId: id,
      purchaseCode: purchase.purchase_code,
      status: "approved",
      createdAt: now,
    })
  );

  try {
    await c.env.DB.batch(statements);
  } catch (error) {
    if (isPurchaseGuardError(error, "PURCHASE_NOT_PENDING")) {
      return c.json({ error: "Pembelian sudah diproses oleh sesi lain." }, 409);
    }
    if (isPurchaseGuardError(error, "PURCHASE_INVENTORY_MISSING")) {
      return c.json({ error: "Inventori produk berubah atau tidak tersedia." }, 409);
    }
    if (isPurchaseGuardError(error, "PURCHASE_SUPPLIER_MISSING")) {
      return c.json({ error: "Supplier tidak tersedia untuk mencatat utang." }, 409);
    }
    if (error instanceof Error && error.message.includes("APPROVED_PURCHASE_IMMUTABLE")) {
      return c.json({ error: "Pembelian yang sudah disetujui tidak dapat diubah." }, 409);
    }
    throw error;
  }
  return c.json({ success: true, id, status: "approved" });
});

purchaseRoutes.post("/purchases/:id/reject", async (c) => {
  const actor = c.get("user");
  if (!isOwnerNormal(actor)) {
    return c.json({ error: "Hanya owner normal yang dapat menolak pembelian." }, 403);
  }
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID pembelian tidak valid." }, 400);
  const body = await c.req.json<{ reason?: unknown }>().catch(() => null);
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) {
    return c.json({ error: "Alasan penolakan wajib 3 sampai 500 karakter." }, 400);
  }

  const purchase = await c.env.DB.prepare(
    `SELECT id, purchase_code, branch_id, requested_by, requested_by_username,
            status, version, supplier_id
     FROM purchases
     WHERE id = ?`
  )
    .bind(id)
    .first<{
      id: number;
      purchase_code: string;
      branch_id: number;
      requested_by: number;
      requested_by_username: string;
      status: string;
      version: number;
      supplier_id: number | null;
    }>();
  if (!purchase) return c.json({ error: "Pembelian tidak ditemukan." }, 404);
  if (purchase.status !== "pending") {
    return c.json({ error: "Pengajuan bukan berstatus pending." }, 409);
  }

  const now = nowWibIso();
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE purchases
       SET status = 'rejected', reviewed_by = ?, reviewed_at = ?,
           rejection_reason = ?, updated_at = ?, version = version + 1
       WHERE id = ? AND status = 'pending' AND version = ?`
    ).bind(actor.sub, now, reason, now, id, purchase.version),
  ];
  appendPurchaseGuard(statements, c.env.DB, "purchase_transition");
  statements.push(
    purchaseAuditStatement(
      c.env.DB,
      actor,
      "purchase_rejected",
      {
        id,
        purchaseCode: purchase.purchase_code,
        branchId: purchase.branch_id,
        status: "rejected",
        supplierId: purchase.supplier_id,
        itemCount: 0,
        targetUserId: purchase.requested_by,
        targetUsername: purchase.requested_by_username,
      },
      now
    ),
    purchaseDecisionNotificationStatement(c.env.DB, {
      userId: purchase.requested_by,
      branchId: purchase.branch_id,
      purchaseId: id,
      purchaseCode: purchase.purchase_code,
      status: "rejected",
      createdAt: now,
    })
  );

  try {
    await c.env.DB.batch(statements);
  } catch (error) {
    if (isPurchaseGuardError(error, "PURCHASE_NOT_PENDING")) {
      return c.json({ error: "Pembelian sudah diproses oleh sesi lain." }, 409);
    }
    throw error;
  }
  return c.json({ success: true, id, status: "rejected" });
});

purchaseRoutes.post("/purchases/:id/cancel", async (c) => {
  const actor = c.get("user");
  const ownerNormal = isOwnerNormal(actor);
  const submitter = isSubmitter(actor);
  if (!ownerNormal && !submitter) {
    return c.json({ error: "Mode akun tidak dapat membatalkan pengajuan." }, 403);
  }
  const id = positiveId(c.req.param("id"));
  if (!id) return c.json({ error: "ID pembelian tidak valid." }, 400);

  const branchId = c.get("branchId");
  const purchase = await c.env.DB.prepare(
    `SELECT p.id, p.purchase_code, p.branch_id, p.requested_by, p.requested_by_username,
            requester.role AS requester_role, p.status, p.version, p.supplier_id
     FROM purchases p
     JOIN users requester ON requester.id = p.requested_by
     WHERE p.id = ? ${ownerNormal ? "" : "AND p.branch_id = ?"}`
  )
    .bind(...(ownerNormal ? [id] : [id, branchId]))
    .first<{
      id: number;
      purchase_code: string;
      branch_id: number;
      requested_by: number;
      requested_by_username: string;
      requester_role: "owner" | "kasir";
      status: string;
      version: number;
      supplier_id: number | null;
    }>();
  if (!purchase) return c.json({ error: "Pembelian tidak ditemukan." }, 404);
  if (submitter && purchase.requested_by !== actor.sub) {
    return c.json({ error: "Kasir hanya dapat membatalkan pengajuan miliknya." }, 403);
  }
  if (purchase.status !== "pending") {
    return c.json({ error: "Hanya pengajuan pending yang dapat dibatalkan." }, 409);
  }

  const now = nowWibIso();
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE purchases
       SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?,
           updated_at = ?, version = version + 1
       WHERE id = ? AND status = 'pending' AND version = ?`
    ).bind(actor.sub, now, now, id, purchase.version),
  ];
  appendPurchaseGuard(statements, c.env.DB, "purchase_transition");
  statements.push(
    purchaseAuditStatement(
      c.env.DB,
      actor,
      "purchase_cancelled",
      {
        id,
        purchaseCode: purchase.purchase_code,
        branchId: purchase.branch_id,
        status: "cancelled",
        supplierId: purchase.supplier_id,
        itemCount: 0,
        targetUserId: purchase.requested_by,
        targetUsername: purchase.requested_by_username,
      },
      now
    )
  );
  if (ownerNormal && purchase.requested_by !== actor.sub) {
    statements.push(
      purchaseDecisionNotificationStatement(c.env.DB, {
        userId: purchase.requested_by,
        branchId: purchase.branch_id,
        purchaseId: id,
        purchaseCode: purchase.purchase_code,
        status: "cancelled",
        createdAt: now,
      })
    );
  }

  try {
    await c.env.DB.batch(statements);
  } catch (error) {
    if (isPurchaseGuardError(error, "PURCHASE_NOT_PENDING")) {
      return c.json({ error: "Pembelian sudah diproses oleh sesi lain." }, 409);
    }
    throw error;
  }
  return c.json({ success: true, id, status: "cancelled" });
});
