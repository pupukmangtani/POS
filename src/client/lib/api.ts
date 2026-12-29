import type { StoreSettings, Transaction, TransactionItem } from "../types";

const TOKEN_KEY = "mangtani_token";
const USER_KEY = "mangtani_user";
const BRANCH_KEY = "mangtani_branch_id";
const LOGIN_NOTICE_KEY = "mangtani_login_notice";

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function getLoginNotice(): string {
  return sessionStorage.getItem(LOGIN_NOTICE_KEY) || "";
}

export function clearLoginNotice(): void {
  sessionStorage.removeItem(LOGIN_NOTICE_KEY);
}

export function setAuthStorage(token: string, user: unknown): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthStorage(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(BRANCH_KEY);
}

export function getStoredBranchId(): number | null {
  const branchId = Number(localStorage.getItem(BRANCH_KEY));
  return Number.isSafeInteger(branchId) && branchId > 0 ? branchId : null;
}

export function setStoredBranchId(branchId: number): void {
  localStorage.setItem(BRANCH_KEY, String(branchId));
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const branchId = getStoredBranchId();
  if (branchId) headers.set("X-Branch-Id", String(branchId));

  const res = await fetch(path, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (
    res.status === 401 &&
    !path.includes("/auth/login") &&
    !path.includes("/auth/logout")
  ) {
    sessionStorage.setItem(
      LOGIN_NOTICE_KEY,
      data.error || "Sesi berakhir, silakan login kembali."
    );
    clearAuthStorage();
    window.location.reload();
    throw new ApiError(data.error || "Sesi berakhir, silakan login kembali.", 401, data);
  }

  if (!res.ok) {
    throw new ApiError(data.error || `Request gagal (${res.status})`, res.status, data);
  }
  return data;
}

export function formatRp(value: number): string {
  return "Rp" + Math.round(value || 0).toLocaleString("id-ID");
}

export function formatQty(value: number): string {
  return Number.isInteger(value) ? value.toLocaleString("id-ID") : value.toFixed(2).replace(/\.?0+$/, "");
}

export function formatDateTimeWib(iso: string): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d) + " WIB";
}

export function formatDateShort(dateStr: string): string {
  if (!dateStr) return "-";
  const d = new Date(dateStr.length === 10 ? `${dateStr}T00:00:00+07:00` : dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

export function getJakartaDateKey(date = new Date()): string {
  const parts = new Map(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
}

export function normalizeWaPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("0")) return "62" + digits.slice(1);
  if (digits.startsWith("8")) return "62" + digits;
  return digits;
}

export function buildWhatsAppReceiptUrl(
  tx: Transaction,
  items: TransactionItem[],
  settings?: Partial<StoreSettings>
): string {
  const storeName = settings?.store_name || "Mangtani — Supply Farming";
  const storeAddr = settings?.store_address || "Palasari, Cibiru, Kota Bandung";
  const itemLines = items
    .map(
      (it) =>
        `• ${it.product_name} (${formatQty(it.qty)} ${it.unit_name}) = ${formatRp(it.subtotal)}`
    )
    .join("\n");

  const statusText =
    tx.status === "lunas"
      ? "✅ LUNAS"
      : tx.status === "void"
      ? "❌ BATAL (VOID)"
      : `⏳ KASBON (Sisa: ${formatRp(Math.max(0, tx.total - tx.paid_amount))})`;

  const lines = [
    `*${storeName}*`,
    `_${storeAddr}_`,
    `--------------------------------`,
    `No. Struk : *${tx.invoice_no}*`,
    `Tanggal   : ${formatDateTimeWib(tx.created_at)}`,
    tx.customer_name ? `Pelanggan : ${tx.customer_name}` : null,
    `Kasir     : ${tx.cashier_name}`,
    `--------------------------------`,
    itemLines,
    `--------------------------------`,
    tx.discount > 0 ? `Subtotal  : ${formatRp(tx.subtotal)}` : null,
    tx.discount > 0 ? `Diskon    : -${formatRp(tx.discount)}` : null,
    `*TOTAL    : ${formatRp(tx.total)}*`,
    `Dibayar   : ${formatRp(tx.paid_amount)} (${tx.payment_method.toUpperCase()})`,
    `Status    : *${statusText}*`,
    tx.due_date && tx.status === "kasbon" ? `Jatuh Tempo: ${formatDateShort(tx.due_date)}` : null,
    ``,
    `Terima kasih telah berbelanja di Mangtani! 🌱`,
    `_"Tumbuh Bersama Petani"_`,
  ]
    .filter(Boolean)
    .join("\n");

  const phone = tx.customer_phone ? normalizeWaPhone(tx.customer_phone) : "";
  const encoded = encodeURIComponent(lines);
  return phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function buildWhatsAppDebtPaymentUrl(params: {
  customerName: string;
  customerPhone: string;
  amount: number;
  remainingDebt: number;
  method: string;
  createdAt: string;
  storeName?: string;
}): string {
  const lines = [
    `*${params.storeName || "Mangtani — Supply Farming"}*`,
    `_Kwitansi Pembayaran Kasbon_`,
    `--------------------------------`,
    `Pelanggan : *${params.customerName}*`,
    `Tanggal   : ${formatDateTimeWib(params.createdAt)}`,
    `Metode    : ${params.method.toUpperCase()}`,
    `*Dibayar  : ${formatRp(params.amount)}*`,
    `Sisa Hutang: *${formatRp(params.remainingDebt)}*`,
    params.remainingDebt <= 0 ? `Status: ✅ *LUNAS*` : `Status: ⏳ *CICILAN DITERIMA*`,
    `--------------------------------`,
    `Hatur nuhun! Tumbuh Bersama Petani 🌱`,
  ].join("\n");

  const phone = normalizeWaPhone(params.customerPhone);
  return `https://wa.me/${phone}?text=${encodeURIComponent(lines)}`;
}
