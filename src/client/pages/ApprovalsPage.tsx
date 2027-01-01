import { useEffect, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Plus,
  RefreshCw,
  X,
  XCircle,
} from "lucide-react";
import { apiFetch, formatDateTimeWib } from "../lib/api";
import type {
  ApprovalRequest,
  ApprovalRequestType,
  ApprovalStatus,
  Branch,
  User,
} from "../types";

interface ApprovalsPageProps {
  user: User;
  branches: Branch[];
  activeBranchId: number;
  onChanged?: () => void;
}

const TYPE_LABELS: Record<ApprovalRequestType, string> = {
  stock_purchase: "Pembelian Stok",
  stock_adjustment: "Penyesuaian Stok",
  price_change: "Perubahan Harga",
  new_product: "Produk Baru",
  new_category: "Kategori Baru",
  general: "Pengajuan Umum",
};

const STATUS_META: Record<
  ApprovalStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "Menunggu",
    className: "bg-amber-100 text-amber-800 border-amber-200",
  },
  approved: {
    label: "Disetujui",
    className: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
  rejected: {
    label: "Ditolak",
    className: "bg-red-100 text-red-700 border-red-200",
  },
  cancelled: {
    label: "Dibatalkan",
    className: "bg-slate-200 text-slate-700 border-slate-300",
  },
};

function parsePayloadPreview(raw: string): Array<[string, string]> {
  try {
    const parsed = JSON.parse(raw || "{}") as Record<string, unknown>;
    return Object.entries(parsed)
      .filter(([, v]) => v !== null && v !== undefined && v !== "")
      .map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v)]);
  } catch {
    return [];
  }
}

export function ApprovalsPage({
  user,
  branches,
  activeBranchId,
  onChanged,
}: ApprovalsPageProps) {
  // Keputusan approval dan kotak approval owner hanya untuk owner normal;
  // owner Mode Pengganti memakai tampilan pengajuan miliknya seperti kasir.
  const isOwner = user.role === "owner" && user.mode === "normal";
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"all" | ApprovalStatus>("all");
  const [typeFilter, setTypeFilter] = useState<"all" | ApprovalRequestType>("all");
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Create form (for kasir / testing)
  const [showCreate, setShowCreate] = useState(false);
  const [reqType, setReqType] = useState<ApprovalRequestType>("stock_purchase");
  const [reqTitle, setReqTitle] = useState("");
  const [reqSummary, setReqSummary] = useState("");
  const [reqNote, setReqNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Decide modal (owner)
  const [decidingItem, setDecidingItem] = useState<{
    item: ApprovalRequest;
    decision: "approved" | "rejected";
  } | null>(null);
  const [decisionReason, setDecisionReason] = useState("");
  const [deciding, setDeciding] = useState(false);

  function showMessage(type: "success" | "error", text: string) {
    setFeedback({ type, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }

  async function loadApprovals() {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (typeFilter !== "all") params.set("request_type", typeFilter);
      const res = await apiFetch<{
        approvals: ApprovalRequest[];
        pending_count: number;
      }>(`/api/approvals?${params.toString()}`);
      setApprovals(res.approvals);
      setPendingCount(res.pending_count);
    } catch (err) {
      showMessage(
        "error",
        err instanceof Error ? err.message : "Gagal memuat daftar approval."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadApprovals();
  }, [statusFilter, typeFilter, activeBranchId]);

  async function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    if (!reqTitle.trim()) {
      showMessage("error", "Judul pengajuan wajib diisi.");
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch("/api/approvals", {
        method: "POST",
        body: JSON.stringify({
          request_type: reqType,
          title: reqTitle.trim(),
          summary: reqSummary.trim(),
          payload: reqNote.trim() ? { catatan: reqNote.trim() } : {},
          branch_id: activeBranchId,
        }),
      });
      setReqTitle("");
      setReqSummary("");
      setReqNote("");
      setShowCreate(false);
      showMessage("success", "Pengajuan berhasil dikirim ke Owner.");
      await loadApprovals();
      onChanged?.();
    } catch (err) {
      showMessage(
        "error",
        err instanceof Error ? err.message : "Gagal mengirim pengajuan."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmDecision() {
    if (!decidingItem) return;
    if (decidingItem.decision === "rejected" && decisionReason.trim().length < 3) {
      showMessage("error", "Penolakan wajib menyertakan alasan minimal 3 karakter.");
      return;
    }
    setDeciding(true);
    try {
      await apiFetch(`/api/approvals/${decidingItem.item.id}/decide`, {
        method: "POST",
        body: JSON.stringify({
          decision: decidingItem.decision,
          reason: decisionReason.trim(),
        }),
      });
      showMessage(
        "success",
        decidingItem.decision === "approved"
          ? "Pengajuan berhasil disetujui."
          : "Pengajuan berhasil ditolak."
      );
      setDecidingItem(null);
      setDecisionReason("");
      await loadApprovals();
      onChanged?.();
    } catch (err) {
      showMessage(
        "error",
        err instanceof Error ? err.message : "Gagal memproses keputusan."
      );
    } finally {
      setDeciding(false);
    }
  }

  async function handleCancel(item: ApprovalRequest) {
    if (!window.confirm(`Batalkan pengajuan "${item.title}"?`)) return;
    try {
      await apiFetch(`/api/approvals/${item.id}/cancel`, { method: "POST" });
      showMessage("success", "Pengajuan berhasil dibatalkan.");
      await loadApprovals();
      onChanged?.();
    } catch (err) {
      showMessage(
        "error",
        err instanceof Error ? err.message : "Gagal membatalkan pengajuan."
      );
    }
  }

  const activeBranchName =
    branches.find((b) => b.id === activeBranchId)?.name || "Cabang aktif";

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-extrabold text-[#0D3B1E] sm:text-xl">
            <ClipboardCheck className="h-5 w-5 text-[#14532D]" />
            {isOwner ? "Kotak Approval Owner" : "Pengajuan Saya"}
            {pendingCount > 0 && (
              <span className="rounded-full bg-[#E65C1C] px-2 py-0.5 font-mono-num text-[11px] font-bold text-white">
                {pendingCount} menunggu
              </span>
            )}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            {isOwner
              ? "Tinjau pengajuan pembelian stok, penyesuaian stok, harga, produk, dan kategori."
              : `Ajukan persetujuan ke Owner untuk cabang ${activeBranchName} dan pantau statusnya.`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadApprovals()}
            disabled={loading}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Muat Ulang
          </button>
          {!isOwner && (
            <button
              type="button"
              onClick={() => setShowCreate((prev) => !prev)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#14532D] px-3.5 text-xs font-bold text-white shadow-xs hover:bg-[#0D3B1E]"
            >
              <Plus className="h-4 w-4" />
              Buat Pengajuan
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {showCreate && !isOwner && (
        <form
          onSubmit={handleCreateSubmit}
          className="space-y-3 rounded-2xl border border-[#14532D]/20 bg-white p-4 shadow-xs sm:p-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#0D3B1E]">Pengajuan Baru</h2>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-semibold text-slate-700">
              Jenis Pengajuan
              <select
                value={reqType}
                onChange={(e) => setReqType(e.target.value as ApprovalRequestType)}
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900"
              >
                {Object.entries(TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700">
              Judul Singkat
              <input
                type="text"
                required
                minLength={3}
                maxLength={160}
                value={reqTitle}
                onChange={(e) => setReqTitle(e.target.value)}
                placeholder="Contoh: Tambah stok Pupuk NPK 10 karung"
                className="min-h-[40px] w-full rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-900"
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs font-semibold text-slate-700">
            Ringkasan / Alasan
            <textarea
              rows={2}
              maxLength={1000}
              value={reqSummary}
              onChange={(e) => setReqSummary(e.target.value)}
              placeholder="Jelaskan detail singkat pengajuan..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900"
            />
          </label>
          <label className="block space-y-1 text-xs font-semibold text-slate-700">
            Catatan Tambahan (opsional)
            <input
              type="text"
              value={reqNote}
              onChange={(e) => setReqNote(e.target.value)}
              placeholder="Nomor nota / referensi supplier"
              className="min-h-[40px] w-full rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-900"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="min-h-[38px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] rounded-xl bg-[#14532D] px-4 text-xs font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-50"
            >
              {submitting ? "Mengirim..." : "Kirim Pengajuan"}
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(["all", "pending", "approved", "rejected", "cancelled"] as const).map(
            (st) => {
              const active = statusFilter === st;
              const label =
                st === "all" ? "Semua" : STATUS_META[st].label;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`min-h-[34px] rounded-xl px-3 text-xs font-bold transition ${
                    active
                      ? "bg-[#14532D] text-white"
                      : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              );
            }
          )}
        </div>
        <select
          value={typeFilter}
          onChange={(e) =>
            setTypeFilter(e.target.value as "all" | ApprovalRequestType)
          }
          className="min-h-[34px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
        >
          <option value="all">Semua Jenis</option>
          {Object.entries(TYPE_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {/* List */}
      <section className="space-y-3">
        {loading && approvals.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
            Memuat daftar pengajuan...
          </div>
        ) : approvals.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
            Tidak ada pengajuan untuk filter ini.
          </div>
        ) : (
          approvals.map((item) => {
            const statusMeta = STATUS_META[item.status];
            const payloadEntries = parsePayloadPreview(item.payload_json);
            const canCancel = !isOwner && item.status === "pending" && item.requested_by === user.id;
            const canDecide = isOwner && item.status === "pending";

            return (
              <article
                key={item.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusMeta.className}`}
                      >
                        {item.status === "pending" && <Clock className="mr-1 h-3 w-3" />}
                        {item.status === "approved" && (
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                        )}
                        {item.status === "rejected" && <XCircle className="mr-1 h-3 w-3" />}
                        {statusMeta.label}
                      </span>
                      <span className="rounded-full bg-[#14532D]/10 px-2 py-0.5 text-[10px] font-bold text-[#14532D]">
                        {TYPE_LABELS[item.request_type] || item.request_type}
                      </span>
                      {item.branch_name && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          {item.branch_name}
                        </span>
                      )}
                      <span className="font-mono-num text-[10px] text-slate-400">
                        #{item.id}
                      </span>
                    </div>

                    <h3 className="text-sm font-extrabold text-slate-900">
                      {item.title}
                    </h3>
                    {item.summary && (
                      <p className="text-xs leading-relaxed text-slate-600">
                        {item.summary}
                      </p>
                    )}

                    {payloadEntries.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {payloadEntries.map(([k, v]) => (
                          <span
                            key={k}
                            className="rounded-lg bg-slate-50 px-2 py-1 text-[11px] text-slate-600 ring-1 ring-slate-200/70"
                          >
                            <span className="font-semibold text-slate-700">{k}:</span> {v}
                          </span>
                        ))}
                      </div>
                    )}

                    <p className="pt-1 text-[11px] text-slate-500">
                      Pengaju: <strong className="text-slate-700">{item.requested_by_name}</strong>{" "}
                      ({item.requested_by_username}) · {formatDateTimeWib(item.created_at)}
                    </p>

                    {item.decided_at && item.status !== "cancelled" && (
                      <p className="text-[11px] text-slate-500">
                        Diputuskan oleh{" "}
                        <strong className="text-slate-700">
                          {item.decided_by_name || "-"}
                        </strong>{" "}
                        · {formatDateTimeWib(item.decided_at)}
                        {item.decision_reason ? ` · Alasan: ${item.decision_reason}` : ""}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {canDecide && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setDecidingItem({ item, decision: "approved" });
                            setDecisionReason("");
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-[#14532D] px-3 text-xs font-bold text-white hover:bg-[#0D3B1E]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Setujui
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDecidingItem({ item, decision: "rejected" });
                            setDecisionReason("");
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-bold text-red-700 hover:bg-red-100"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Tolak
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
          })
        )}
      </section>

      {/* Decision Modal */}
      {decidingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          onClick={() => !deciding && setDecidingItem(null)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-extrabold text-[#0D3B1E]">
                  {decidingItem.decision === "approved"
                    ? "Setujui Pengajuan"
                    : "Tolak Pengajuan"}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {decidingItem.item.title}
                </p>
              </div>
              <button
                type="button"
                disabled={deciding}
                onClick={() => setDecidingItem(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label className="block space-y-1 text-xs font-semibold text-slate-700">
              {decidingItem.decision === "rejected"
                ? "Alasan Penolakan (wajib)"
                : "Catatan Persetujuan (opsional)"}
              <textarea
                rows={3}
                maxLength={500}
                value={decisionReason}
                onChange={(e) => setDecisionReason(e.target.value)}
                placeholder={
                  decidingItem.decision === "rejected"
                    ? "Tuliskan alasan penolakan minimal 3 karakter..."
                    : "Catatan tambahan untuk pengaju..."
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deciding}
                onClick={() => setDecidingItem(null)}
                className="min-h-[38px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deciding}
                onClick={() => void handleConfirmDecision()}
                className={`min-h-[38px] rounded-xl px-4 text-xs font-bold text-white disabled:opacity-50 ${
                  decidingItem.decision === "approved"
                    ? "bg-[#14532D] hover:bg-[#0D3B1E]"
                    : "bg-red-600 hover:bg-red-700"
                }`}
              >
                {deciding
                  ? "Menyimpan..."
                  : decidingItem.decision === "approved"
                  ? "Ya, Setujui"
                  : "Ya, Tolak"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
