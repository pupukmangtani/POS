import { useEffect, useMemo, useState } from "react";
import {
  Search,
  UserPlus,
  Phone,
  MapPin,
  AlertCircle,
  Wallet,
  MessageCircle,
  X,
  CheckCircle2,
} from "lucide-react";
import {
  apiFetch,
  buildWhatsAppDebtPaymentUrl,
  formatDateShort,
  formatDateTimeWib,
  formatRp,
} from "../lib/api";
import type { Customer, StoreSettings, Transaction, User } from "../types";

interface KasbonPageProps {
  user: User;
  settings?: Partial<StoreSettings>;
}

interface DebtPayment {
  id: number;
  amount: number;
  payment_method: string;
  notes: string;
  created_at: string;
  user_name: string;
}

export function KasbonPage({ user, settings }: KasbonPageProps) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState("");
  const [onlyDebt, setOnlyDebt] = useState(false);
  const [loading, setLoading] = useState(true);

  const [detail, setDetail] = useState<{
    customer: Customer;
    transactions: Array<Transaction & { remaining_debt: number }>;
    payments: DebtPayment[];
  } | null>(null);

  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<"tunai" | "transfer" | "qris">("tunai");
  const [payNotes, setPayNotes] = useState("");
  const [paying, setPaying] = useState(false);
  const [waKwitansiUrl, setWaKwitansiUrl] = useState<string | null>(null);

  // Add Customer modal
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", address: "", notes: "", credit_limit: "0" });

  async function loadCustomers() {
    setLoading(true);
    try {
      const res = await apiFetch<{ customers: Customer[] }>("/api/customers");
      setCustomers(res.customers);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadCustomers();
  }, []);

  async function openDetail(id: number) {
    setWaKwitansiUrl(null);
    const res = await apiFetch<{
      customer: Customer;
      transactions: Array<Transaction & { remaining_debt: number }>;
      payments: DebtPayment[];
    }>(`/api/customers/${id}`);
    setDetail(res);
    setPayAmount(res.customer.total_debt > 0 ? String(res.customer.total_debt) : "");
  }

  async function handlePayDebt(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setPaying(true);
    try {
      const res = await apiFetch<{
        payment: {
          customer_name: string;
          customer_phone: string;
          amount: number;
          remaining_debt: number;
          payment_method: string;
          created_at: string;
        };
      }>(`/api/customers/${detail.customer.id}/pay-debt`, {
        method: "POST",
        body: JSON.stringify({
          amount: Number(payAmount),
          payment_method: payMethod,
          notes: payNotes,
        }),
      });

      const waUrl = buildWhatsAppDebtPaymentUrl({
        customerName: res.payment.customer_name,
        customerPhone: res.payment.customer_phone,
        amount: res.payment.amount,
        remainingDebt: res.payment.remaining_debt,
        method: res.payment.payment_method,
        createdAt: res.payment.created_at,
        storeName: settings?.store_name,
      });
      setWaKwitansiUrl(waUrl);
      setPayNotes("");
      await loadCustomers();
      await openDetail(detail.customer.id);
      setWaKwitansiUrl(waUrl);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal mencatat pembayaran.");
    } finally {
      setPaying(false);
    }
  }

  async function handleAddCustomer(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch("/api/customers", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          credit_limit: Number(form.credit_limit || 0),
        }),
      });
      setAddOpen(false);
      setForm({ name: "", phone: "", address: "", notes: "", credit_limit: "0" });
      await loadCustomers();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal menambah pelanggan.");
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (onlyDebt && c.total_debt <= 0) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q)
      );
    });
  }, [customers, search, onlyDebt]);

  const totalAllDebt = useMemo(() => customers.reduce((s, c) => s + c.total_debt, 0), [customers]);

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-[#0D3B1E]">Buku Kasbon & Pelanggan</h1>
          <p className="text-xs text-slate-500">
            Kelola petani langganan, catatan piutang, dan pelunasan via WhatsApp
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-right">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-amber-800">
              Total Piutang Aktif
            </span>
            <span className="font-mono-num text-sm font-extrabold text-[#E65C1C]">
              {formatRp(totalAllDebt)}
            </span>
          </div>
          <button
            onClick={() => setAddOpen(true)}
            className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#14532D] px-4 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-[#0D3B1E]"
          >
            <UserPlus className="h-4 w-4" />
            <span>Tambah Petani</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama petani, no. WA, atau blok lahan..."
            className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm outline-none focus:border-[#14532D]"
          />
        </div>
        <button
          onClick={() => setOnlyDebt(!onlyDebt)}
          className={`min-h-[42px] rounded-xl px-4 text-xs font-bold transition ${
            onlyDebt
              ? "bg-[#E65C1C] text-white"
              : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          }`}
        >
          {onlyDebt ? "Menampilkan: Ada Kasbon" : "Filter: Punya Kasbon"}
        </button>
      </div>

      {/* Customer Cards */}
      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-36 animate-pulse rounded-2xl bg-slate-200/70" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((c) => (
            <button
              key={c.id}
              onClick={() => openDetail(c.id)}
              className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-2xs transition hover:border-[#14532D] hover:shadow-md"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-base font-bold text-slate-900">{c.name}</h3>
                  {(c.overdue_count ?? 0) > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E65C1C]/15 px-2 py-0.5 text-[10px] font-bold text-[#E65C1C]">
                      <AlertCircle className="h-3 w-3" /> Jatuh Tempo
                    </span>
                  )}
                </div>
                <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                  <Phone className="h-3.5 w-3.5 text-slate-400" /> {c.phone}
                </p>
                {c.address && (
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="truncate">{c.address}</span>
                  </p>
                )}
              </div>

              <div className="mt-4 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">Total Kasbon</span>
                  <span
                    className={`font-mono-num text-sm font-extrabold ${
                      c.total_debt > 0 ? "text-[#E65C1C]" : "text-emerald-700"
                    }`}
                  >
                    {c.total_debt > 0 ? formatRp(c.total_debt) : "Lunas"}
                  </span>
                </div>
                {c.nearest_due_date && c.total_debt > 0 && (
                  <p className="mt-1 text-[11px] text-slate-400">
                    Jatuh tempo terdekat: {formatDateShort(c.nearest_due_date)}
                  </p>
                )}
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Detail & Pay Debt Modal */}
      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="text-lg font-extrabold text-[#0D3B1E]">{detail.customer.name}</h3>
                <p className="text-xs text-slate-500">
                  {detail.customer.phone} · {detail.customer.address || "Alamat belum diisi"}
                </p>
              </div>
              <button
                onClick={() => setDetail(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {waKwitansiUrl && (
                <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 sm:flex-row sm:items-center">
                  <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                    Pembayaran kasbon berhasil dicatat!
                  </div>
                  <a
                    href={waKwitansiUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl bg-[#14532D] px-4 py-2 text-xs font-bold text-white hover:bg-[#0D3B1E]"
                  >
                    <MessageCircle className="h-4 w-4" />
                    Kirim Kwitansi ke WA
                  </a>
                </div>
              )}

              {/* Pay Debt Form */}
              {detail.customer.total_debt > 0 && (
                <form
                  onSubmit={handlePayDebt}
                  className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <span className="flex items-center gap-2 text-sm font-bold text-slate-800">
                      <Wallet className="h-4 w-4 text-[#14532D]" /> Catat Pembayaran Kasbon
                    </span>
                    <span className="font-mono-num text-sm font-extrabold text-[#E65C1C]">
                      Sisa: {formatRp(detail.customer.total_debt)}
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                        Nominal Bayar (Rp)
                      </label>
                      <input
                        type="number"
                        required
                        min="1"
                        max={detail.customer.total_debt}
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        placeholder="Nominal bayar"
                        className="font-mono-num min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold outline-none focus:border-[#14532D]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                        Metode Bayar
                      </label>
                      <select
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold outline-none focus:border-[#14532D]"
                      >
                        <option value="tunai">Tunai</option>
                        <option value="transfer">Transfer Bank</option>
                        <option value="qris">QRIS</option>
                      </select>
                    </div>
                    <div className="flex items-end">
                      <button
                        type="submit"
                        disabled={paying}
                        className="min-h-[42px] w-full rounded-xl bg-[#14532D] px-4 text-sm font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-60"
                      >
                        {paying ? "Menyimpan..." : "Simpan Bayar"}
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={payNotes}
                    onChange={(e) => setPayNotes(e.target.value)}
                    placeholder="Catatan pembayaran (misal: cicilan panen cabai)..."
                    className="mt-2.5 h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs outline-none focus:border-[#14532D]"
                  />
                </form>
              )}

              {/* Kasbon Transactions */}
              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                  Riwayat Transaksi Pelanggan
                </h4>
                <div className="space-y-2">
                  {detail.transactions.length === 0 ? (
                    <p className="text-xs text-slate-400">Belum ada transaksi.</p>
                  ) : (
                    detail.transactions.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between rounded-xl border border-slate-200/80 px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <span className="font-mono-num font-bold text-slate-800">{t.invoice_no}</span>
                          <span className="ml-2 text-slate-400">{formatDateTimeWib(t.created_at)}</span>
                          {t.due_date && t.status === "kasbon" && (
                            <span className="block text-[11px] text-[#E65C1C]">
                              Jatuh tempo: {formatDateShort(t.due_date)}
                            </span>
                          )}
                        </div>
                        <div className="text-right">
                          <span className="font-mono-num block font-bold text-slate-900">
                            {formatRp(t.total)}
                          </span>
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              t.status === "lunas"
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-amber-50 text-[#E65C1C]"
                            }`}
                          >
                            {t.status === "lunas"
                              ? "LUNAS"
                              : `Sisa ${formatRp(t.remaining_debt)}`}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Payment History */}
              {detail.payments.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                    Riwayat Cicilan / Pelunasan
                  </h4>
                  <div className="space-y-1.5">
                    {detail.payments.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-slate-800">{p.notes}</span>
                          <span className="block text-[11px] text-slate-400">
                            {formatDateTimeWib(p.created_at)} · {p.user_name} ({p.payment_method.toUpperCase()})
                          </span>
                        </div>
                        <span className="font-mono-num font-bold text-emerald-700">
                          +{formatRp(p.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add Customer Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleAddCustomer}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0D3B1E]">Tambah Petani Langganan</h3>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Nama Lengkap Petani *"
                className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-[#14532D]"
              />
              <input
                required
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="Nomor WhatsApp (cth: 0813xxxx) *"
                className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-[#14532D]"
              />
              <input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Alamat / Blok Lahan"
                className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-[#14532D]"
              />
              {user.role === "owner" && user.mode === "normal" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    Limit Kasbon (Rp, 0 = tanpa batas)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={form.credit_limit}
                    onChange={(e) => setForm({ ...form, credit_limit: e.target.value })}
                    className="font-mono-num min-h-[42px] w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-[#14532D]"
                  />
                </div>
              )}
              <input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Catatan (komoditas, kebiasaan bayar, dll)"
                className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-[#14532D]"
              />
            </div>
            <button
              type="submit"
              className="mt-4 min-h-[44px] w-full rounded-xl bg-[#14532D] text-sm font-bold text-white hover:bg-[#0D3B1E]"
            >
              Simpan Data Petani
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
