import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Search,
  Plus,
  PackagePlus,
  Edit3,
  History,
  AlertTriangle,
  X,
  Trash2,
  ImagePlus,
  Package,
  FileSpreadsheet,
  Upload,
  ClipboardPaste,
} from "lucide-react";
import { apiFetch, formatDateTimeWib, formatQty, formatRp } from "../lib/api";
import {
  buildProductImportPayload,
  downloadProductImportTemplate,
  parseProductSpreadsheetFile,
  parseProductSpreadsheetText,
} from "../lib/spreadsheet";
import type { Category, Product, User } from "../types";

interface ProductsPageProps {
  user: User;
}

interface UnitFormRow {
  unit_name: string;
  conversion_qty: string;
  sell_price: string;
}

const PRODUCT_THUMBNAIL_ASPECT = 3 / 4;

function compressImageToDataUrl(file: File, maxHeight = 420): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        if (!img.width || !img.height) {
          reject(new Error("Ukuran foto tidak valid."));
          return;
        }

        // Crop from the center to an exact 3:4 portrait frame before resizing.
        const sourceAspect = img.width / img.height;
        const cropWidth = sourceAspect > PRODUCT_THUMBNAIL_ASPECT
          ? img.height * PRODUCT_THUMBNAIL_ASPECT
          : img.width;
        const cropHeight = sourceAspect > PRODUCT_THUMBNAIL_ASPECT
          ? img.height
          : img.width / PRODUCT_THUMBNAIL_ASPECT;
        const sourceX = Math.max(0, (img.width - cropWidth) / 2);
        const sourceY = Math.max(0, (img.height - cropHeight) / 2);
        const height = maxHeight;
        const width = Math.round(height * PRODUCT_THUMBNAIL_ASPECT);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas tidak didukung."));
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, sourceX, sourceY, cropWidth, cropHeight, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.onerror = () => reject(new Error("File gambar tidak valid."));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error("Gagal membaca file."));
    reader.readAsDataURL(file);
  });
}

export function ProductsPage({ user }: ProductsPageProps) {
  const isOwner = user.role === "owner";
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<number | "all">("all");
  const [loading, setLoading] = useState(true);
  const [showInactive, setShowInactive] = useState(isOwner);

  // Product Form Modal (Owner)
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [prodForm, setProdForm] = useState({
    category_id: "1",
    name: "",
    sku: "",
    base_unit: "kg",
    stock_base: "0",
    min_stock_base: "10",
    cost_price_per_base: "0",
    image_url: "",
    is_active: "1",
  });
  const [unitRows, setUnitRows] = useState<UnitFormRow[]>([
    { unit_name: "Ecer 1kg", conversion_qty: "1", sell_price: "0" },
  ]);

  // Restock Modal (Owner)
  const [restockProduct, setRestockProduct] = useState<Product | null>(null);
  const [restockType, setRestockType] = useState<"in" | "adjustment">("in");
  const [restockUnitIdx, setRestockUnitIdx] = useState<number>(-1); // -1 = base unit
  const [restockQty, setRestockQty] = useState("1");
  const [restockNotes, setRestockNotes] = useState("");

  // Movements Modal
  const [movementsProduct, setMovementsProduct] = useState<Product | null>(null);
  const [movements, setMovements] = useState<
    Array<{ id: number; type: string; base_qty_change: number; notes: string; created_at: string; user_name: string }>
  >([]);

  // Bulk import modal (Owner)
  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<Record<string, unknown>[]>([]);
  const [importPayload, setImportPayload] = useState<ReturnType<typeof buildProductImportPayload> | null>(null);
  const [importText, setImportText] = useState("");
  const [importBusy, setImportBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const productsQuery = isOwner && showInactive ? "?include_inactive=1" : "";
      const [pRes, cRes] = await Promise.all([
        apiFetch<{ products: Product[] }>(`/api/products${productsQuery}`),
        apiFetch<{ categories: Category[] }>("/api/categories"),
      ]);
      setProducts(pRes.products);
      setCategories(cRes.categories);
    } finally {
      setLoading(false);
    }
  }, [isOwner, showInactive]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (catFilter !== "all" && p.category_id !== catFilter) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
    });
  }, [products, search, catFilter]);

  function openNewProduct() {
    setEditingId(null);
    setProdForm({
      category_id: String(categories[0]?.id ?? 1),
      name: "",
      sku: "",
      base_unit: "kg",
      stock_base: "0",
      min_stock_base: "10",
      cost_price_per_base: "0",
      image_url: "",
      is_active: "1",
    });
    setUnitRows([{ unit_name: "Ecer 1kg", conversion_qty: "1", sell_price: "0" }]);
    setFormOpen(true);
  }

  function resetImport() {
    setImportRows([]);
    setImportPayload(null);
    setImportText("");
  }

  async function previewImport(file?: File) {
    try {
      const rows = file ? await parseProductSpreadsheetFile(file) : await parseProductSpreadsheetText(importText);
      const payload = buildProductImportPayload(rows, categories);
      setImportRows(rows);
      setImportPayload(payload);
    } catch (err) {
      alert(err instanceof Error ? err.message : "File spreadsheet tidak dapat dibaca.");
    }
  }

  async function handleBulkImport() {
    if (!importPayload || importPayload.products.length === 0) return;
    setImportBusy(true);
    try {
      const res = await apiFetch<{ imported: number }>("/api/products/bulk", {
        method: "POST",
        body: JSON.stringify({ products: importPayload.products }),
      });
      alert(`${res.imported} produk berhasil diimpor.`);
      setImportOpen(false);
      resetImport();
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal mengimpor produk.");
    } finally {
      setImportBusy(false);
    }
  }

  function openEditProduct(p: Product) {
    setEditingId(p.id);
    setProdForm({
      category_id: String(p.category_id),
      name: p.name,
      sku: p.sku,
      base_unit: p.base_unit,
      stock_base: String(p.stock_base),
      min_stock_base: String(p.min_stock_base),
      cost_price_per_base: String(p.cost_price_per_base ?? 0),
      image_url: p.image_url ?? "",
      is_active: String(p.is_active),
    });
    setUnitRows(
      p.units.map((u) => ({
        unit_name: u.unit_name,
        conversion_qty: String(u.conversion_qty),
        sell_price: String(u.sell_price),
      }))
    );
    setFormOpen(true);
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    const productBeingEdited = products.find((product) => product.id === editingId);
    if (
      productBeingEdited?.is_active === 0 &&
      Number(prodForm.is_active) === 1 &&
      unitRows.some((unit) => Number(unit.sell_price) <= 0) &&
      !confirm("Ada satuan jual dengan harga Rp0. Produk ini dapat terjual gratis di kasir. Tetap aktifkan?")
    ) {
      return;
    }

    const payload = {
      category_id: Number(prodForm.category_id),
      name: prodForm.name,
      sku: prodForm.sku,
      base_unit: prodForm.base_unit,
      stock_base: Number(prodForm.stock_base),
      min_stock_base: Number(prodForm.min_stock_base),
      cost_price_per_base: Number(prodForm.cost_price_per_base),
      image_url: prodForm.image_url,
      is_active: Number(prodForm.is_active),
      units: unitRows.map((u) => ({
        unit_name: u.unit_name,
        conversion_qty: Number(u.conversion_qty),
        sell_price: Number(u.sell_price),
      })),
    };

    try {
      if (editingId) {
        await apiFetch(`/api/products/${editingId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch("/api/products", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      setFormOpen(false);
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal menyimpan produk.");
    }
  }

  async function handleRestock(e: React.FormEvent) {
    e.preventDefault();
    if (!restockProduct) return;
    const selectedUnit = restockUnitIdx >= 0 ? restockProduct.units[restockUnitIdx] : null;
    try {
      await apiFetch(`/api/products/${restockProduct.id}/stock`, {
        method: "POST",
        body: JSON.stringify({
          type: restockType,
          qty: Number(restockQty),
          conversion_qty: selectedUnit ? selectedUnit.conversion_qty : 1,
          unit_label: selectedUnit ? selectedUnit.unit_name : restockProduct.base_unit,
          notes: restockNotes,
        }),
      });
      setRestockProduct(null);
      setRestockQty("1");
      setRestockNotes("");
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal update stok.");
    }
  }

  async function openMovements(p: Product) {
    setMovementsProduct(p);
    const res = await apiFetch<{
      movements: Array<{
        id: number;
        type: string;
        base_qty_change: number;
        notes: string;
        created_at: string;
        user_name: string;
      }>;
    }>(`/api/products/${p.id}/movements`);
    setMovements(res.movements);
  }

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-[#0D3B1E]">
            {isOwner ? "Master Produk & Multi-Satuan" : "Cek Stok Produk"}
          </h1>
          <p className="text-xs text-slate-500">
            {isOwner
              ? "Kelola harga jual multi-satuan, HPP modal, dan kulakan stok otomatis"
              : "Pantau ketersediaan stok barang di kios"}
          </p>
        </div>
        {isOwner && (
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => { resetImport(); setImportOpen(true); }}
              className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[#14532D]/25 bg-white px-4 py-2.5 text-sm font-bold text-[#14532D] shadow-xs hover:bg-emerald-50"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Impor Massal</span>
            </button>
            <button
              onClick={openNewProduct}
              className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#14532D] px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-[#0D3B1E]"
            >
              <Plus className="h-4 w-4" />
              <span>Tambah Produk</span>
            </button>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama produk atau SKU..."
            className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm outline-none focus:border-[#14532D]"
          />
        </div>
        <select
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value === "all" ? "all" : Number(e.target.value))}
          className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium outline-none focus:border-[#14532D]"
        >
          <option value="all">Semua Kategori</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {isOwner && (
          <button
            type="button"
            aria-pressed={showInactive}
            onClick={() => setShowInactive((value) => !value)}
            className="min-h-[42px] rounded-xl border border-[#14532D]/25 bg-white px-3.5 text-sm font-semibold text-[#14532D] hover:bg-emerald-50"
          >
            {showInactive ? "Sembunyikan draft" : "Tampilkan draft"}
          </button>
        )}
      </div>

      {/* Product Cards Grid */}
      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-44 animate-pulse rounded-2xl bg-slate-200/70" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((p) => (
            <div
              key={p.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs"
            >
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    {p.category_name} · <span className="font-mono-num">{p.sku}</span>
                  </span>
                  {!p.is_active ? (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                      Draft nonaktif
                    </span>
                  ) : p.is_low_stock ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E65C1C]/15 px-2 py-0.5 text-[10px] font-bold text-[#E65C1C]">
                      <AlertTriangle className="h-3 w-3" /> Stok Menipis
                    </span>
                  ) : (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                      Aman
                    </span>
                  )}
                </div>

                <h3 className="text-base font-bold text-slate-900">{p.name}</h3>

                {p.image_url ? (
                  <img
                    src={p.image_url}
                    alt={p.name}
                    className="mt-2.5 aspect-[3/4] w-full rounded-xl border border-slate-100 object-cover"
                  />
                ) : (
                  <div className="mt-2.5 flex aspect-[3/4] w-full items-center justify-center rounded-xl border border-slate-100 bg-gradient-to-br from-emerald-50/70 to-slate-50 text-[#14532D]/30">
                    <Package className="h-8 w-8" />
                  </div>
                )}

                <div className="mt-2.5 flex items-baseline justify-between rounded-xl bg-slate-50 px-3 py-2">
                  <span className="text-xs text-slate-500">Stok Dasar</span>
                  <span className="font-mono-num text-sm font-extrabold text-[#14532D]">
                    {formatQty(p.stock_base)} {p.base_unit}
                  </span>
                </div>

                {isOwner && p.cost_price_per_base !== undefined && (
                  <div className="mt-1.5 flex items-center justify-between px-1 text-xs text-slate-500">
                    <span>HPP Modal / {p.base_unit}</span>
                    <span className="font-mono-num font-semibold text-slate-700">
                      {formatRp(p.cost_price_per_base)}
                    </span>
                  </div>
                )}

                {/* Multi-unit list */}
                <div className="mt-3 space-y-1">
                  {p.units.map((u) => (
                    <div
                      key={u.id}
                      className="flex items-center justify-between text-xs text-slate-600"
                    >
                      <span>
                        {u.unit_name}{" "}
                        <span className="text-[11px] text-slate-400">
                          ({formatQty(u.conversion_qty)} {p.base_unit})
                        </span>
                      </span>
                      <span className="font-mono-num font-bold text-slate-900">
                        {formatRp(u.sell_price)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3">
                {isOwner && (
                  <>
                    <button
                      onClick={() => {
                        setRestockProduct(p);
                        setRestockType("in");
                        setRestockUnitIdx(0);
                        setRestockQty("1");
                      }}
                      className="flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#14532D]/10 px-3 text-xs font-bold text-[#14532D] hover:bg-[#14532D]/20"
                    >
                      <PackagePlus className="h-3.5 w-3.5" /> Kulakan
                    </button>
                    <button
                      onClick={() => openEditProduct(p)}
                      className="flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Edit3 className="h-3.5 w-3.5" /> Edit
                    </button>
                  </>
                )}
                <button
                  onClick={() => openMovements(p)}
                  className="flex min-h-[36px] items-center justify-center gap-1 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  <History className="h-3.5 w-3.5" /> Mutasi
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Bulk product import modal (Owner) */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="text-base font-extrabold text-[#0D3B1E]">Impor Produk Massal</h3>
                <p className="text-xs text-slate-500">Excel, CSV, TSV, atau tempel data dari spreadsheet.</p>
              </div>
              <button type="button" onClick={() => { setImportOpen(false); resetImport(); }} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4 overflow-y-auto p-5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#14532D] px-3.5 py-2.5 text-xs font-bold text-white hover:bg-[#0D3B1E]">
                  <Upload className="h-4 w-4" /> Pilih File Spreadsheet
                  <input type="file" accept=".xlsx,.xls,.csv,.tsv,text/csv" className="hidden" onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) await previewImport(file);
                    e.target.value = "";
                  }} />
                </label>
                <button type="button" onClick={downloadProductImportTemplate} className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
                  Unduh Template CSV
                </button>
              </div>
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-slate-600"><ClipboardPaste className="h-3.5 w-3.5" /> Tempel data spreadsheet</label>
                <textarea
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder="Tempel header dan baris dari Excel/Google Sheets di sini..."
                  className="min-h-24 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-[#14532D]"
                />
                <button type="button" disabled={!importText.trim()} onClick={() => previewImport()} className="mt-2 rounded-lg border border-[#14532D]/30 px-3 py-2 text-xs font-bold text-[#14532D] disabled:opacity-40">Baca Data Tempelan</button>
              </div>

              {importPayload && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs">
                  <p className="font-bold text-emerald-900">{importPayload.products.length} produk siap diimpor dari {importRows.length} baris.</p>
                  <p className="mt-1 text-emerald-800">Baris dengan SKU sama digabung untuk mendukung beberapa satuan jual.</p>
                </div>
              )}
              {importPayload?.errors.length ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <p className="font-bold">{importPayload.errors.length} baris perlu diperbaiki:</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">{importPayload.errors.slice(0, 8).map((error) => <li key={error}>{error}</li>)}</ul>
                </div>
              ) : null}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase text-slate-500"><tr><th className="px-3 py-2">Nama</th><th className="px-3 py-2">SKU</th><th className="px-3 py-2">Kategori</th><th className="px-3 py-2">Unit</th><th className="px-3 py-2">Harga</th></tr></thead>
                  <tbody>{(importPayload?.products ?? []).slice(0, 8).map((product) => <tr key={product.sku} className="border-t border-slate-100"><td className="px-3 py-2 font-semibold">{product.name}</td><td className="px-3 py-2 font-mono">{product.sku}</td><td className="px-3 py-2">{categories.find((c) => c.id === product.category_id)?.name ?? product.category_id}</td><td className="px-3 py-2">{product.units.map((u) => u.unit_name).join(", ")}</td><td className="px-3 py-2">{product.units.map((u) => formatRp(u.sell_price)).join(", ")}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
            <div className="flex gap-2 border-t border-slate-100 p-4">
              <button type="button" onClick={() => { setImportOpen(false); resetImport(); }} className="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-sm font-bold text-slate-600">Batal</button>
              <button type="button" disabled={importBusy || !importPayload?.products.length || Boolean(importPayload.errors.length)} onClick={handleBulkImport} className="min-h-[44px] flex-[2] rounded-xl bg-[#14532D] text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">{importBusy ? "Mengimpor..." : `Impor ${importPayload?.products.length ?? 0} Produk`}</button>
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Product Modal (Owner) */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveProduct}
            className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 className="text-base font-extrabold text-[#0D3B1E]">
                {editingId ? "Edit Produk & Satuan" : "Tambah Produk Baru"}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">Kategori</label>
                  <select
                    value={prodForm.category_id}
                    onChange={(e) => setProdForm({ ...prodForm, category_id: e.target.value })}
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">SKU / Kode</label>
                  <input
                    required
                    value={prodForm.sku}
                    onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })}
                    placeholder="PPK-NPK16"
                    className="font-mono-num min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">Nama Produk</label>
                <input
                  required
                  value={prodForm.name}
                  onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
                  placeholder="Contoh: Pupuk NPK Mutiara 16-16-16"
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
              </div>

              {editingId !== null && (
                <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={prodForm.is_active === "1"}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, is_active: e.target.checked ? "1" : "0" })
                    }
                    className="mt-0.5 accent-[#14532D]"
                  />
                  <span>
                    <span className="block font-semibold text-slate-700">Produk aktif</span>
                    <span className="block text-xs text-slate-500">
                      Produk nonaktif tidak muncul di kasir.
                    </span>
                  </span>
                </label>
              )}

              {/* Product Image Upload / URL */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                <label className="mb-2 block text-xs font-semibold text-slate-600">
                  Gambar Produk (Opsional)
                </label>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  {prodForm.image_url ? (
                    <div className="relative aspect-[3/4] w-20 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
                      <img
                        src={prodForm.image_url}
                        alt="Preview"
                        className="h-full w-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setProdForm({ ...prodForm, image_url: "" })}
                        className="absolute right-1 top-1 rounded-full bg-slate-900/70 p-0.5 text-white hover:bg-red-600"
                        title="Hapus gambar"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex aspect-[3/4] w-20 shrink-0 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-slate-400">
                      <ImagePlus className="h-6 w-6" />
                    </div>
                  )}

                  <div className="flex-1 space-y-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#14532D]/30 bg-white px-3 py-1.5 text-xs font-bold text-[#14532D] hover:bg-emerald-50">
                      <ImagePlus className="h-3.5 w-3.5" />
                      Pilih Foto / Upload Gambar
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const dataUrl = await compressImageToDataUrl(file);
                            setProdForm((prev) => ({ ...prev, image_url: dataUrl }));
                          } catch (err) {
                            alert(err instanceof Error ? err.message : "Gagal memproses gambar.");
                          }
                          e.target.value = "";
                        }}
                      />
                    </label>
                    <input
                      type="url"
                      value={prodForm.image_url.startsWith("data:") ? "" : prodForm.image_url}
                      onChange={(e) => setProdForm({ ...prodForm, image_url: e.target.value })}
                      placeholder="Atau tempel URL gambar (https://...)"
                      className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#14532D]"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">Satuan Dasar</label>
                  <input
                    required
                    value={prodForm.base_unit}
                    onChange={(e) => setProdForm({ ...prodForm, base_unit: e.target.value })}
                    placeholder="kg / gram / pcs"
                    className="min-h-[40px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                  />
                </div>
                {!editingId && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-500">Stok Awal</label>
                    <input
                      type="number"
                      step="0.1"
                      value={prodForm.stock_base}
                      onChange={(e) => setProdForm({ ...prodForm, stock_base: e.target.value })}
                      className="font-mono-num min-h-[40px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                    />
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">Min. Alert</label>
                  <input
                    type="number"
                    step="0.1"
                    value={prodForm.min_stock_base}
                    onChange={(e) => setProdForm({ ...prodForm, min_stock_base: e.target.value })}
                    className="font-mono-num min-h-[40px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    HPP / {prodForm.base_unit || "unit"}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={prodForm.cost_price_per_base}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, cost_price_per_base: e.target.value })
                    }
                    className="font-mono-num min-h-[40px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                  />
                </div>
              </div>

              {/* Multi-unit builder */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    Satuan Jual & Konversi
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setUnitRows([...unitRows, { unit_name: "", conversion_qty: "1", sell_price: "0" }])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-[#14532D] px-2.5 py-1 text-xs font-bold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" /> Tambah Satuan
                  </button>
                </div>
                <div className="mb-1.5 grid grid-cols-12 gap-2 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <span className="col-span-5">Nama Satuan</span>
                  <span className="col-span-3">Isi ({prodForm.base_unit || "unit"})</span>
                  <span className="col-span-3">Harga (Rp)</span>
                </div>
                <div className="space-y-2">
                  {unitRows.map((u, idx) => (
                    <div key={idx} className="grid grid-cols-12 items-center gap-2">
                      <input
                        required
                        value={u.unit_name}
                        onChange={(e) => {
                          const next = [...unitRows];
                          next[idx].unit_name = e.target.value;
                          setUnitRows(next);
                        }}
                        placeholder="Karung 50kg"
                        className="col-span-5 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                      />
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={u.conversion_qty}
                        onChange={(e) => {
                          const next = [...unitRows];
                          next[idx].conversion_qty = e.target.value;
                          setUnitRows(next);
                        }}
                        placeholder="50"
                        title={`Konversi ke ${prodForm.base_unit}`}
                        className="font-mono-num col-span-3 h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                      />
                      <input
                        required
                        type="number"
                        min="0"
                        value={u.sell_price}
                        onChange={(e) => {
                          const next = [...unitRows];
                          next[idx].sell_price = e.target.value;
                          setUnitRows(next);
                        }}
                        placeholder="Harga Jual"
                        className="font-mono-num col-span-3 h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                      />
                      {unitRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setUnitRows(unitRows.filter((_, i) => i !== idx))}
                          className="col-span-1 flex justify-center text-slate-400 hover:text-[#E65C1C]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="border-t border-slate-100 p-4">
              <button
                type="submit"
                className="min-h-[44px] w-full rounded-xl bg-[#14532D] text-sm font-bold text-white hover:bg-[#0D3B1E]"
              >
                Simpan Produk
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Restock / Kulakan Modal */}
      {restockProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleRestock}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#0D3B1E]">Update Stok: {restockProduct.name}</h3>
                <p className="font-mono-num text-xs text-slate-500">
                  Stok saat ini: {formatQty(restockProduct.stock_base)} {restockProduct.base_unit}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRestockProduct(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRestockType("in")}
                  className={`min-h-[40px] rounded-xl border text-xs font-bold ${
                    restockType === "in"
                      ? "border-[#14532D] bg-[#14532D] text-white"
                      : "border-slate-200 text-slate-600"
                  }`}
                >
                  Stok Masuk (Kulakan)
                </button>
                <button
                  type="button"
                  onClick={() => setRestockType("adjustment")}
                  className={`min-h-[40px] rounded-xl border text-xs font-bold ${
                    restockType === "adjustment"
                      ? "border-[#E65C1C] bg-[#E65C1C] text-white"
                      : "border-slate-200 text-slate-600"
                  }`}
                >
                  Penyesuaian (+/-)
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">Satuan Input</label>
                <select
                  value={restockUnitIdx}
                  onChange={(e) => setRestockUnitIdx(Number(e.target.value))}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                >
                  <option value={-1}>
                    Satuan Dasar ({restockProduct.base_unit})
                  </option>
                  {restockProduct.units.map((u, i) => (
                    <option key={u.id} value={i}>
                      {u.unit_name} (1 = {formatQty(u.conversion_qty)} {restockProduct.base_unit})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">Jumlah</label>
                <input
                  required
                  type="number"
                  step="0.1"
                  value={restockQty}
                  onChange={(e) => setRestockQty(e.target.value)}
                  className="font-mono-num min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm font-bold"
                />
              </div>

              <input
                value={restockNotes}
                onChange={(e) => setRestockNotes(e.target.value)}
                placeholder="Catatan (misal: Kulakan dari CV Tani Makmur)"
                className="min-h-[40px] w-full rounded-xl border border-slate-200 px-3 text-xs"
              />
            </div>

            <button
              type="submit"
              className="mt-4 min-h-[44px] w-full rounded-xl bg-[#14532D] text-sm font-bold text-white hover:bg-[#0D3B1E]"
            >
              Simpan Perubahan Stok
            </button>
          </form>
        </div>
      )}

      {/* Stock Movements Modal */}
      {movementsProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">Riwayat Mutasi Stok</h3>
                <p className="text-xs text-slate-500">{movementsProduct.name}</p>
              </div>
              <button
                onClick={() => setMovementsProduct(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-5">
              {movements.length === 0 ? (
                <p className="text-center text-xs text-slate-400">Belum ada riwayat mutasi.</p>
              ) : (
                movements.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-slate-800">{m.notes}</span>
                      <span className="block text-[11px] text-slate-400">
                        {formatDateTimeWib(m.created_at)} · {m.user_name}
                      </span>
                    </div>
                    <span
                      className={`font-mono-num font-bold ${
                        m.base_qty_change >= 0 ? "text-emerald-700" : "text-[#E65C1C]"
                      }`}
                    >
                      {m.base_qty_change >= 0 ? "+" : ""}
                      {formatQty(m.base_qty_change)} {movementsProduct.base_unit}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
