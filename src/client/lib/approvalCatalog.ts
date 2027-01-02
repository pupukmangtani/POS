// Tahap 3F2: tipe aman dan helper untuk payload approval harga/katalog.
// Payload lama/tidak lengkap harus selalu bisa di-parse tanpa crash.

export interface PriceItemPayload {
  product_id?: number;
  product_name?: string;
  unit_id: number;
  unit_name?: string;
  old_sell_price?: number;
  new_sell_price: number;
}

export interface PriceChangePayload {
  items?: PriceItemPayload[];
  // bentuk lama/generic (jika ada)
  product_name?: string;
}

export interface NewCategoryPayload {
  name?: string;
}

export interface ProductUnitInput {
  unit_name: string;
  conversion_qty: number | string;
  sell_price: number | string;
}

export interface NewProductPayload {
  name?: string;
  sku?: string;
  category_id?: number;
  base_unit?: string;
  units?: ProductUnitInput[];
  min_stock?: number;
  image_url?: string;
  notes?: string;
}

export type CatalogPayload =
  | PriceChangePayload
  | NewCategoryPayload
  | NewProductPayload
  | Record<string, unknown>;

export function parseApprovalPayload(raw: string | undefined | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // payload lama/tidak valid — fallback ditangani pemanggil
  }
  return {};
}

export function asPricePayload(p: Record<string, unknown>): PriceChangePayload | null {
  return Array.isArray(p.items) ? (p as PriceChangePayload) : null;
}

export function asProductPayload(p: Record<string, unknown>): NewProductPayload | null {
  return Array.isArray(p.units) || typeof p.sku === "string" ? (p as NewProductPayload) : null;
}

export function formatRupiah(value: unknown): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "Rp0";
  return "Rp" + Math.round(n).toLocaleString("id-ID");
}

// Input nominal berbasis digit; tampilkan dengan pemisah ribuan Indonesia.
export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

export function formatThousandsDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function normalizeSkuInput(value: string): string {
  return value.toUpperCase().replace(/\s+/g, "");
}

export const MANUAL_CATEGORY_OPTIONS = ["Operasional", "Transport", "Lain-lain"] as const;

export const APPROVAL_TYPE_LABEL: Record<string, string> = {
  price_change: "Ubah Harga",
  new_product: "Produk Baru",
  new_category: "Kategori Baru",
  general: "Umum",
  // Tipe lama yang mungkin masih ada di riwayat.
  stock_purchase: "Pembelian Stok (Lama)",
  stock_adjustment: "Penyesuaian Stok (Lama)",
};

// Entri key-value fallback untuk payload general/lama.
export function fallbackEntries(payload: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(payload)
    .filter(([, v]) => v !== null && typeof v !== "object")
    .map(([k, v]) => [k, String(v)]);
}
