import { useEffect, useState } from "react";
import { Plus, Trash2, Wallet } from "lucide-react";
import { apiFetch, formatDateTimeWib, formatRp } from "../lib/api";
import type { Expense } from "../types";

export function ExpensesPage() {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Perlengkapan Kios");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch<{ expenses: Expense[] }>("/api/expenses");
      setExpenses(res.expenses);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch("/api/expenses", {
        method: "POST",
        body: JSON.stringify({
          title,
          category,
          amount: Number(amount),
          notes,
        }),
      });
      setTitle("");
      setAmount("");
      setNotes("");
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal menyimpan pengeluaran.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: number) {
    if (!confirm("Hapus catatan pengeluaran ini?")) return;
    await apiFetch(`/api/expenses/${id}`, { method: "DELETE" });
    await load();
  }

  const totalExpense = expenses.reduce((s, e) => s + e.amount, 0);

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-[#0D3B1E]">Pengeluaran Operasional Kios</h1>
          <p className="text-xs text-slate-500">
            Catat biaya plastik repack, bensin/ongkir, listrik, dan kebutuhan kios lainnya
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-right">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Total Tercatat
          </span>
          <span className="font-mono-num text-sm font-extrabold text-[#E65C1C]">
            {formatRp(totalExpense)}
          </span>
        </div>
      </div>

      {/* Add Form */}
      <form
        onSubmit={handleAdd}
        className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5"
      >
        <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800">
          <Wallet className="h-4 w-4 text-[#14532D]" /> Catat Pengeluaran Baru
        </h2>
        <div className="grid gap-3 sm:grid-cols-4">
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Nama pengeluaran (cth: Plastik Repack)"
            className="min-h-[42px] rounded-xl border border-slate-200 px-3 text-sm sm:col-span-2"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-200 px-3 text-sm"
          >
            <option>Perlengkapan Kios</option>
            <option>Transportasi</option>
            <option>Listrik & Air</option>
            <option>Gaji / Upah</option>
            <option>Lainnya</option>
          </select>
          <input
            required
            type="number"
            min="1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Nominal (Rp)"
            className="font-mono-num min-h-[42px] rounded-xl border border-slate-200 px-3 text-sm font-bold"
          />
        </div>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row">
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Catatan tambahan (opsional)..."
            className="min-h-[40px] flex-1 rounded-xl border border-slate-200 px-3 text-xs"
          />
          <button
            type="submit"
            disabled={saving}
            className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#14532D] px-5 text-xs font-bold text-white hover:bg-[#0D3B1E]"
          >
            <Plus className="h-4 w-4" /> Simpan Biaya
          </button>
        </div>
      </form>

      {/* List */}
      <div className="space-y-2.5">
        {loading ? (
          <div className="h-32 animate-pulse rounded-2xl bg-slate-200/70" />
        ) : expenses.length === 0 ? (
          <p className="text-center text-xs text-slate-400">Belum ada pengeluaran tercatat.</p>
        ) : (
          expenses.map((ex) => (
            <div
              key={ex.id}
              className="flex items-center justify-between rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-2xs"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">{ex.title}</span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                    {ex.category}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {formatDateTimeWib(ex.created_at)} · {ex.user_name}
                  {ex.notes ? ` · ${ex.notes}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono-num text-sm font-extrabold text-[#E65C1C]">
                  -{formatRp(ex.amount)}
                </span>
                <button
                  onClick={() => handleDelete(ex.id)}
                  className="rounded-lg p-1.5 text-slate-300 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
