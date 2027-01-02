import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  History,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import {
  ApiError,
  apiFetch,
  formatDateShort,
  formatRp,
  getJakartaDateKey,
} from "../lib/api";
import type { Expense, User } from "../types";

const CATEGORIES = ["Operasional", "Transport", "Lain-lain"] as const;

interface ExpenseInput {
  title: string;
  category: string;
  amount: number;
  notes: string;
  receipt_url: string | null;
}

function onlyDigits(value: string): string {
  return value.replace(/\D/g, "");
}

function formatDigits(value: string): string {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function expenseDate(ex: Expense): string {
  return ex.expense_date || (ex.created_at ? ex.created_at.slice(0, 10) : "");
}

function isTodayExpense(ex: Expense): boolean {
  return expenseDate(ex) === getJakartaDateKey();
}

function isSystemExpense(ex: Expense): boolean {
  return ex.purchase_id != null || ex.payroll_id != null;
}

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    const code = (err.data as { code?: string } | undefined)?.code;
    if (code === "EXPENSE_LOCKED") {
      return "Pengeluaran sudah terkunci karena bukan hari WIB ini. Perubahan hanya dapat dilakukan owner melalui Koreksi.";
    }
    if (code === "EXPENSE_SYSTEM") {
      return "Pengeluaran sistem (ongkir pembelian atau gaji) tidak dapat diubah melalui catatan manual.";
    }
    if (code === "EXPENSE_CATEGORY_FORBIDDEN") {
      return "Kategori tersebut bukan pengeluaran manual. Pembelian stok dan gaji/upah dicatat melalui alur masing-masing.";
    }
    if (code === "INVALID_REASON") {
      return "Alasan koreksi wajib diisi (3–500 karakter).";
    }
    return err.message || "Gagal memproses pengeluaran.";
  }
  return err instanceof Error ? err.message : "Terjadi kesalahan. Silakan coba lagi.";
}

function sourceMeta(ex: Expense): { label: string; className: string } {
  if (ex.purchase_id != null) {
    return { label: "Ongkir pembelian", className: "bg-sky-50 text-sky-700" };
  }
  if (ex.payroll_id != null) {
    return { label: "Gaji/payroll", className: "bg-violet-50 text-violet-700" };
  }
  return { label: "Manual", className: "bg-emerald-50 text-emerald-700" };
}

const STATUS_META: Record<string, { label: string; className: string }> = {
  active: { label: "Active", className: "bg-emerald-50 text-emerald-700" },
  corrected: { label: "Corrected", className: "bg-amber-50 text-amber-800" },
  deleted: { label: "Deleted", className: "bg-red-50 text-red-700" },
};

// ---------------- Modal shell ----------------

function ModalShell({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 backdrop-blur-xs sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-h-[90vh] sm:rounded-2xl"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-[#0D3B1E]">{title}</h2>
            {subtitle && <p className="mt-1 text-xs leading-relaxed text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">{children}</div>
      </section>
    </div>
  );
}

// ---------------- Field bersama ----------------

interface FieldState {
  title: string;
  category: string;
  amountDigits: string;
  notes: string;
  receipt: string;
}

function useExpenseFields(initial?: Expense): FieldState & {
  setTitle: (v: string) => void;
  setCategory: (v: string) => void;
  setAmountDigits: (v: string) => void;
  setNotes: (v: string) => void;
  setReceipt: (v: string) => void;
} {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [category, setCategory] = useState<string>(initial?.category && CATEGORIES.includes(initial.category as (typeof CATEGORIES)[number]) ? initial.category : "Operasional");
  const [amountDigits, setAmountDigits] = useState(initial ? String(Math.round(initial.amount)) : "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [receipt, setReceipt] = useState(initial?.receipt_url ?? "");
  return { title, category, amountDigits, notes, receipt, setTitle, setCategory, setAmountDigits, setNotes, setReceipt };
}

function ExpenseFields({ f, idPrefix }: { f: ReturnType<typeof useExpenseFields>; idPrefix: string }) {
  const amountDisplay = formatDigits(f.amountDigits);
  return (
    <div className="space-y-3.5">
      <div>
        <label htmlFor={`${idPrefix}-title`} className="mb-1 block text-xs font-bold text-slate-600">
          Nama pengeluaran <span className="text-red-500">*</span>
        </label>
        <input
          id={`${idPrefix}-title`}
          value={f.title}
          onChange={(e) => f.setTitle(e.target.value)}
          maxLength={160}
          placeholder="cth: Plastik repack, Bensin, Listrik"
          className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-[#14532D] focus:ring-2 focus:ring-[#14532D]/15"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${idPrefix}-category`} className="mb-1 block text-xs font-bold text-slate-600">
            Kategori
          </label>
          <select
            id={`${idPrefix}-category`}
            value={f.category}
            onChange={(e) => f.setCategory(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#14532D]"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${idPrefix}-amount`} className="mb-1 block text-xs font-bold text-slate-600">
            Nominal (Rp) <span className="text-red-500">*</span>
          </label>
          <input
            id={`${idPrefix}-amount`}
            inputMode="numeric"
            value={amountDisplay}
            onChange={(e) => f.setAmountDigits(onlyDigits(e.target.value))}
            placeholder="0"
            className="font-mono-num min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm font-bold outline-none focus:border-[#14532D] focus:ring-2 focus:ring-[#14532D]/15"
          />
        </div>
      </div>
      <div>
        <label htmlFor={`${idPrefix}-notes`} className="mb-1 block text-xs font-bold text-slate-600">
          Catatan (opsional)
        </label>
        <textarea
          id={`${idPrefix}-notes`}
          value={f.notes}
          onChange={(e) => f.setNotes(e.target.value)}
          rows={2}
          maxLength={1000}
          placeholder="Detail tambahan..."
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#14532D]"
        />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-receipt`} className="mb-1 block text-xs font-bold text-slate-600">
          Tautan bukti/nota (opsional)
        </label>
        <input
          id={`${idPrefix}-receipt`}
          type="url"
          inputMode="url"
          value={f.receipt}
          onChange={(e) => f.setReceipt(e.target.value)}
          placeholder="https://..."
          className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-xs outline-none focus:border-[#14532D]"
        />
        <p className="mt-1 text-[10px] text-slate-400">Upload foto nota belum tersedia; tempel tautan http/https bila ada.</p>
      </div>
    </div>
  );
}

function validateFields(f: FieldState): ExpenseInput | { error: string } {
  const title = f.title.trim();
  if (title.length < 1) return { error: "Nama pengeluaran wajib diisi." };
  const amount = Number(f.amountDigits);
  if (!Number.isInteger(amount) || amount <= 0) return { error: "Nominal harus bilangan bulat lebih dari 0." };
  const receipt = f.receipt.trim();
  if (receipt && !/^https?:\/\/[^\s]+$/i.test(receipt)) {
    return { error: "Tautan bukti harus berupa URL http/https yang valid." };
  }
  return {
    title,
    category: f.category,
    amount,
    notes: f.notes.trim(),
    receipt_url: receipt || null,
  };
}

// ---------------- Form tambah ----------------

function CreateExpenseCard({ onCreated }: { onCreated: () => Promise<void> | void }) {
  const f = useExpenseFields();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const values = validateFields(f);
    if ("error" in values) {
      setError(values.error);
      return;
    }
    setSaving(true);
    try {
      await apiFetch("/api/expenses", { method: "POST", body: JSON.stringify(values) });
      f.setTitle("");
      f.setAmountDigits("");
      f.setNotes("");
      f.setReceipt("");
      f.setCategory("Operasional");
      await onCreated();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800">
        <Wallet className="h-4 w-4 text-[#14532D]" /> Catat Pengeluaran Baru
      </h2>
      <ExpenseFields f={f} idPrefix="create-expense" />
      {error && (
        <p role="alert" className="mt-3 flex items-start gap-1.5 rounded-lg bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
      <button
        type="submit"
        disabled={saving}
        className="mt-4 flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#14532D] px-5 text-xs font-bold text-white transition hover:bg-[#0D3B1E] disabled:opacity-60 sm:w-auto"
      >
        {saving ? "Menyimpan..." : (<><Plus className="h-4 w-4" /> Simpan Pengeluaran</>)}
      </button>
    </form>
  );
}

// ---------------- Modal edit ----------------

function EditExpenseModal({ expense, onClose, onSaved }: { expense: Expense; onClose: () => void; onSaved: () => Promise<void> | void }) {
  const f = useExpenseFields(expense);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const values = validateFields(f);
    if ("error" in values) {
      setError(values.error);
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/expenses/${expense.id}`, { method: "PUT", body: JSON.stringify(values) });
      await onSaved();
      onClose();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title="Edit Pengeluaran" subtitle={`${formatDateShort(expenseDate(expense))} · ${expense.title}`} onClose={onClose}>
      <form onSubmit={submit}>
        <ExpenseFields f={f} idPrefix="edit-expense" />
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700">{error}</p>}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
          <button type="submit" disabled={saving} className="min-h-[42px] rounded-xl bg-[#14532D] px-5 text-xs font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-60">
            {saving ? "Menyimpan..." : "Simpan Perubahan"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

// ---------------- Modal hapus ----------------

function DeleteExpenseModal({ expense, onClose, onDeleted }: { expense: Expense; onClose: () => void; onDeleted: () => Promise<void> | void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/expenses/${expense.id}`, {
        method: "DELETE",
        body: JSON.stringify({ reason: reason.trim() || undefined }),
      });
      await onDeleted();
      onClose();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalShell title="Hapus Pengeluaran" subtitle={expense.title} onClose={onClose}>
      <p className="text-xs leading-relaxed text-slate-600">
        Tindakan ini menghapus catatan <strong>{formatRp(expense.amount)}</strong> secara lunak (soft delete). Catatan tetap tersimpan di riwayat audit.
      </p>
      <label htmlFor="delete-reason" className="mb-1 mt-4 block text-xs font-bold text-slate-600">
        Alasan hapus (opsional)
      </label>
      <textarea
        id="delete-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={2}
        maxLength={500}
        placeholder="cth: Salah input nominal"
        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#14532D]"
      />
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700">{error}</p>}
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
        <button type="button" onClick={confirm} disabled={busy} className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-red-600 px-5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-60">
          <Trash2 className="h-4 w-4" /> {busy ? "Menghapus..." : "Hapus"}
        </button>
      </div>
    </ModalShell>
  );
}

// ---------------- Modal koreksi owner ----------------

function CorrectExpenseModal({ expense, onClose, onSaved }: { expense: Expense; onClose: () => void; onSaved: () => Promise<void> | void }) {
  const f = useExpenseFields(expense);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (reason.trim().length < 3 || reason.trim().length > 500) {
      setError("Alasan koreksi wajib diisi (3–500 karakter).");
      return;
    }
    const values = validateFields(f);
    if ("error" in values) {
      setError(values.error);
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/expenses/${expense.id}/correct`, {
        method: "POST",
        body: JSON.stringify({ ...values, reason: reason.trim() }),
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell
      title="Koreksi Pengeluaran"
      subtitle={`${formatDateShort(expenseDate(expense))} · catatan lama tidak dihapus; baris pengganti dibuat.`}
      onClose={onClose}
    >
      <form onSubmit={submit}>
        <div className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-[11px] font-semibold leading-relaxed text-amber-900">
          Nilai lama: {expense.title} · {expense.category} · {formatRp(expense.amount)}
          {expense.notes ? ` · ${expense.notes}` : ""}
        </div>
        <ExpenseFields f={f} idPrefix="correct-expense" />
        <div className="mt-4">
          <label htmlFor="correct-reason" className="mb-1 block text-xs font-bold text-slate-600">
            Alasan koreksi <span className="text-red-500">*</span>
          </label>
          <textarea
            id="correct-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="Wajib diisi owner, 3–500 karakter"
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#14532D]"
          />
        </div>
        {error && <p role="alert" className="mt-3 flex items-start gap-1.5 rounded-lg bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{error}</p>}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50">Batal</button>
          <button type="submit" disabled={saving} className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#B45309] px-5 text-xs font-bold text-white hover:bg-[#92400E] disabled:opacity-60">
            <ShieldCheck className="h-4 w-4" /> {saving ? "Memproses..." : "Simpan Koreksi"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

// ---------------- Kartu baris ----------------

function ExpenseCard({
  ex,
  ownerNormal,
  onEdit,
  onDelete,
  onCorrect,
}: {
  ex: Expense;
  ownerNormal: boolean;
  onEdit: (ex: Expense) => void;
  onDelete: (ex: Expense) => void;
  onCorrect: (ex: Expense) => void;
}) {
  const system = isSystemExpense(ex);
  const status = ex.status ?? "active";
  const active = status === "active";
  const today = isTodayExpense(ex);
  const locked = active && !today && !system;
  const source = sourceMeta(ex);
  const statusMeta = STATUS_META[status];
  const muted = !active;

  return (
    <article className={`rounded-2xl border bg-white px-4 py-3.5 shadow-2xs transition ${muted ? "border-slate-200/70 opacity-75" : "border-slate-200/80"}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className={`text-sm font-bold ${muted ? "text-slate-500 line-through" : "text-slate-900"}`}>{ex.title}</h3>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{ex.category}</span>
            {ownerNormal && <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${source.className}`}>{source.label}</span>}
            {ownerNormal && status !== "active" && (
              <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${statusMeta.className}`}>{statusMeta.label}</span>
            )}
            {ex.replaces_id != null && (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#14532D]/10 px-2 py-0.5 text-[10px] font-bold text-[#14532D]">
                <CheckCircle2 className="h-3 w-3" /> Hasil koreksi{ownerNormal ? ` #${ex.replaces_id}` : ""}
              </span>
            )}
            {locked && (
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">
                <Lock className="h-3 w-3" /> Terkunci
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
            {formatDateShort(expenseDate(ex))}
            {ownerNormal && ex.user_name ? ` · ${ex.user_name}` : ""}
            {ex.notes ? ` · ${ex.notes}` : ""}
          </p>
          {ex.receipt_url && (
            <a
              href={ex.receipt_url}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-sky-700 hover:underline"
            >
              <ExternalLink className="h-3 w-3" /> Lihat bukti/nota
            </a>
          )}
          {ownerNormal && status === "corrected" && ex.correction_reason && (
            <p className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[10px] font-semibold leading-relaxed text-amber-900">
              Alasan koreksi: {ex.correction_reason}
            </p>
          )}
          {ownerNormal && status === "deleted" && ex.delete_reason && (
            <p className="mt-1.5 rounded-lg bg-red-50 px-2.5 py-1.5 text-[10px] font-semibold leading-relaxed text-red-800">
              Alasan hapus: {ex.delete_reason}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3 sm:flex-col sm:items-end">
          <span className={`font-mono-num text-sm font-extrabold ${muted ? "text-slate-400 line-through" : "text-[#E65C1C]"}`}>
            -{formatRp(ex.amount)}
          </span>
          {active && !system && (
            <div className="flex items-center gap-1.5">
              {today && (
                <>
                  <button
                    type="button"
                    onClick={() => onEdit(ex)}
                    aria-label={`Edit ${ex.title}`}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(ex)}
                    aria-label={`Hapus ${ex.title}`}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-200 px-2.5 text-[11px] font-bold text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Hapus
                  </button>
                </>
              )}
              {!today && ownerNormal && (
                <button
                  type="button"
                  onClick={() => onCorrect(ex)}
                  aria-label={`Koreksi ${ex.title}`}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
                >
                  <ShieldCheck className="h-3.5 w-3.5" /> Koreksi
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

// ---------------- Halaman utama ----------------

type ModalState = { type: "edit" | "delete" | "correct"; expense: Expense } | null;

export function ExpensesPage({ user }: { user: User }) {
  const ownerNormal = user.role === "owner" && user.mode === "normal";

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [appliedFrom, setAppliedFrom] = useState("");
  const [appliedTo, setAppliedTo] = useState("");
  const [modal, setModal] = useState<ModalState>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (ownerNormal) {
        if (history) params.set("include_history", "1");
        if (appliedFrom) params.set("date_from", appliedFrom);
        if (appliedTo) params.set("date_to", appliedTo);
      }
      const qs = params.toString();
      const res = await apiFetch<{ expenses: Expense[] }>(`/api/expenses${qs ? `?${qs}` : ""}`);
      setExpenses(res.expenses ?? []);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [ownerNormal, history, appliedFrom, appliedTo]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const activeTotal = expenses.filter((e) => (e.status ?? "active") === "active").reduce((s, e) => s + e.amount, 0);

  function applyFilters() {
    setAppliedFrom(dateFrom);
    setAppliedTo(dateTo);
  }
  function resetFilters() {
    setDateFrom("");
    setDateTo("");
    setAppliedFrom("");
    setAppliedTo("");
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-extrabold text-[#0D3B1E]">
            <Wallet className="h-5 w-5 text-[#14532D]" /> Pengeluaran
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            {ownerNormal
              ? "Catat dan tinjau pengeluaran operasional cabang. Pengeluaran sistem (ongkir pembelian, gaji) hanya dapat dibaca."
              : "Catat pengeluaran operasional cabang. Anda hanya dapat mengubah atau menghapus catatan sendiri pada hari WIB yang sama; catatan lama terkunci."}
          </p>
        </div>
        <div className="shrink-0 rounded-xl border border-slate-200 bg-white px-4 py-2 text-right">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">Total aktif tampil</span>
          <span className="font-mono-num text-sm font-extrabold text-[#E65C1C]">{formatRp(activeTotal)}</span>
        </div>
      </div>

      {ownerNormal && (
        <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs sm:p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="grid flex-1 gap-3 sm:grid-cols-2 lg:max-w-md">
              <div>
                <label htmlFor="exp-date-from" className="mb-1 block text-[11px] font-bold text-slate-600">Dari tanggal</label>
                <input
                  id="exp-date-from"
                  type="date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-200 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="exp-date-to" className="mb-1 block text-[11px] font-bold text-slate-600">Sampai tanggal</label>
                <input
                  id="exp-date-to"
                  type="date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-200 px-3 text-xs"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 text-[11px] font-bold text-slate-700">
                <input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} className="h-4 w-4 accent-[#14532D]" />
                <History className="h-3.5 w-3.5" /> Tampilkan riwayat
              </label>
              <button type="button" onClick={applyFilters} className="min-h-[40px] rounded-xl bg-[#14532D] px-4 text-[11px] font-bold text-white hover:bg-[#0D3B1E]">
                Terapkan
              </button>
              <button type="button" onClick={resetFilters} className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-200 px-3 text-[11px] font-bold text-slate-600 hover:bg-slate-50">
                <RotateCcw className="h-3.5 w-3.5" /> Reset
              </button>
            </div>
          </div>
        </div>
      )}

      <CreateExpenseCard onCreated={load} />

      {notice && (
        <p role="status" className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
          <CheckCircle2 className="h-4 w-4" /> {notice}
        </p>
      )}
      {error && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-1.5 text-xs font-semibold text-red-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </p>
          <button type="button" onClick={() => void load()} className="shrink-0 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-100">
            Muat ulang
          </button>
        </div>
      )}

      <div className="space-y-2.5">
        {loading ? (
          <div className="space-y-2.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 animate-pulse rounded-2xl bg-slate-200/70" />
            ))}
          </div>
        ) : expenses.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 px-4 py-12 text-center">
            <Wallet className="mx-auto mb-2 h-8 w-8 text-slate-300" />
            <p className="text-xs font-semibold text-slate-500">Belum ada pengeluaran pada tampilan ini.</p>
            <p className="mt-1 text-[11px] text-slate-400">Catat pengeluaran baru melalui formulir di atas.</p>
          </div>
        ) : (
          expenses.map((ex) => (
            <ExpenseCard
              key={ex.id}
              ex={ex}
              ownerNormal={ownerNormal}
              onEdit={(e) => setModal({ type: "edit", expense: e })}
              onDelete={(e) => setModal({ type: "delete", expense: e })}
              onCorrect={(e) => setModal({ type: "correct", expense: e })}
            />
          ))
        )}
      </div>

      {modal?.type === "edit" && (
        <EditExpenseModal expense={modal.expense} onClose={() => setModal(null)} onSaved={load} />
      )}
      {modal?.type === "delete" && (
        <DeleteExpenseModal expense={modal.expense} onClose={() => setModal(null)} onDeleted={load} />
      )}
      {modal?.type === "correct" && (
        <CorrectExpenseModal expense={modal.expense} onClose={() => setModal(null)} onSaved={load} />
      )}
    </div>
  );
}
