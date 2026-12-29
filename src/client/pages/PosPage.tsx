import { useEffect, useMemo, useState } from "react";
import {
  Search,
  ShoppingCart,
  Plus,
  Minus,
  Trash2,
  UserPlus,
  Banknote,
  QrCode,
  Clock,
  CheckCircle2,
  AlertTriangle,
  X,
  Layers,
  Package,
} from "lucide-react";
import { apiFetch, formatQty, formatRp } from "../lib/api";
import type {
  Category,
  Customer,
  Product,
  ProductUnit,
  StoreSettings,
  Transaction,
  TransactionItem,
} from "../types";
import { ReceiptModal } from "../components/ReceiptModal";

interface CartItem {
  key: string;
  product: Product;
  unit: ProductUnit;
  qty: number;
  customDiscount: number;
}

interface PosPageProps {
  settings?: Partial<StoreSettings>;
  canCheckout?: boolean;
}

export function PosPage({ settings, canCheckout = true }: PosPageProps) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<number | "all">("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | "">("");
  const [globalDiscount, setGlobalDiscount] = useState<number>(0);
  const [notes, setNotes] = useState("");

  // Modals
  const [unitPickerProduct, setUnitPickerProduct] = useState<Product | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);

  // Payment state
  const [paymentMethod, setPaymentMethod] = useState<"tunai" | "qris" | "transfer" | "kasbon" | "dp_kasbon">("tunai");
  const [paidInput, setPaidInput] = useState<string>("");
  const [dueDate, setDueDate] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Receipt modal
  const [receiptData, setReceiptData] = useState<{
    transaction: Transaction;
    items: TransactionItem[];
  } | null>(null);

  // Quick Add Customer state
  const [newCustName, setNewCustName] = useState("");
  const [newCustPhone, setNewCustPhone] = useState("");
  const [newCustAddr, setNewCustAddr] = useState("");

  async function loadData() {
    setLoading(true);
    try {
      const [catRes, prodRes, custRes] = await Promise.all([
        apiFetch<{ categories: Category[] }>("/api/categories"),
        apiFetch<{ products: Product[] }>("/api/products"),
        apiFetch<{ customers: Customer[] }>("/api/customers"),
      ]);
      setCategories(catRes.categories);
      setProducts(prodRes.products);
      setCustomers(custRes.customers);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== "all" && p.category_id !== selectedCategory) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
    });
  }, [products, selectedCategory, search]);

  const subtotal = useMemo(
    () =>
      cart.reduce(
        (sum, item) => sum + Math.max(0, item.qty * item.unit.sell_price - item.customDiscount),
        0
      ),
    [cart]
  );
  const grandTotal = Math.max(0, subtotal - globalDiscount);
  const totalCartItems = useMemo(() => cart.reduce((s, i) => s + i.qty, 0), [cart]);

  function addToCart(product: Product, unit: ProductUnit, qty = 1) {
    const key = `${product.id}-${unit.id}`;
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + qty };
        return next;
      }
      return [...prev, { key, product, unit, qty, customDiscount: 0 }];
    });
  }

  function handleProductClick(product: Product) {
    if (product.stock_base <= 0) return;
    if (product.units.length === 1) {
      addToCart(product, product.units[0], 1);
    } else if (product.units.length > 1) {
      setUnitPickerProduct(product);
    }
  }

  function updateCartQty(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((i) => (i.key === key ? { ...i, qty: Math.max(0, Number((i.qty + delta).toFixed(2))) } : i))
        .filter((i) => i.qty > 0)
    );
  }

  function openPaymentModal() {
    setErrorMsg("");
    setPaymentMethod("tunai");
    setPaidInput(String(grandTotal));
    const defaultDays = Number(settings?.default_due_days || 14);
    const d = new Date(Date.now() + defaultDays * 86400000);
    setDueDate(d.toISOString().slice(0, 10));
    setPaymentOpen(true);
  }

  async function handleCheckout() {
    setErrorMsg("");
    if (!canCheckout) {
      setErrorMsg("Owner tidak dapat membuat transaksi operasional dalam mode normal. Gunakan Mode Pengganti.");
      return;
    }
    const isKasbon = paymentMethod === "kasbon" || paymentMethod === "dp_kasbon";
    if (isKasbon && !selectedCustomerId) {
      setErrorMsg("Transaksi kasbon wajib memilih pelanggan/petani langganan.");
      return;
    }

    const paidAmount =
      paymentMethod === "kasbon"
        ? 0
        : paymentMethod === "qris" || paymentMethod === "transfer"
        ? grandTotal
        : Number(paidInput || 0);

    if (paymentMethod === "tunai" && paidAmount < grandTotal) {
      setErrorMsg("Uang tunai diterima kurang dari total belanja.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ transaction_id: number }>("/api/transactions", {
        method: "POST",
        body: JSON.stringify({
          customer_id: selectedCustomerId || null,
          items: cart.map((i) => ({
            product_id: i.product.id,
            unit_id: i.unit.id,
            qty: i.qty,
            custom_discount: i.customDiscount,
          })),
          discount: globalDiscount,
          payment_method: paymentMethod,
          paid_amount: paidAmount,
          due_date: isKasbon ? dueDate : undefined,
          notes,
        }),
      });

      const detail = await apiFetch<{ transaction: Transaction; items: TransactionItem[] }>(
        `/api/transactions/${res.transaction_id}`
      );
      setReceiptData(detail);
      setCart([]);
      setGlobalDiscount(0);
      setNotes("");
      setSelectedCustomerId("");
      setPaymentOpen(false);
      setMobileCartOpen(false);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal menyimpan transaksi.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await apiFetch<Customer>("/api/customers", {
        method: "POST",
        body: JSON.stringify({
          name: newCustName,
          phone: newCustPhone,
          address: newCustAddr,
        }),
      });
      await loadData();
      setSelectedCustomerId(created.id);
      setAddCustomerOpen(false);
      setNewCustName("");
      setNewCustPhone("");
      setNewCustAddr("");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal menambah pelanggan.");
    }
  }

  const paidNum = Number(paidInput || 0);
  const kembalian = paymentMethod === "tunai" ? Math.max(0, paidNum - grandTotal) : 0;
  const sisaKasbon =
    paymentMethod === "kasbon"
      ? grandTotal
      : paymentMethod === "dp_kasbon"
      ? Math.max(0, grandTotal - paidNum)
      : 0;

  const CartPanelContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <ShoppingCart className="h-5 w-5 text-[#14532D]" />
          <h2 className="text-base font-bold text-slate-900">Keranjang</h2>
          {totalCartItems > 0 && (
            <span className="rounded-full bg-[#14532D] px-2 py-0.5 text-xs font-bold text-white">
              {formatQty(totalCartItems)}
            </span>
          )}
        </div>
        {cart.length > 0 && (
          <button
            onClick={() => setCart([])}
            className="text-xs font-semibold text-slate-400 hover:text-[#E65C1C]"
          >
            Kosongkan
          </button>
        )}
      </div>

      {/* Customer Selector */}
      <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-3">
        <div className="flex items-center gap-2">
          <select
            value={selectedCustomerId}
            onChange={(e) => setSelectedCustomerId(e.target.value ? Number(e.target.value) : "")}
            className="min-h-[40px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 outline-none focus:border-[#14532D]"
          >
            <option value="">Pelanggan Umum (Walk-in)</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} {c.total_debt > 0 ? `(Kasbon ${formatRp(c.total_debt)})` : ""}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setAddCustomerOpen(true)}
            title="Tambah Petani Baru"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white text-[#14532D] hover:bg-emerald-50"
          >
            <UserPlus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Cart Items */}
      <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
        {cart.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center text-center text-slate-400">
            <ShoppingCart className="mb-2 h-10 w-10 opacity-30" />
            <p className="text-sm font-medium">Keranjang masih kosong</p>
            <p className="text-xs">Ketuk produk di sebelah kiri untuk menambahkan.</p>
          </div>
        ) : (
          cart.map((item) => (
            <div
              key={item.key}
              className="rounded-xl border border-slate-200/80 bg-white p-3 shadow-2xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-800">{item.product.name}</p>
                  <p className="text-xs font-medium text-[#14532D]">
                    {item.unit.unit_name} ·{" "}
                    <span className="font-mono-num">{formatRp(item.unit.sell_price)}</span>
                  </p>
                </div>
                <button
                  onClick={() => setCart((p) => p.filter((x) => x.key !== item.key))}
                  className="rounded-lg p-1 text-slate-300 hover:bg-red-50 hover:text-[#E65C1C]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-2.5 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => updateCartQty(item.key, -1)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <input
                    type="number"
                    step="0.5"
                    min="0.1"
                    value={item.qty}
                    onChange={(e) => {
                      const val = Math.max(0.1, Number(e.target.value) || 0.1);
                      setCart((prev) =>
                        prev.map((x) => (x.key === item.key ? { ...x, qty: val } : x))
                      );
                    }}
                    className="font-mono-num h-8 w-14 rounded-lg border border-slate-200 text-center text-xs font-bold outline-none focus:border-[#14532D]"
                  />
                  <button
                    onClick={() => updateCartQty(item.key, 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <span className="font-mono-num text-sm font-bold text-slate-900">
                  {formatRp(item.qty * item.unit.sell_price - item.customDiscount)}
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Cart Footer */}
      {cart.length > 0 && (
        <div className="border-t border-slate-200 bg-white p-4">
          <div className="mb-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-500">Diskon Total (Rp)</span>
              <input
                type="number"
                min="0"
                value={globalDiscount || ""}
                onChange={(e) => setGlobalDiscount(Math.max(0, Number(e.target.value) || 0))}
                placeholder="0"
                className="font-mono-num h-8 w-28 rounded-lg border border-slate-200 px-2.5 text-right text-xs font-semibold outline-none focus:border-[#14532D]"
              />
            </div>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan transaksi (opsional)..."
              className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs outline-none focus:border-[#14532D]"
            />
          </div>

          <div className="mb-3 flex items-center justify-between rounded-xl bg-emerald-50/70 px-3.5 py-2.5">
            <span className="text-sm font-semibold text-[#0D3B1E]">Total Tagihan</span>
            <span className="font-mono-num text-lg font-extrabold text-[#14532D]">
              {formatRp(grandTotal)}
            </span>
          </div>

          <button
            onClick={openPaymentModal}
            disabled={!canCheckout}
            title={
              canCheckout
                ? undefined
                : "Owner hanya dapat bertransaksi dalam Mode Pengganti."
            }
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#14532D] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#0D3B1E] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Bayar Sekarang
          </button>
          {!canCheckout && (
            <p className="mt-2 text-center text-[11px] font-medium text-amber-700">
              Mode normal owner hanya dapat melihat POS. Login dengan Mode Pengganti untuk bertransaksi.
            </p>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col lg:h-screen lg:flex-row lg:overflow-hidden">
      {/* Left: Catalog */}
      <div className={`flex min-w-0 flex-1 flex-col p-4 sm:p-6 lg:overflow-hidden ${cart.length > 0 ? "pb-20 lg:pb-6" : ""}`}>
        {/* Search & Filter Header */}
        <div className="mb-4 space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-xl font-extrabold text-[#0D3B1E]">POS Kasir</h1>
              <p className="text-xs text-slate-500">Pilih produk & satuan jual (otomatis potong stok dasar)</p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari pupuk, benih, obat..."
                className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm outline-none transition focus:border-[#14532D] focus:ring-2 focus:ring-[#14532D]/10"
              />
            </div>
          </div>

          {!canCheckout && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-800">
              Mode normal owner tidak dapat membuat transaksi operasional. Gunakan login Owner Mode
              Pengganti untuk melayani penjualan di cabang.
            </div>
          )}

          {/* Category Pills */}
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
            <button
              onClick={() => setSelectedCategory("all")}
              className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                selectedCategory === "all"
                  ? "bg-[#14532D] text-white shadow-xs"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              Semua
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  selectedCategory === cat.id
                    ? "bg-[#14532D] text-white shadow-xs"
                    : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>

        {/* Product Grid */}
        <div className="flex-1 lg:overflow-y-auto lg:pr-1">
          {loading ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-36 animate-pulse rounded-2xl bg-slate-200/70" />
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="flex h-56 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white text-slate-400">
              <p className="text-sm font-semibold">Produk tidak ditemukan</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {filteredProducts.map((product) => {
                const outOfStock = product.stock_base <= 0;
                const lowestUnit = product.units[product.units.length - 1];
                return (
                  <button
                    key={product.id}
                    disabled={outOfStock}
                    onClick={() => handleProductClick(product)}
                    className={`group flex flex-col justify-between rounded-2xl border p-3.5 text-left transition ${
                      outOfStock
                        ? "cursor-not-allowed border-slate-200 bg-slate-100 opacity-60"
                        : "border-slate-200/80 bg-white shadow-2xs hover:border-[#14532D] hover:shadow-md active:scale-[0.98]"
                    }`}
                  >
                    <div>
                      {product.image_url ? (
                        <img
                          src={product.image_url}
                          alt={product.name}
                          className="mb-2.5 aspect-[3/4] w-full rounded-xl border border-slate-100 object-cover"
                        />
                      ) : (
                        <div className="mb-2.5 flex h-24 w-full items-center justify-center rounded-xl border border-slate-100 bg-gradient-to-br from-emerald-50/70 to-slate-50 text-[#14532D]/35">
                          <Package className="h-7 w-7" />
                        </div>
                      )}
                      <div className="mb-1.5 flex items-center justify-between gap-1">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          {product.category_name}
                        </span>
                        {product.is_low_stock && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-[#E65C1C]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#E65C1C]">
                            <AlertTriangle className="h-3 w-3" /> Tipis
                          </span>
                        )}
                      </div>
                      <h3 className="line-clamp-2 text-sm font-bold text-slate-900 group-hover:text-[#14532D]">
                        {product.name}
                      </h3>
                    </div>

                    <div className="mt-3 border-t border-slate-100 pt-2.5">
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="font-mono-num text-sm font-extrabold text-[#14532D]">
                          {lowestUnit ? formatRp(lowestUnit.sell_price) : "-"}
                        </span>
                        {product.units.length > 1 && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-[#F4C414]/25 px-1.5 py-0.5 text-[10px] font-bold text-[#0D3B1E]">
                            <Layers className="h-2.5 w-2.5" /> {product.units.length} satuan
                          </span>
                        )}
                      </div>
                      <p className="font-mono-num mt-1 text-[11px] text-slate-500">
                        Stok: <strong className="text-slate-700">{formatQty(product.stock_base)}</strong>{" "}
                        {product.base_unit}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right: Desktop Cart Sidebar */}
      <aside className="hidden w-96 shrink-0 border-l border-slate-200/80 bg-white lg:block">
        {CartPanelContent}
      </aside>

      {/* Mobile Floating Cart Bar */}
      {cart.length > 0 && (
        <div className="fixed inset-x-4 bottom-20 z-20 lg:hidden">
          <button
            onClick={() => setMobileCartOpen(true)}
            className="flex w-full items-center justify-between rounded-2xl bg-[#14532D] px-4 py-3.5 text-white shadow-xl"
          >
            <div className="flex items-center gap-2.5">
              <ShoppingCart className="h-5 w-5 text-[#F4C414]" />
              <span className="text-sm font-bold">{formatQty(totalCartItems)} item di keranjang</span>
            </div>
            <span className="font-mono-num text-base font-extrabold">{formatRp(grandTotal)}</span>
          </button>
        </div>
      )}

      {/* Mobile Cart Sheet */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-40 flex flex-col justify-end bg-slate-900/50 lg:hidden">
          <div className="flex h-[85vh] flex-col rounded-t-3xl bg-white shadow-2xl">
            <div className="flex items-center justify-end px-4 pt-3">
              <button
                onClick={() => setMobileCartOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1">{CartPanelContent}</div>
          </div>
        </div>
      )}

      {/* Multi-Unit Picker Modal */}
      {unitPickerProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl">
            <div className="mb-4 flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">{unitPickerProduct.name}</h3>
                <p className="font-mono-num text-xs text-slate-500">
                  Sisa stok: {formatQty(unitPickerProduct.stock_base)} {unitPickerProduct.base_unit}
                </p>
              </div>
              <button
                onClick={() => setUnitPickerProduct(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Pilih Satuan Jual
            </p>
            <div className="space-y-2">
              {unitPickerProduct.units.map((u) => {
                const enough = unitPickerProduct.stock_base >= u.conversion_qty;
                return (
                  <button
                    key={u.id}
                    disabled={!enough}
                    onClick={() => {
                      addToCart(unitPickerProduct, u, 1);
                      setUnitPickerProduct(null);
                    }}
                    className={`flex min-h-[52px] w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition ${
                      enough
                        ? "border-slate-200 hover:border-[#14532D] hover:bg-emerald-50/50"
                        : "cursor-not-allowed border-slate-100 bg-slate-50 opacity-50"
                    }`}
                  >
                    <div>
                      <span className="block text-sm font-bold text-slate-800">{u.unit_name}</span>
                      <span className="font-mono-num text-[11px] text-slate-500">
                        Potong {formatQty(u.conversion_qty)} {unitPickerProduct.base_unit}
                      </span>
                    </div>
                    <span className="font-mono-num text-sm font-extrabold text-[#14532D]">
                      {formatRp(u.sell_price)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Payment Modal */}
      {paymentOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-[#0D3B1E]">Pembayaran</h3>
              <button
                onClick={() => setPaymentOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 rounded-xl bg-emerald-50/80 p-3.5 text-center">
              <span className="text-xs font-semibold text-slate-600">Total yang harus dibayar</span>
              <div className="font-mono-num mt-0.5 text-2xl font-extrabold text-[#14532D]">
                {formatRp(grandTotal)}
              </div>
            </div>

            {errorMsg && (
              <div className="mb-3 rounded-xl bg-[#E65C1C]/10 px-3.5 py-2.5 text-xs font-semibold text-[#E65C1C]">
                {errorMsg}
              </div>
            )}

            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { id: "tunai", label: "Tunai", icon: Banknote },
                { id: "qris", label: "QRIS", icon: QrCode },
                { id: "kasbon", label: "Kasbon", icon: Clock },
                { id: "dp_kasbon", label: "DP + Kasbon", icon: CheckCircle2 },
              ].map((m) => {
                const Icon = m.icon;
                const active = paymentMethod === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(m.id as typeof paymentMethod);
                      if (m.id === "tunai") setPaidInput(String(grandTotal));
                      if (m.id === "dp_kasbon") setPaidInput("");
                    }}
                    className={`flex flex-col items-center gap-1 rounded-xl border p-2.5 text-xs font-bold transition ${
                      active
                        ? "border-[#14532D] bg-[#14532D] text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>

            {(paymentMethod === "tunai" || paymentMethod === "dp_kasbon") && (
              <div className="mb-4 space-y-2.5">
                <label className="block text-xs font-semibold text-slate-600">
                  {paymentMethod === "tunai" ? "Uang Diterima (Rp)" : "Nominal DP Awal (Rp)"}
                </label>
                <input
                  type="number"
                  value={paidInput}
                  onChange={(e) => setPaidInput(e.target.value)}
                  placeholder="0"
                  className="font-mono-num min-h-[46px] w-full rounded-xl border border-slate-200 px-3.5 text-base font-bold outline-none focus:border-[#14532D]"
                />
                {paymentMethod === "tunai" && (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {[grandTotal, 50000, 100000, 200000, 500000].map((amt, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setPaidInput(String(amt))}
                          className="font-mono-num rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          {i === 0 ? "Uang Pas" : formatRp(amt)}
                        </button>
                      ))}
                    </div>
                    <div className="flex justify-between rounded-xl bg-slate-100 px-3.5 py-2.5 text-sm">
                      <span className="font-medium text-slate-600">Kembalian</span>
                      <span className="font-mono-num font-extrabold text-[#14532D]">
                        {formatRp(kembalian)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            )}

            {(paymentMethod === "kasbon" || paymentMethod === "dp_kasbon") && (
              <div className="mb-4 space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                <div className="flex justify-between text-xs font-semibold text-amber-900">
                  <span>Sisa Masuk Kasbon</span>
                  <span className="font-mono-num font-extrabold text-[#E65C1C]">
                    {formatRp(sisaKasbon)}
                  </span>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">
                    Jatuh Tempo Kasbon
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold"
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={submitting || !canCheckout}
              onClick={handleCheckout}
              className="flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#14532D] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#0D3B1E] disabled:opacity-60"
            >
              {submitting ? "Menyimpan Transaksi..." : "Selesaikan & Buat Struk"}
            </button>
          </div>
        </div>
      )}

      {/* Quick Add Customer Modal */}
      {addCustomerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCreateCustomer}
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Tambah Petani Langganan</h3>
              <button
                type="button"
                onClick={() => setAddCustomerOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                required
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                placeholder="Nama Petani / Pelanggan *"
                className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-[#14532D]"
              />
              <input
                required
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                placeholder="No. WhatsApp (cth: 08123456789) *"
                className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-[#14532D]"
              />
              <input
                value={newCustAddr}
                onChange={(e) => setNewCustAddr(e.target.value)}
                placeholder="Alamat / Blok Lahan"
                className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-[#14532D]"
              />
            </div>
            <button
              type="submit"
              className="mt-4 min-h-[44px] w-full rounded-xl bg-[#14532D] text-sm font-bold text-white hover:bg-[#0D3B1E]"
            >
              Simpan Pelanggan
            </button>
          </form>
        </div>
      )}

      {/* Digital Receipt Modal */}
      {receiptData && (
        <ReceiptModal
          transaction={receiptData.transaction}
          items={receiptData.items}
          settings={settings}
          onClose={() => setReceiptData(null)}
        />
      )}
    </div>
  );
}
