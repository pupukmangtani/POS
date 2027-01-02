import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  RefreshCw,
  X,
  XCircle,
} from "lucide-react";
import { ApiError, apiFetch, formatDateTimeWib } from "../lib/api";
import type {
  ApprovalRequest,
  ApprovalRequestType,
  ApprovalStatus,
  Branch,
  User,
} from "../types";
import { APPROVAL_TYPE_LABEL, parseApprovalPayload } from "../lib/approvalCatalog";
import {
  GeneralForm,
  NewCategoryForm,
  NewProductForm,
  PriceChangeForm,
} from "../components/approvals/ApprovalForms";
import { ApprovalDetails } from "../components/approvals/ApprovalDetails";

interface ApprovalsPageProps {
  user: User;
  branches: Branch[];
  activeBranchId: number;
  onChanged?: () => void;
}

type CreateTab = "price_change" | "new_product" | "new_category" | "general";
type FilterStatus = "all" | ApprovalStatus;
type FilterType = "all" | ApprovalRequestType;

const STATUS_META: Record<ApprovalStatus, { label: string; className: string }> = {
  pending: { label: "Menunggu", className: "bg-amber-100 text-amber-800 border-amber-200" },
  approved: { label: "Disetujui", className: "bg-emerald-100 text-emerald-800 border-emerald-200" },
  rejected: { label: "Ditolak", className: "bg-red-100 text-red-700 border-red-200" },
  cancelled: { label: "Dibatalkan", className: "bg-slate-200 text-slate-700 border-slate-300" },
};

const CREATE_TABS: Array<{ id: CreateTab; label: string }> = [
  { id: "price_change", label: "Ubah Harga" },
  { id: "new_product", label: "Produk Baru" },
  { id: "new_category", label: "Kategori Baru" },
  { id: "general", label: "Umum" },
];

const TYPE_FILTERS: Array<{ id: FilterType; label: string }> = [
  { id: "all", label: "Semua Jenis" },
  { id: "price_change", label: "Ubah Harga" },
  { id: "new_product", label: "Produk Baru" },
  { id: "new_category", label: "Kategori Baru" },
  { id: "general", label: "Umum" },
];

function approvalEffectSummary(item: ApprovalRequest): string {
  const p = parseApprovalPayload(item.payload_json);
  if (item.request_type === "price_change") {
    const n = Array.isArray(p.items) ? p.items.length : 0;
    return `${n} unit harga akan diperbarui global untuk seluruh cabang setelah disetujui.`;
  }
  if (item.request_type === "new_category") {
    return `Kategori "${String(p.name ?? "")}" akan dibuat dan tersedia untuk semua cabang.`;
  }
  if (item.request_type === "new_product") {
    return `Produk "${String(p.name ?? "")}" (${String(p.sku ?? "")}) akan dibuat dengan stok & HPP 0 di seluruh cabang, tanpa stok masuk.`;
  }
  return "Keputusan ini hanya mengubah status pengajuan.";
}

export function ApprovalsPage({ user, branches, activeBranchId, onChanged }: ApprovalsPageProps) {
  const ownerNormal = user.role === "owner" && user.mode === "normal";
  const cashierLike = user.role === "kasir" || user.mode === "substitute";

  const sessionBranch = branches.find((b) => b.id === user.branch_id);
  const centralKnown = !!sessionBranch && typeof sessionBranch.is_primary === "number";
  const isCentralBranch = sessionBranch?.is_primary === 1;

  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [statusFilter, setStatusFilter] = useState<FilterStatus>("all");
  const [typeFilter, setTypeFilter] = useState<FilterType>("all");
  const [createTab, setCreateTab] = useState<CreateTab>("price_change");
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [decidingItem, setDecidingItem] = useState<{ item: ApprovalRequest; decision: "approved" | "rejected" } | null>(null);
  const [decisionReason, setDecisionReason] = useState("");
  const [decisionError, setDecisionError] = useState("");
  const [deciding, setDeciding] = useState(false);

  const showToast = useCallback((kind: "ok" | "err", text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 3800);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (typeFilter !== "all") params.set("request_type", typeFilter);
      const res = await apiFetch<{ approvals: ApprovalRequest[] }>(`/api/approvals?${params.toString()}`);
      setApprovals(res.approvals ?? []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Gagal memuat pengajuan.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, typeFilter]);

  useEffect(() => {
    void load();
  }, [load, activeBranchId]);

  async function refreshAfterChange() {
    await load();
    onChanged?.();
  }

  async function handleCancel(item: ApprovalRequest) {
    if (!window.confirm(`Batalkan pengajuan "${item.title}"?`)) return;
    try {
      await apiFetch(`/api/approvals/${item.id}/cancel`, { method: "POST" });
      showToast("ok", "Pengajuan dibatalkan.");
      await refreshAfterChange();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Gagal membatalkan.");
    }
  }

  async function handleConfirmDecision() {
    if (!decidingItem) return;
    const { item, decision } = decidingItem;
    const reason = decisionReason.trim();
    if (decision === "rejected" && reason.length < 3) {
      setDecisionError("Alasan penolakan wajib diisi minimal 3 karakter.");
      return;
    }
    setDeciding(true);
    setDecisionError("");
    try {
      await apiFetch(`/api/approvals/${item.id}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision, reason: reason || undefined }),
      });
      setDecidingItem(null);
      setDecisionReason("");
      showToast("ok", decision === "approved" ? "Pengajuan disetujui dan diterapkan." : "Pengajuan ditolak.");
      await refreshAfterChange();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : err instanceof Error ? err.message : "Keputusan gagal diproses.";
      // Konflik 409: pengajuan tetap pending; muat ulang agar diff/status segar.
      setDecisionError(message);
      showToast("err", message);
      await load();
    } finally {
      setDeciding(false);
    }
  }

  const visibleHint = useMemo(
    () => (cashierLike ? "Daftar ini hanya menampilkan pengajuan milik Anda." : "Semua pengajuan kasir dan owner pengganti."),
    [cashierLike]
  );

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      {/* Header */}
      <div>
        <h1 className="flex items-center gap-2 text-xl font-extrabold text-[#0D3B1E]">
          <ClipboardCheck className="h-5 w-5 text-[#14532D]" />
          {ownerNormal ? "Review Approval Katalog" : "Pengajuan Saya"}
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          {ownerNormal
            ? "Tinjau usulan harga, produk, dan kategori. Perubahan katalog berlaku global setelah disetujui."
            : "Ajukan perubahan harga (khusus cabang pusat), produk baru, kategori baru, atau pengajuan umum."}
        </p>
      </div>

      {toast && (
        <p
          role="status"
          className={`flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold ${
            toast.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"
          }`}
        >
          {toast.kind === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          {toast.text}
        </p>
      )}

      {/* Form chooser — hanya untuk kasir / owner pengganti */}
      {cashierLike && (
        <div className="space-y-3">
          <div role="tablist" aria-label="Jenis pengajuan" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {CREATE_TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={createTab === t.id}
                type="button"
                onClick={() => setCreateTab(t.id)}
                className={`min-h-[42px] rounded-xl px-3 text-xs font-extrabold transition ${
                  createTab === t.id
                    ? "bg-[#14532D] text-white shadow-xs"
                    : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {createTab === "price_change" && (
            <PriceChangeForm onSubmitted={refreshAfterChange} centralKnown={centralKnown} isCentral={isCentralBranch} />
          )}
          {createTab === "new_product" && <NewProductForm onSubmitted={refreshAfterChange} />}
          {createTab === "new_category" && <NewCategoryForm onSubmitted={refreshAfterChange} />}
          {createTab === "general" && <GeneralForm onSubmitted={refreshAfterChange} />}
        </div>
      )}

      {/* Filter + daftar */}
      <section className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] font-semibold text-slate-400">{visibleHint}</p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as FilterStatus)}
              className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-700"
            >
              <option value="all">Semua Status</option>
              <option value="pending">Menunggu</option>
              <option value="approved">Disetujui</option>
              <option value="rejected">Ditolak</option>
              <option value="cancelled">Dibatalkan</option>
            </select>
            <select
              aria-label="Filter jenis"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as FilterType)}
              className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-700"
            >
              {TYPE_FILTERS.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void load()}
              aria-label="Muat ulang"
              className="grid h-[38px] w-[38px] place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {loadError && (
          <div className="flex flex-col gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-start gap-1.5 text-xs font-semibold text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {loadError}
            </p>
            <button type="button" onClick={() => void load()} className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-[11px] font-bold text-red-700 ring-1 ring-red-200">
              Coba lagi
            </button>
          </div>
        )}

        {loading ? (
          <div className="space-y-2.5">
            {[0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-200/70" />)}
          </div>
        ) : approvals.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 px-4 py-12 text-center">
            <ClipboardCheck className="mx-auto mb-2 h-8 w-8 text-slate-300" />
            <p className="text-xs font-semibold text-slate-500">Belum ada pengajuan pada filter ini.</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {approvals.map((item) => {
              const statusMeta = STATUS_META[item.status] ?? STATUS_META.pending;
              const canDecide = ownerNormal && item.status === "pending";
              const canCancel = cashierLike && item.status === "pending" && item.requested_by === user.id;
              return (
                <article key={item.id} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusMeta.className}`}>
                          {item.status === "pending" && <Clock className="mr-1 h-3 w-3" />}
                          {item.status === "approved" && <CheckCircle2 className="mr-1 h-3 w-3" />}
                          {item.status === "rejected" && <XCircle className="mr-1 h-3 w-3" />}
                          {statusMeta.label}
                        </span>
                        <span className="rounded-full bg-[#14532D]/10 px-2 py-0.5 text-[10px] font-bold text-[#14532D]">
                          {APPROVAL_TYPE_LABEL[item.request_type] ?? item.request_type}
                        </span>
                        {item.branch_name && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{item.branch_name}</span>
                        )}
                        <span className="font-mono-num text-[10px] text-slate-400">#{item.id}</span>
                      </div>

                      <h3 className="text-sm font-extrabold text-slate-900">{item.title}</h3>
                      {item.summary && <p className="text-xs leading-relaxed text-slate-600">{item.summary}</p>}

                      <ApprovalDetails payloadJson={item.payload_json} requestType={item.request_type} />

                      <p className="pt-1 text-[11px] text-slate-500">
                        Pengaju: <strong className="text-slate-700">{item.requested_by_name}</strong>
                        {ownerNormal ? ` (${item.requested_by_username})` : ""} · {formatDateTimeWib(item.created_at)}
                      </p>
                      {item.decided_at && item.status !== "cancelled" && (
                        <p className="text-[11px] text-slate-500">
                          Diputuskan oleh <strong className="text-slate-700">{item.decided_by_name || "-"}</strong> · {formatDateTimeWib(item.decided_at)}
                          {item.decision_reason ? ` · Alasan: ${item.decision_reason}` : ""}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {canDecide && (
                        <>
                          <button
                            type="button"
                            onClick={() => { setDecidingItem({ item, decision: "approved" }); setDecisionReason(""); setDecisionError(""); }}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-[#14532D] px-3 text-xs font-bold text-white hover:bg-[#0D3B1E]"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                          </button>
                          <button
                            type="button"
                            onClick={() => { setDecidingItem({ item, decision: "rejected" }); setDecisionReason(""); setDecisionError(""); }}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-bold text-red-700 hover:bg-red-100"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Tolak
                          </button>
                        </>
                      )}
                      {canCancel && (
                        <button
                          type="button"
                          onClick={() => void handleCancel(item)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50"
                        >
                          Batalkan
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Modal keputusan */}
      {decidingItem && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-xs sm:items-center sm:p-4"
          onMouseDown={(e) => { if (e.target === e.currentTarget && !deciding) setDecidingItem(null); }}
        >
          <div role="dialog" aria-modal="true" aria-label={decidingItem.decision === "approved" ? "Setujui pengajuan" : "Tolak pengajuan"}
            className="flex max-h-[94dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
            <header className="flex items-start justify-between gap-2 border-b border-slate-100 px-5 py-4">
              <div className="min-w-0">
                <h2 className="text-sm font-extrabold text-[#0D3B1E]">
                  {decidingItem.decision === "approved" ? "Setujui Pengajuan" : "Tolak Pengajuan"}
                </h2>
                <p className="mt-0.5 truncate text-xs text-slate-500">{decidingItem.item.title}</p>
              </div>
              <button type="button" disabled={deciding} onClick={() => setDecidingItem(null)} aria-label="Tutup dialog"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {decidingItem.decision === "approved" && (
                <div className="rounded-xl bg-[#14532D]/5 px-3 py-2.5 text-[11px] font-semibold leading-relaxed text-[#14532D]">
                  {approvalEffectSummary(decidingItem.item)}
                </div>
              )}
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                {decidingItem.decision === "rejected" ? "Alasan Penolakan (wajib, minimal 3 karakter)" : "Catatan (opsional)"}
                <textarea
                  rows={3}
                  maxLength={500}
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  placeholder={decidingItem.decision === "rejected" ? "Tuliskan alasan penolakan..." : "Catatan tambahan..."}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-[#14532D]"
                />
              </label>
              {decisionError && (
                <p role="alert" className="flex items-start gap-1.5 rounded-xl bg-red-50 px-3 py-2 text-[11px] font-semibold leading-relaxed text-red-700">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {decisionError}
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-4">
              <button type="button" disabled={deciding} onClick={() => setDecidingItem(null)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50">
                Batal
              </button>
              <button type="button" disabled={deciding} onClick={() => void handleConfirmDecision()}
                className={`min-h-[40px] rounded-xl px-5 text-xs font-bold text-white disabled:opacity-60 ${
                  decidingItem.decision === "approved" ? "bg-[#14532D] hover:bg-[#0D3B1E]" : "bg-red-600 hover:bg-red-700"
                }`}>
                {deciding ? "Memproses..." : decidingItem.decision === "approved" ? "Ya, Setujui" : "Tolak Pengajuan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
