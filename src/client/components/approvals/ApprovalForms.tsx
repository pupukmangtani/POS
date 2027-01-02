import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, Loader2, Plus, Search, Trash2 } from "lucide-react";
import { apiFetch } from "../../lib/api";
import {
  digitsOnly,
  formatRupiah,
  formatThousandsDigits,
  normalizeSkuInput,
} from "../../lib/approvalCatalog";

interface CatalogUnit {
  id: number;
  unit_name: string;
  conversion_qty: number;
  sell_price: number;
}
interface CatalogProduct {
  id: number;
  name: string;
  sku: string;
  units?: CatalogUnit[];
}
interface CategoryOption {
  id: number;
  name: string;
}

function SubmitError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex items-start gap-1.5 rounded-xl bg-red-50 px-3 py-2 text-[11px] font-semibold leading-relaxed text-red-700">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

function useCatalogData() {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [p, c] = await Promise.all([
          apiFetch<{ products: CatalogProduct[] }>("/api/products"),
          apiFetch<{ categories: CategoryOption[] }>("/api/categories"),
        ]);
        if (!active) return;
        setProducts(p.products ?? []);
        setCategories(c.categories ?? []);
      } catch (e) {
        if (active) setLoadError(e instanceof Error ? e.message : "Gagal memuat data katalog.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  return { products, categories, loading, loadError };
}

function FieldLabel({ htmlFor, children, required }: { htmlFor?: string; children: ReactNode; required?: boolean }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-[11px] font-bold text-slate-600">
      {children} {required && <span className="text-red-500">*</span>}
    </label>
  );
}

const inputCls =
  "min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-[#14532D] focus:ring-2 focus:ring-[#14532D]/15";

// ---------------- Ubah Harga (1 produk, banyak unit) ----------------

export function PriceChangeForm({ onSubmitted, centralKnown, isCentral }: {
  onSubmitted: () => Promise<void> | void;
  centralKnown: boolean;
  isCentral: boolean;
}) {
  const { products, loading, loadError } = useCatalogData();
  const [query, setQuery] = useState("");
  const [productId, setProductId] = useState<number | null>(null);
  const [prices, setPrices] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const blocked = centralKnown && !isCentral;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products.slice(0, 30);
    return products.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)).slice(0, 30);
  }, [products, query]);

  const product = products.find((p) => p.id === productId) ?? null;
  const units = product?.units ?? [];

  const changes = units
    .map((u) => {
      const digits = (prices[u.id] ?? "").trim();
      if (!digits) return null;
      const next = Number(digits);
      if (!Number.isInteger(next) || next <= 0 || next === Number(u.sell_price)) return null;
      return { unit: u, next };
    })
    .filter(Boolean) as Array<{ unit: CatalogUnit; next: number }>;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (blocked) return;
    if (!product) return setError("Pilih satu produk terlebih dahulu.");
    if (changes.length === 0) return setError("Isi minimal satu harga baru yang berbeda dari harga saat ini.");
    setSaving(true);
    try {
      await apiFetch("/api/approvals", {
        method: "POST",
        body: JSON.stringify({
          request_type: "price_change",
          payload: {
            items: changes.map((c) => ({ product_id: product!.id, unit_id: c.unit.id, new_sell_price: c.next })),
          },
        }),
      });
      setProductId(null);
      setQuery("");
      setPrices({});
      await onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengirim pengajuan.");
    } finally {
      setSaving(false);
    }
  }

  if (blocked) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold leading-relaxed text-amber-900">
        Perubahan harga jual global hanya dapat diajukan dari <strong>cabang pusat (Palasari Cibiru)</strong>.
        Cabang sesi Anda bukan cabang pusat, sehingga formulir dinonaktifkan.
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
      <div>
        <h2 className="text-sm font-extrabold text-slate-800">Usulan Ubah Harga</h2>
        <p className="mt-0.5 text-[11px] text-slate-500">Pilih satu produk, lalu isi harga baru per satuan. Harga berlaku global setelah disetujui owner.</p>
      </div>

      <div>
        <FieldLabel htmlFor="price-product-search">Cari produk</FieldLabel>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            id="price-product-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Nama atau SKU..."
            className={`${inputCls} pl-9`}
          />
        </div>
        <div className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-slate-200">
          {loading ? (
            <p className="flex items-center gap-2 px-3 py-3 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Memuat produk...</p>
          ) : loadError ? (
            <p className="px-3 py-3 text-xs font-semibold text-red-600">{loadError}</p>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-3 text-xs text-slate-400">Produk tidak ditemukan.</p>
          ) : (
            filtered.map((p) => (
              <button
                type="button"
                key={p.id}
                onClick={() => setProductId(p.id)}
                className={`flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left last:border-0 hover:bg-slate-50 ${productId === p.id ? "bg-[#14532D]/5" : ""}`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-xs font-bold text-slate-800">{p.name}</span>
                  <span className="font-mono-num block text-[10px] text-slate-400">{p.sku}</span>
                </span>
                {productId === p.id && <span className="h-2 w-2 shrink-0 rounded-full bg-[#14532D]" />}
              </button>
            ))
          )}
        </div>
      </div>

      {product && (
        <div className="space-y-2">
          <p className="text-xs font-extrabold text-[#14532D]">{product.name} · <span className="font-mono-num">{product.sku}</span></p>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[420px] text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Satuan</th>
                  <th className="px-3 py-2">Harga saat ini</th>
                  <th className="px-3 py-2">Harga baru (Rp)</th>
                </tr>
              </thead>
              <tbody>
                {units.map((u) => (
                  <tr key={u.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-bold text-slate-700">{u.unit_name}</td>
                    <td className="font-mono-num px-3 py-2 text-slate-500">{formatRupiah(u.sell_price)}</td>
                    <td className="px-3 py-2">
                      <input
                        inputMode="numeric"
                        aria-label={`Harga baru ${u.unit_name}`}
                        value={formatThousandsDigits(prices[u.id] ?? "")}
                        onChange={(e) => setPrices((prev) => ({ ...prev, [u.id]: digitsOnly(e.target.value) }))}
                        placeholder={String(u.sell_price)}
                        className="font-mono-num min-h-[38px] w-32 rounded-lg border border-slate-200 px-2.5 text-xs font-bold outline-none focus:border-[#14532D]"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {changes.length > 0 && (
            <div className="rounded-xl bg-[#F4C414]/10 px-3 py-2 text-[11px] font-semibold text-[#7A5B00]">
              Ringkasan: {changes.map((c) => `${c.unit.unit_name} ${formatRupiah(c.unit.sell_price)} → ${formatRupiah(c.next)}`).join(" · ")}
            </div>
          )}
        </div>
      )}

      <SubmitError message={error} />
      <button type="submit" disabled={saving || !product} className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#14532D] px-5 text-xs font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-50 sm:w-auto">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Kirim Usulan Harga
      </button>
    </form>
  );
}

// ---------------- Kategori baru ----------------

export function NewCategoryForm({ onSubmitted }: { onSubmitted: () => Promise<void> | void }) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const trimmed = name.trim().replace(/\s+/g, " ");
    if (trimmed.length < 2 || trimmed.length > 100) return setError("Nama kategori wajib 2–100 karakter.");
    setSaving(true);
    try {
      await apiFetch("/api/approvals", { method: "POST", body: JSON.stringify({ request_type: "new_category", payload: { name: trimmed } }) });
      setName("");
      await onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengirim kategori.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
      <div>
        <h2 className="text-sm font-extrabold text-slate-800">Usulan Kategori Baru</h2>
        <p className="mt-0.5 text-[11px] text-slate-500">Nama kategori global; berlaku untuk seluruh cabang setelah disetujui.</p>
      </div>
      <div>
        <FieldLabel htmlFor="cat-name" required>Nama kategori</FieldLabel>
        <input id="cat-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="cth: Pupuk Hayati" className={inputCls} />
      </div>
      <SubmitError message={error} />
      <button type="submit" disabled={saving} className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#14532D] px-5 text-xs font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-50 sm:w-auto">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Kirim Usulan Kategori
      </button>
    </form>
  );
}

// ---------------- Produk baru ----------------

interface UnitRow { key: number; unit_name: string; conversion: string; priceDigits: string }
let unitKeySeq = 1;
function makeUnitRow(): UnitRow {
  return { key: unitKeySeq++, unit_name: "", conversion: "1", priceDigits: "" };
}

export function NewProductForm({ onSubmitted }: { onSubmitted: () => Promise<void> | void }) {
  const { categories, loading, loadError } = useCatalogData();
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [baseUnit, setBaseUnit] = useState("pcs");
  const [minStock, setMinStock] = useState("0");
  const [imageUrl, setImageUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [units, setUnits] = useState<UnitRow[]>([makeUnitRow()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function updateUnit(key: number, patch: Partial<UnitRow>) {
    setUnits((prev) => prev.map((u) => (u.key === key ? { ...u, ...patch } : u)));
  }
  function removeUnit(key: number) {
    setUnits((prev) => (prev.length > 1 ? prev.filter((u) => u.key !== key) : prev));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (name.trim().length < 2) return setError("Nama produk wajib diisi.");
    const normalizedSku = normalizeSkuInput(sku);
    if (!normalizedSku) return setError("SKU wajib diisi.");
    const cat = Number(categoryId);
    if (!Number.isInteger(cat) || cat <= 0) return setError("Pilih kategori produk.");
    const minS = Number(minStock || "0");
    if (!Number.isInteger(minS) || minS < 0) return setError("Minimal stok harus bilangan bulat tidak negatif.");
    const img = imageUrl.trim();
    if (img && !/^https?:\/\/[^\s]+$/i.test(img)) return setError("Tautan gambar harus http/https.");
    if (units.length < 1) return setError("Minimal satu satuan jual.");
    const names = new Set<string>();
    const payloadUnits: Array<{ unit_name: string; conversion_qty: number; sell_price: number }> = [];
    for (const u of units) {
      const unitName = u.unit_name.trim();
      if (!unitName) return setError("Nama setiap satuan wajib diisi.");
      const lk = unitName.toLowerCase();
      if (names.has(lk)) return setError(`Nama satuan "${unitName}" dobel.`);
      names.add(lk);
      const conv = Number(u.conversion);
      if (!Number.isFinite(conv) || conv <= 0) return setError(`Konversi satuan ${unitName} harus angka > 0.`);
      const price = Number(u.priceDigits);
      if (!Number.isInteger(price) || price <= 0) return setError(`Harga jual ${unitName} harus bilangan bulat > 0.`);
      payloadUnits.push({ unit_name: unitName, conversion_qty: conv, sell_price: price });
    }

    setSaving(true);
    try {
      await apiFetch("/api/approvals", {
        method: "POST",
        body: JSON.stringify({
          request_type: "new_product",
          payload: {
            name: name.trim(),
            sku: normalizedSku,
            category_id: cat,
            base_unit: baseUnit.trim() || "pcs",
            units: payloadUnits,
            min_stock: minS,
            image_url: img,
            notes: notes.trim(),
          },
        }),
      });
      setName(""); setSku(""); setCategoryId(""); setBaseUnit("pcs"); setMinStock("0"); setImageUrl(""); setNotes(""); setUnits([makeUnitRow()]);
      await onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengirim usulan produk.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
      <div>
        <h2 className="text-sm font-extrabold text-slate-800">Usulan Produk Baru</h2>
        <p className="mt-0.5 text-[11px] text-slate-500">Produk baru tidak membawa stok awal, HPP, atau harga beli. Setelah disetujui, stok &amp; HPP seluruh cabang bernilai 0.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="np-name" required>Nama produk</FieldLabel>
          <input id="np-name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="cth: Pupuk Organik X" />
        </div>
        <div>
          <FieldLabel htmlFor="np-sku" required>SKU</FieldLabel>
          <input id="np-sku" value={sku} onChange={(e) => setSku(normalizeSkuInput(e.target.value))} className={`${inputCls} font-mono-num uppercase`} placeholder="cth: POC-X-01" />
        </div>
        <div>
          <FieldLabel htmlFor="np-category" required>Kategori</FieldLabel>
          <select id="np-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputCls} disabled={loading}>
            <option value="">{loading ? "Memuat..." : "Pilih kategori"}</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <FieldLabel htmlFor="np-baseunit">Satuan dasar</FieldLabel>
          <input id="np-baseunit" value={baseUnit} maxLength={20} onChange={(e) => setBaseUnit(e.target.value)} className={inputCls} placeholder="pcs / kg" />
        </div>
        <div>
          <FieldLabel htmlFor="np-minstock">Minimal stok</FieldLabel>
          <input id="np-minstock" inputMode="numeric" value={minStock} onChange={(e) => setMinStock(digitsOnly(e.target.value))} className={`${inputCls} font-mono-num`} />
        </div>
        <div>
          <FieldLabel htmlFor="np-image">Tautan gambar (opsional)</FieldLabel>
          <input id="np-image" type="url" inputMode="url" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://..." className={inputCls} />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <FieldLabel>Satuan jual</FieldLabel>
          <button type="button" onClick={() => setUnits((u) => [...u, makeUnitRow()])} className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#14532D]/30 px-2.5 text-[11px] font-bold text-[#14532D] hover:bg-[#14532D]/5">
            <Plus className="h-3.5 w-3.5" /> Tambah Satuan
          </button>
        </div>
        <div className="space-y-2">
          <div className="hidden grid-cols-[1.2fr_1fr_1.2fr_40px] gap-2 px-1 text-[10px] font-bold uppercase text-slate-400 sm:grid">
            <span>Nama</span><span>Konversi</span><span>Harga jual</span><span />
          </div>
          {units.map((u) => (
            <div key={u.key} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 p-2 sm:grid-cols-[1.2fr_1fr_1.2fr_40px] sm:items-center sm:border-0 sm:p-0">
              <input aria-label="Nama satuan" value={u.unit_name} onChange={(e) => updateUnit(u.key, { unit_name: e.target.value })} placeholder="Nama satuan (pcs/box)" className="min-h-[40px] rounded-lg border border-slate-200 px-2.5 text-xs" />
              <input aria-label="Konversi" inputMode="decimal" value={u.conversion} onChange={(e) => updateUnit(u.key, { conversion: e.target.value.replace(/[^\d.]/g, "") })} placeholder="1" className="font-mono-num min-h-[40px] rounded-lg border border-slate-200 px-2.5 text-xs" />
              <input aria-label="Harga jual" inputMode="numeric" value={formatThousandsDigits(u.priceDigits)} onChange={(e) => updateUnit(u.key, { priceDigits: digitsOnly(e.target.value) })} placeholder="Rp" className="font-mono-num min-h-[40px] rounded-lg border border-slate-200 px-2.5 text-xs font-bold" />
              <button type="button" aria-label="Hapus satuan" onClick={() => removeUnit(u.key)} disabled={units.length === 1} className="grid h-10 w-10 place-items-center justify-self-end rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30 sm:justify-self-center">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div>
        <FieldLabel htmlFor="np-notes">Catatan (opsional)</FieldLabel>
        <textarea id="np-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs" />
      </div>

      {loadError && <SubmitError message={loadError} />}
      <SubmitError message={error} />
      <button type="submit" disabled={saving} className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#14532D] px-5 text-xs font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-50 sm:w-auto">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Kirim Usulan Produk
      </button>
    </form>
  );
}

// ---------------- General (sesuai form lama) ----------------

export function GeneralForm({ onSubmitted }: { onSubmitted: () => Promise<void> | void }) {
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (title.trim().length < 3 || title.trim().length > 160) return setError("Judul 3–160 karakter.");
    if (summary.length > 1000) return setError("Ringkasan maksimal 1000 karakter.");
    setSaving(true);
    try {
      await apiFetch("/api/approvals", {
        method: "POST",
        body: JSON.stringify({ request_type: "general", title: title.trim(), summary: summary.trim(), payload: { catatan: summary.trim() } }),
      });
      setTitle(""); setSummary("");
      await onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengirim pengajuan.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
      <h2 className="text-sm font-extrabold text-slate-800">Pengajuan Umum</h2>
      <div>
        <FieldLabel htmlFor="g-title" required>Judul</FieldLabel>
        <input id="g-title" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} className={inputCls} placeholder="Ringkasan singkat pengajuan" />
      </div>
      <div>
        <FieldLabel htmlFor="g-summary">Ringkasan / catatan</FieldLabel>
        <textarea id="g-summary" rows={4} maxLength={1000} value={summary} onChange={(e) => setSummary(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs" placeholder="Jelaskan detail yang ingin diajukan..." />
      </div>
      <SubmitError message={error} />
      <button type="submit" disabled={saving} className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#14532D] px-5 text-xs font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-50 sm:w-auto">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Kirim Pengajuan Umum
      </button>
    </form>
  );
}
