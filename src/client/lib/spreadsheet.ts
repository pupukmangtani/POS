import * as XLSX from "xlsx-js-style";
import type { Category } from "../types";

export interface ProductImportRow {
  category_id?: number;
  category?: string;
  category_name?: string;
  name?: string;
  sku?: string;
  base_unit?: string;
  stock_base?: number | string;
  min_stock_base?: number | string;
  cost_price_per_base?: number | string;
  unit_name?: string;
  conversion_qty?: number | string;
  sell_price?: number | string;
  units?: string | Array<{ unit_name: string; conversion_qty: number; sell_price: number }>;
  image_url?: string;
  [key: string]: unknown;
}

export interface ProductImportPayload {
  category_id: number;
  name: string;
  sku: string;
  base_unit: string;
  stock_base: number;
  min_stock_base: number;
  cost_price_per_base: number;
  image_url: string;
  units: Array<{ unit_name: string; conversion_qty: number; sell_price: number }>;
}

function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s./-]+/g, "_");
}

function normalizeRows(rows: Record<string, unknown>[]): ProductImportRow[] {
  return rows.map((row) => {
    const mapped: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      const normalized = normalizeHeader(key);
      const aliases: Record<string, string> = {
        kategori: "category",
        category_name: "category",
        nama_kategori: "category",
        nama_produk: "name",
        kode: "sku",
        kode_produk: "sku",
        satuan_dasar: "base_unit",
        stok_awal: "stock_base",
        stok: "stock_base",
        stok_minimum: "min_stock_base",
        min_stok: "min_stock_base",
        hpp: "cost_price_per_base",
        harga_modal: "cost_price_per_base",
        satuan_jual: "unit_name",
        isi_konversi: "conversion_qty",
        konversi: "conversion_qty",
        harga_jual: "sell_price",
        url_gambar: "image_url",
      };
      mapped[aliases[normalized] ?? normalized] = value;
    }
    return mapped as ProductImportRow;
  });
}

function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
  const normalized = String(value ?? "").trim().replace(/\s/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseUnits(row: ProductImportRow): Array<{ unit_name: string; conversion_qty: number; sell_price: number }> {
  if (Array.isArray(row.units)) return row.units;
  if (typeof row.units === "string" && row.units.trim()) {
    try {
      const parsed = JSON.parse(row.units);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Fall back to the normal unit columns below.
    }
  }
  const unitName = String(row.unit_name ?? "").trim();
  if (!unitName) return [];
  return [{ unit_name: unitName, conversion_qty: toNumber(row.conversion_qty), sell_price: toNumber(row.sell_price) }];
}

export function buildProductImportPayload(
  rawRows: Record<string, unknown>[],
  categories: Category[]
): { products: ProductImportPayload[]; errors: string[] } {
  const rows = normalizeRows(rawRows).filter((row) => Object.values(row).some((value) => String(value ?? "").trim()));
  const categoryByName = new Map(categories.map((category) => [category.name.trim().toLowerCase(), category.id]));
  const grouped = new Map<string, ProductImportPayload>();
  const errors: string[] = [];

  rows.forEach((row, index) => {
    const line = index + 2;
    const sku = String(row.sku ?? "").trim().toUpperCase();
    const name = String(row.name ?? "").trim();
    const categoryName = String(row.category ?? row.category_name ?? "").trim().toLowerCase();
    const categoryId = Number(row.category_id) || categoryByName.get(categoryName) || 0;
    const units = parseUnits(row).filter((unit) => unit.unit_name && unit.conversion_qty > 0 && unit.sell_price >= 0);

    if (!sku || !name || !categoryId || units.length === 0) {
      errors.push(`Baris ${line}: wajib mengisi nama, SKU, kategori yang sudah ada, unit_name, conversion_qty, dan sell_price.`);
      return;
    }
    const existing = grouped.get(sku);
    if (existing) {
      existing.units.push(...units);
      return;
    }
    grouped.set(sku, {
      category_id: categoryId,
      name,
      sku,
      base_unit: String(row.base_unit ?? "kg").trim() || "kg",
      stock_base: toNumber(row.stock_base),
      min_stock_base: toNumber(row.min_stock_base),
      cost_price_per_base: toNumber(row.cost_price_per_base),
      image_url: String(row.image_url ?? "").trim(),
      units,
    });
  });

  return { products: [...grouped.values()], errors };
}

async function parseWorkbook(input: ArrayBuffer | string): Promise<Record<string, unknown>[]> {
  const workbook = XLSX.read(input, { type: typeof input === "string" ? "string" : "array" });
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!firstSheet) return [];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: "", raw: false });
}

export async function parseProductSpreadsheetFile(file: File): Promise<Record<string, unknown>[]> {
  return parseWorkbook(await file.arrayBuffer());
}

export async function parseProductSpreadsheetText(text: string): Promise<Record<string, unknown>[]> {
  return parseWorkbook(text);
}

export function downloadProductImportTemplate(): void {
  const rows = [
    ["category", "name", "sku", "base_unit", "stock_base", "min_stock_base", "cost_price_per_base", "unit_name", "conversion_qty", "sell_price", "image_url"],
    ["Pupuk", "Pupuk NPK Mutiara 16-16-16", "PPK-NPK16", "kg", 100, 10, 8500, "Karung 50kg", 50, 475000, ""],
    ["Pupuk", "Pupuk NPK Mutiara 16-16-16", "PPK-NPK16", "kg", "", "", "", "Ecer 1kg", 1, 12000, ""],
  ];
  const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "template-impor-produk-mangtani.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export function downloadTextFile(filename: string, text: string, mime = "text/plain;charset=utf-8"): void {
  const blob = new Blob(["\ufeff", text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export interface ReportExportData {
  range: string;
  start_date: string;
  generated_at: string;
  transactions: Array<Record<string, string | number>>;
  detail: Array<Record<string, string | number>>;
  expenses: Array<Record<string, string | number>>;
}

const headerStyle = {
  fill: { fgColor: { rgb: "14532D" } },
  font: { color: { rgb: "FFFFFF" }, bold: true },
  alignment: { horizontal: "center", vertical: "center", wrapText: true },
};
const titleStyle = { font: { color: { rgb: "0D3B1E" }, bold: true, sz: 16 } };
const currencyFormat = '"Rp" #,##0';

function styleHeader(sheet: XLSX.WorkSheet, range: string): void {
  const decoded = XLSX.utils.decode_range(range);
  for (let row = decoded.s.r; row <= decoded.e.r; row++) {
    for (let col = decoded.s.c; col <= decoded.e.c; col++) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
      if (cell) cell.s = headerStyle;
    }
  }
}

function applyColumnFormats(sheet: XLSX.WorkSheet, rows: number, currencyColumns: string[], percentColumns: string[] = []): void {
  for (let row = 1; row <= rows; row++) {
    for (const column of currencyColumns) {
      const cell = sheet[`${column}${row}`];
      if (cell) cell.z = currencyFormat;
    }
    for (const column of percentColumns) {
      const cell = sheet[`${column}${row}`];
      if (cell) cell.z = "0.0%";
    }
  }
}

function addSheetTitle(sheet: XLSX.WorkSheet, title: string, subtitle: string): void {
  sheet["A1"] = { v: title, t: "s", s: titleStyle };
  sheet["A2"] = { v: subtitle, t: "s", s: { font: { italic: true, color: { rgb: "64748B" } } } };
}

export function buildReportWorkbook(data: ReportExportData): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new();
  const detailStart = 5;
  const detailRows = data.detail.map((row, index) => {
    const excelRow = detailStart + index;
    return [
      row.invoice_no, row.created_at, row.kasir, row.pelanggan, row.payment_method, row.status,
      row.sku, row.product_name, row.unit_name, Number(row.qty), Number(row.conversion_qty),
      Number(row.base_qty_deducted), Number(row.unit_price), Number(row.item_subtotal),
      Number(row.transaction_subtotal), Number(row.transaction_discount),
      { f: `IF(O${excelRow}=0,0,N${excelRow}/O${excelRow}*P${excelRow})` },
      { f: `N${excelRow}-Q${excelRow}` }, Number(row.unit_cost),
      { f: `L${excelRow}*S${excelRow}` }, { f: `R${excelRow}-T${excelRow}` },
      { f: `IF(R${excelRow}=0,0,U${excelRow}/R${excelRow})` },
    ];
  });
  const detailSheet = XLSX.utils.aoa_to_sheet([
    ["Detail Produk per Transaksi"],
    [`Periode mulai ${data.start_date} | Rentang ${data.range}`],
    [],
    ["No Invoice", "Tanggal", "Kasir", "Pelanggan", "Metode", "Status", "SKU", "Produk", "Satuan", "Qty", "Konversi", "Qty Dasar", "Harga Satuan", "Subtotal Item", "Subtotal Transaksi", "Diskon Transaksi", "Alokasi Diskon", "Omzet Bersih", "HPP Unit", "HPP Item", "Laba Kotor", "Margin"],
    ...detailRows,
  ]);
  addSheetTitle(detailSheet, "Detail Produk per Transaksi", `Periode mulai ${data.start_date} | Rentang ${data.range}`);
  styleHeader(detailSheet, "A4:V4");
  detailSheet["!cols"] = [12, 20, 18, 18, 14, 12, 15, 30, 18, 10, 10, 12, 15, 16, 18, 16, 16, 16, 14, 14, 15, 12].map((wch) => ({ wch }));
  detailSheet["!freeze"] = { xSplit: 0, ySplit: 4 };
  detailSheet["!autofilter"] = { ref: `A4:V${Math.max(4, detailStart + detailRows.length - 1)}` };
  applyColumnFormats(detailSheet, detailStart + detailRows.length, ["M", "N", "O", "P", "Q", "R", "S", "T", "U"], ["V"]);
  XLSX.utils.book_append_sheet(workbook, detailSheet, "Detail Produk");

  const transactionStart = 5;
  const transactionRows = data.transactions.map((row) => [
    row.invoice_no, row.created_at, row.kasir, row.pelanggan, row.payment_method, row.status,
    Number(row.subtotal), Number(row.discount), Number(row.total), Number(row.paid_amount), Number(row.sisa),
  ]);
  const transactionSheet = XLSX.utils.aoa_to_sheet([
    ["Ringkasan Transaksi"],
    [`Periode mulai ${data.start_date} | Rentang ${data.range}`],
    [],
    ["No Invoice", "Tanggal", "Kasir", "Pelanggan", "Metode", "Status", "Subtotal", "Diskon", "Total", "Dibayar", "Sisa"],
    ...transactionRows,
  ]);
  addSheetTitle(transactionSheet, "Ringkasan Transaksi", `Periode mulai ${data.start_date} | Rentang ${data.range}`);
  styleHeader(transactionSheet, "A4:K4");
  transactionSheet["!cols"] = [16, 20, 18, 18, 14, 12, 16, 16, 16, 16, 16].map((wch) => ({ wch }));
  transactionSheet["!freeze"] = { xSplit: 0, ySplit: 4 };
  transactionSheet["!autofilter"] = { ref: `A4:K${Math.max(4, transactionStart + transactionRows.length - 1)}` };
  applyColumnFormats(transactionSheet, transactionStart + transactionRows.length, ["G", "H", "I", "J", "K"]);
  XLSX.utils.book_append_sheet(workbook, transactionSheet, "Transaksi");

  const expenseRows = data.expenses.map((row) => [row.created_at, row.kasir, row.title, row.category, Number(row.amount), row.notes]);
  const expenseSheet = XLSX.utils.aoa_to_sheet([
    ["Pengeluaran Kios"],
    [`Periode mulai ${data.start_date} | Rentang ${data.range}`],
    [],
    ["Tanggal", "Dicatat Oleh", "Judul", "Kategori", "Nominal", "Catatan"],
    ...expenseRows,
  ]);
  addSheetTitle(expenseSheet, "Pengeluaran Kios", `Periode mulai ${data.start_date} | Rentang ${data.range}`);
  styleHeader(expenseSheet, "A4:F4");
  expenseSheet["!cols"] = [20, 18, 28, 18, 16, 40].map((wch) => ({ wch }));
  expenseSheet["!freeze"] = { xSplit: 0, ySplit: 4 };
  expenseSheet["!autofilter"] = { ref: `A4:F${Math.max(4, 4 + expenseRows.length)}` };
  applyColumnFormats(expenseSheet, 4 + expenseRows.length, ["E"]);
  XLSX.utils.book_append_sheet(workbook, expenseSheet, "Pengeluaran");

  const detailEnd = Math.max(detailStart, detailStart + detailRows.length - 1);
  const summarySheet = XLSX.utils.aoa_to_sheet([
    ["Laporan Dashboard Mangtani"],
    [`Periode mulai ${data.start_date} | Rentang ${data.range} | Dibuat ${data.generated_at}`],
    [],
    ["Indikator", "Nilai", "Keterangan"],
    ["Total Omzet Bersih", { f: `SUM('Detail Produk'!R${detailStart}:R${detailEnd})` }, "Setelah alokasi diskon per item"],
    ["Total HPP", { f: `SUM('Detail Produk'!T${detailStart}:T${detailEnd})` }, "Qty dasar x HPP unit"],
    ["Laba Kotor", { f: `SUM('Detail Produk'!U${detailStart}:U${detailEnd})` }, "Omzet bersih - HPP"],
    ["Margin Kotor", { f: "IF(B5=0,0,B7/B5)" }, "Laba kotor / omzet bersih"],
    ["Jumlah Transaksi", { f: `COUNTA('Transaksi'!A${transactionStart}:A${Math.max(transactionStart, transactionStart + transactionRows.length - 1)})` }, "Invoice non-void dan void tetap tercatat"],
    ["Total Pengeluaran", { f: `SUM('Pengeluaran'!E5:E${Math.max(5, 4 + expenseRows.length)})` }, "Dari sheet Pengeluaran"],
    ["Arus Kas Bersih", { f: "B5-B10" }, "Omzet bersih - pengeluaran"],
  ]);
  addSheetTitle(summarySheet, "Laporan Dashboard Mangtani", `Periode mulai ${data.start_date} | Rentang ${data.range} | Dibuat ${data.generated_at}`);
  styleHeader(summarySheet, "A4:C4");
  summarySheet["!cols"] = [{ wch: 28 }, { wch: 20 }, { wch: 42 }];
  applyColumnFormats(summarySheet, 11, ["B"], ["B"]);
  XLSX.utils.book_append_sheet(workbook, summarySheet, "Ringkasan");
  workbook.Sheets["Ringkasan"] = summarySheet;
  // Keep the summary as the first sheet for a reader opening the report.
  workbook.SheetNames = ["Ringkasan", "Transaksi", "Detail Produk", "Pengeluaran"];
  return workbook;
}

export function buildReportDelimited(data: ReportExportData, delimiter = ","): string {
  const headers = ["No Invoice", "Tanggal", "Kasir", "Pelanggan", "Metode", "Status", "SKU", "Produk", "Satuan", "Qty", "Konversi", "Qty Dasar", "Harga Satuan", "Subtotal Item", "Subtotal Transaksi", "Diskon Transaksi", "Alokasi Diskon", "Omzet Bersih", "HPP Unit", "HPP Item", "Laba Kotor", "Margin"];
  const rows = data.detail.map((row, index) => {
    const itemRow = 2 + index;
    const values = [row.invoice_no, row.created_at, row.kasir, row.pelanggan, row.payment_method, row.status, row.sku, row.product_name, row.unit_name, row.qty, row.conversion_qty, row.base_qty_deducted, row.unit_price, row.item_subtotal, row.transaction_subtotal, row.transaction_discount, `=IF(O${itemRow}=0,0,N${itemRow}/O${itemRow}*P${itemRow})`, `=N${itemRow}-Q${itemRow}`, row.unit_cost, `=L${itemRow}*S${itemRow}`, `=R${itemRow}-T${itemRow}`, `=IF(R${itemRow}=0,0,U${itemRow}/R${itemRow})`];
    return values.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(delimiter);
  });
  return [headers.map((value) => `"${value}"`).join(delimiter), ...rows].join("\n");
}

export { XLSX };
