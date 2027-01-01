import { useEffect, useState } from "react";
import { Search, Receipt, Ban } from "lucide-react";
import { apiFetch, formatDateTimeWib, formatRp } from "../lib/api";
import type { StoreSettings, Transaction, TransactionItem, User } from "../types";
import { ReceiptModal } from "../components/ReceiptModal";

interface TransactionsPageProps {
  user: User;
  settings?: Partial<StoreSettings>;
}

export function TransactionsPage({ user, settings }: TransactionsPageProps) {
  // Void dan tampilan riwayat penuh hanya untuk owner mode normal;
  // owner Mode Pengganti diperlakukan seperti kasir.
  const isOwner = user.role === "owner" && user.mode === "normal";
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [receiptData, setReceiptData] = useState<{
    transaction: Transaction;
    items: TransactionItem[];
  } | null>(null);

  async function load() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);
      if (search.trim()) params.set("q", search.trim());
      const res = await apiFetch<{ transactions: Transaction[] }>(
        `/api/transactions?${params.toString()}`
      );
      setTransactions(res.transactions);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [statusFilter]);

  async function openReceipt(id: number) {
    const detail = await apiFetch<{ transaction: Transaction; items: TransactionItem[] }>(
      `/api/transactions/${id}`
    );
    setReceiptData(detail);
  }

  async function handleVoid(id: number, invoiceNo: string) {
    if (!confirm(`Yakin ingin membatalkan (VOID) transaksi ${invoiceNo}? Stok akan dikembalikan.`)) {
      return;
    }
    try {
      await apiFetch(`/api/transactions/${id}/void`, { method: "POST" });
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal void transaksi.");
    }
  }

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="mb-6">
        <h1 className="text-xl font-extrabold text-[#0D3B1E]">
          {isOwner ? "Riwayat Transaksi" : "Transaksi Hari Ini"}
        </h1>
        <p className="text-xs text-slate-500">
          {isOwner
            ? "Pantau seluruh transaksi, kirim ulang struk WA, atau batalkan transaksi"
            : "Daftar transaksi yang tercatat hari ini"}
        </p>
      </div>

      {/* Filters */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            load();
          }}
          className="relative flex-1"
        >
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor invoice atau nama pelanggan (Enter)..."
            className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm outline-none focus:border-[#14532D]"
          />
        </form>
        <div className="flex gap-2">
          {[
            { id: "", label: "Semua" },
            { id: "lunas", label: "Lunas" },
            { id: "kasbon", label: "Kasbon" },
            { id: "void", label: "Void" },
          ].map((s) => (
            <button
              key={s.id}
              onClick={() => setStatusFilter(s.id)}
              className={`min-h-[40px] rounded-xl px-3.5 text-xs font-bold transition ${
                statusFilter === s.id
                  ? "bg-[#14532D] text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      {loading ? (
        <div className="space-y-2.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-slate-200/70" />
          ))}
        </div>
      ) : transactions.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white text-slate-400">
          <p className="text-sm font-semibold">Belum ada transaksi</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {transactions.map((t) => (
            <div
              key={t.id}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:flex-row sm:items-center"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-num text-sm font-extrabold text-slate-900">
                    {t.invoice_no}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                      t.status === "lunas"
                        ? "bg-emerald-50 text-emerald-700"
                        : t.status === "kasbon"
                        ? "bg-amber-50 text-[#E65C1C]"
                        : "bg-red-50 text-red-700"
                    }`}
                  >
                    {t.status}
                  </span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                    {t.payment_method.replace("_", " ")}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {formatDateTimeWib(t.created_at)} · Kasir: {t.cashier_name}
                  {t.customer_name ? ` · Pelanggan: ${t.customer_name}` : ""}
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 sm:justify-end">
                <div className="text-left sm:text-right">
                  <span className="font-mono-num block text-base font-extrabold text-[#14532D]">
                    {formatRp(t.total)}
                  </span>
                  {t.status === "kasbon" && (
                    <span className="font-mono-num text-[11px] font-semibold text-[#E65C1C]">
                      Sisa: {formatRp(Math.max(0, t.total - t.paid_amount))}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => openReceipt(t.id)}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <Receipt className="h-3.5 w-3.5" /> Struk
                  </button>
                  {isOwner && t.status !== "void" && (
                    <button
                      onClick={() => handleVoid(t.id, t.invoice_no)}
                      className="flex min-h-[38px] items-center gap-1 rounded-xl border border-red-200 bg-red-50/70 px-3 text-xs font-bold text-red-600 hover:bg-red-100"
                    >
                      <Ban className="h-3.5 w-3.5" /> Void
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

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
