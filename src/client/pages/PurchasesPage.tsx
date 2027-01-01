import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ClipboardList,
  Plus,
  Search,
  Store,
  X,
} from "lucide-react";
import { ApiError, apiFetch, formatDateTimeWib, formatQty, formatRp } from "../lib/api";
import { calculatePurchasePreview } from "../lib/purchases";
import type {
  Branch,
  OwnerPurchaseDetail,
  OwnerPurchaseItem,
  OwnerPurchaseSummary,
  OwnerSupplier,
  Product,
  PurchaseProductOption,
  PurchasePaymentMethod,
  PurchasePreviewLine,
  PurchaseStatus,
  SubmitterPurchaseDetail,
  SubmitterPurchaseItem,
  SubmitterPurchaseSummary,
  SupplierOption,
  User,
} from "../types";

type PurchaseListRow = OwnerPurchaseSummary | SubmitterPurchaseSummary;
type PurchaseDetailData = OwnerPurchaseDetail | SubmitterPurchaseDetail;
type PurchaseSection = "purchases" | "suppliers";

const STATUS_OPTIONS: Array<{ value: PurchaseStatus | "all"; label: string }> = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Disetujui" },
  { value: "rejected", label: "Ditolak" },
  { value: "cancelled", label: "Dibatalkan" },
  { value: "all", label: "Semua" },
];

const STATUS_STYLE: Record<PurchaseStatus, string> = {
  pending: "border-amber-200 bg-amber-50 text-amber-800",
  approved: "border-emerald-200 bg-emerald-50 text-emerald-800",
  rejected: "border-red-200 bg-red-50 text-red-700",
  cancelled: "border-slate-200 bg-slate-100 text-slate-600",
};

const STATUS_LABEL: Record<PurchaseStatus, string> = {
  pending: "Pending",
  approved: "Disetujui",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
};

function isOwnerNormal(user: User): boolean {
  return user.role === "owner" && user.mode === "normal";
}

function isPurchaseSubmitter(user: User): boolean {
  return user.role === "kasir" || user.mode === "substitute";
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function statusLabel(status: PurchaseStatus): string {
  return STATUS_LABEL[status];
}

function StatusBadge({ status }: { status: PurchaseStatus }) {
  return (
    <span className={`inline-flex shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold ${STATUS_STYLE[status]}`}>
      {statusLabel(status)}
    </span>
  );
}

function ModalShell({
  title,
  subtitle,
  onClose,
  children,
  size = "max-w-3xl",
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  size?: string;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`flex max-h-[94dvh] w-full ${size} flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-h-[90vh] sm:rounded-2xl`}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-[#0D3B1E]">{title}</h2>
            {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Tutup"
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">{children}</div>
      </section>
    </div>
  );
}

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-xs font-semibold text-slate-600">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] leading-relaxed text-slate-500">{hint}</span>}
    </label>
  );
}

const controlClass =
  "min-h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-[#14532D] focus:ring-2 focus:ring-[#14532D]/10";

function moneyOrDash(value: number | null | undefined): string {
  return value === null || value === undefined ? "Belum diisi" : formatRp(value);
}

export function PurchasesPage({
  user,
  branches,
  activeBranchId,
  initialPurchaseId,
  onInitialPurchaseHandled,
  onPendingCountChanged,
  onChanged,
}: {
  user: User;
  branches: Branch[];
  activeBranchId: number;
  initialPurchaseId?: number | null;
  onInitialPurchaseHandled?: () => void;
  onPendingCountChanged?: (count: number) => void;
  onChanged?: () => void;
}) {
  const ownerNormal = isOwnerNormal(user);
  const submitter = isPurchaseSubmitter(user);
  const [section, setSection] = useState<PurchaseSection>("purchases");
  const [statusFilter, setStatusFilter] = useState<PurchaseStatus | "all">("pending");
  const [branchFilter, setBranchFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [purchases, setPurchases] = useState<PurchaseListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [products, setProducts] = useState<PurchaseProductOption[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detail, setDetail] = useState<PurchaseDetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [action, setAction] = useState<"approve" | "reject" | "cancel" | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectError, setRejectError] = useState("");
  const [rejectBusy, setRejectBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const listSequence = useRef(0);
  const activeBranch = branches.find((branch) => branch.id === activeBranchId);

  const loadList = useCallback(async () => {
    const sequence = ++listSequence.current;
    setLoading(true);
    setListError("");
    const params = new URLSearchParams({ status: statusFilter, limit: "100" });
    if (ownerNormal) params.set("branch_id", branchFilter);
    try {
      const response = ownerNormal
        ? await apiFetch<{ purchases: OwnerPurchaseSummary[] }>(`/api/purchases?${params}`)
        : await apiFetch<{ purchases: SubmitterPurchaseSummary[] }>(`/api/purchases?${params}`);
      let pendingCount = 0;
      if (ownerNormal && statusFilter === "pending" && branchFilter === "all") {
        pendingCount = response.purchases.length;
      } else if (ownerNormal) {
        const pending = await apiFetch<{ purchases: OwnerPurchaseSummary[] }>(
          "/api/purchases?status=pending&branch_id=all&limit=100"
        );
        pendingCount = pending.purchases.length;
      }
      if (sequence !== listSequence.current) return;
      setPurchases(response.purchases);
      setLoading(false);
      if (ownerNormal) onPendingCountChanged?.(pendingCount);
    } catch (error) {
      if (sequence !== listSequence.current) return;
      setListError(errorText(error, "Gagal memuat daftar pembelian."));
      setPurchases([]);
      setLoading(false);
      if (ownerNormal) onPendingCountChanged?.(0);
    }
  }, [branchFilter, onPendingCountChanged, ownerNormal, statusFilter]);

  const loadDetail = useCallback(async (id: number) => {
    setDetailLoading(true);
    setDetailError("");
    try {
      const response = ownerNormal
        ? await apiFetch<OwnerPurchaseDetail>(`/api/purchases/${id}`)
        : await apiFetch<SubmitterPurchaseDetail>(`/api/purchases/${id}`);
      setDetail(response);
      setDetailError("");
    } catch (error) {
      setDetail(null);
      setDetailError(errorText(error, "Gagal memuat detail pembelian."));
    } finally {
      setDetailLoading(false);
    }
  }, [ownerNormal]);

  useEffect(() => {
    void loadList();
  }, [loadList, refreshKey]);

  useEffect(() => {
    let active = true;
    setCatalogLoading(true);
    setCatalogError("");
    const supplierPath = ownerNormal ? "/api/suppliers?include_inactive=1" : "/api/suppliers";
    Promise.all([
      apiFetch<{ products: Array<Product> }>(ownerNormal ? "/api/products?include_inactive=1" : "/api/products"),
      apiFetch<{ suppliers: SupplierOption[] }>(supplierPath),
    ])
      .then(([productResponse, supplierResponse]) => {
        if (!active) return;
        setProducts(productResponse.products.map((product) => ({
          id: product.id,
          name: product.name,
          sku: product.sku,
          base_unit: product.base_unit,
          stock_base: product.stock_base,
          is_active: product.is_active,
          units: product.units.map((unit) => ({
            id: unit.id,
            unit_name: unit.unit_name,
            conversion_qty: unit.conversion_qty,
          })),
        })));
        setSuppliers(supplierResponse.suppliers);
      })
      .catch((error: unknown) => {
        if (active) setCatalogError(errorText(error, "Gagal memuat produk dan supplier."));
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ownerNormal]);

  useEffect(() => {
    if (!initialPurchaseId || !Number.isSafeInteger(initialPurchaseId) || initialPurchaseId <= 0) return;
    setSection("purchases");
    setDetailId(initialPurchaseId);
    void loadDetail(initialPurchaseId).finally(() => onInitialPurchaseHandled?.());
  }, [initialPurchaseId, loadDetail, onInitialPurchaseHandled]);

  const filteredPurchases = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("id-ID");
    if (!query) return purchases;
    return purchases.filter((purchase) =>
      [
        purchase.purchase_code,
        purchase.supplier_name ?? "",
        purchase.requested_by_name,
        purchase.requested_by_username,
      ].some((value) => value.toLocaleLowerCase("id-ID").includes(query))
    );
  }, [purchases, search]);

  function refreshAfterChange() {
    setRefreshKey((value) => value + 1);
    onChanged?.();
  }

  function openDetail(id: number) {
    setDetailId(id);
    setDetail(null);
    void loadDetail(id);
  }

  function closeDetail() {
    if (actionBusy || rejectBusy) return;
    setDetailId(null);
    setDetail(null);
    setDetailError("");
    setAction(null);
  }

  function handleConflict(error: unknown): boolean {
    if (!(error instanceof ApiError) || error.status !== 409 || detailId === null) return false;
    setAction(null);
    setFeedback({
      type: "error",
      text: "Status pembelian sudah berubah. Detail dan daftar terbaru dimuat ulang; tindakan tidak diulang.",
    });
    void loadDetail(detailId);
    refreshAfterChange();
    return true;
  }

  async function handleSubmitterCreate(payload: Record<string, unknown>) {
    const result = await apiFetch<{ id: number; purchase_code: string; status: PurchaseStatus }>(
      "/api/purchases",
      { method: "POST", body: JSON.stringify(payload) }
    );
    setFormMode(null);
    setStatusFilter("pending");
    openDetail(result.id);
    refreshAfterChange();
    setFeedback({ type: "success", text: `${result.purchase_code} berhasil diajukan dan berstatus Pending.` });
  }

  async function handleOwnerSave(payload: Record<string, unknown>, approveAfterSave: boolean) {
    const editing = formMode === "edit" && detail !== null;
    const id = editing ? detail.purchase.id : null;
    try {
      let purchaseId = id;
      let purchaseCode = editing ? detail.purchase.purchase_code : "";
      if (editing && id !== null) {
        await apiFetch(`/api/purchases/${id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      } else {
        const result = await apiFetch<{ id: number; purchase_code: string; status: PurchaseStatus }>(
          "/api/purchases",
          { method: "POST", body: JSON.stringify(payload) }
        );
        purchaseId = result.id;
        purchaseCode = result.purchase_code;
      }
      if (purchaseId === null) throw new Error("ID pembelian tidak tersedia setelah disimpan.");
      setFormMode(null);
      setDetailId(purchaseId);
      await loadDetail(purchaseId);
      refreshAfterChange();
      setFeedback({
        type: "success",
        text: approveAfterSave
          ? `${purchaseCode || "Pengajuan"} tersimpan. Memproses persetujuan yang telah dikonfirmasi...`
          : `${purchaseCode || "Pengajuan"} berhasil disimpan dan masih Pending.`,
      });
      if (!approveAfterSave) return;

      try {
        await apiFetch(`/api/purchases/${purchaseId}/approve`, { method: "POST" });
        setFeedback({ type: "success", text: `${purchaseCode || "Pembelian"} disetujui; stok dan HPP cabang diperbarui.` });
        refreshAfterChange();
        await loadDetail(purchaseId);
      } catch (error) {
        if (!handleConflict(error)) {
          setFeedback({
            type: "error",
            text: `Pengajuan tetap Pending karena persetujuan gagal: ${errorText(error, "Gagal menyetujui pembelian.")}`,
          });
          refreshAfterChange();
          await loadDetail(purchaseId);
        }
      }
    } catch (error) {
      if (handleConflict(error)) {
        throw new Error("Status pembelian telah berubah. Data terbaru sudah dimuat ulang.");
      }
      throw error;
    }
  }

  async function runDecision(decision: "approve" | "cancel") {
    if (!detail) return;
    setActionBusy(true);
    try {
      await apiFetch(`/api/purchases/${detail.purchase.id}/${decision}`, { method: "POST" });
      setAction(null);
      setFeedback({
        type: "success",
        text: decision === "approve" ? "Pembelian disetujui." : "Pengajuan dibatalkan.",
      });
      refreshAfterChange();
      await loadDetail(detail.purchase.id);
    } catch (error) {
      if (!handleConflict(error)) {
        setFeedback({ type: "error", text: errorText(error, "Tindakan pembelian gagal.") });
      }
    } finally {
      setActionBusy(false);
    }
  }

  async function runReject(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    const reason = rejectReason.trim();
    if (reason.length < 3 || reason.length > 500) {
      setRejectError("Alasan penolakan wajib 3 sampai 500 karakter.");
      return;
    }
    setRejectBusy(true);
    setRejectError("");
    try {
      await apiFetch(`/api/purchases/${detail.purchase.id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setAction(null);
      setRejectReason("");
      setFeedback({ type: "success", text: "Pengajuan ditolak." });
      refreshAfterChange();
      await loadDetail(detail.purchase.id);
    } catch (error) {
      if (!handleConflict(error)) setRejectError(errorText(error, "Gagal menolak pengajuan."));
    } finally {
      setRejectBusy(false);
    }
  }

  async function handleSupplierSaved(supplier: OwnerSupplier) {
    setSuppliers((previous) => {
      const next = previous.filter((item) => item.id !== supplier.id);
      return [...next, supplier].sort((a, b) => a.name.localeCompare(b.name, "id"));
    });
  }

  const ownerDetail = ownerNormal ? detail as OwnerPurchaseDetail | null : null;
  const submitterDetail = !ownerNormal ? detail as SubmitterPurchaseDetail | null : null;
  const ownerCanApprove = Boolean(
    ownerDetail &&
      ownerDetail.purchase.status === "pending" &&
      ownerDetail.items.length > 0 &&
      ownerDetail.items.every(
        (item) =>
          item.unit_purchase_price !== null &&
          item.net_amount !== null &&
          item.net_cost_per_base !== null
      ) &&
      ownerDetail.purchase.total_amount !== null &&
      ownerDetail.purchase.payment_method !== null
  );
  const sellerMayCancel = Boolean(
    submitterDetail &&
      submitterDetail.purchase.status === "pending" &&
      submitterDetail.purchase.requested_by === user.id
  );

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-[#0D3B1E]">Pembelian Terstruktur</h1>
          <p className="mt-1 text-xs text-slate-500">
            {ownerNormal
              ? "Tinjau pengajuan, kelola supplier, dan setujui stok masuk."
              : "Ajukan pembelian untuk cabang sesi. Harga dan HPP hanya ditangani owner normal."}
          </p>
        </div>
        {section === "purchases" && (
          <button
            type="button"
            disabled={catalogLoading || Boolean(catalogError)}
            onClick={() => setFormMode("create")}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#14532D] px-4 text-sm font-bold text-white shadow-xs hover:bg-[#0D3B1E] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {ownerNormal ? "Pembelian Baru" : "Buat Pengajuan"}
          </button>
        )}
      </div>

      {feedback && (
        <div
          role="status"
          className={`mb-4 flex items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-sm ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="grid h-6 w-6 shrink-0 place-items-center rounded-md hover:bg-black/5"
            aria-label="Tutup pesan"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {ownerNormal && (
        <div className="mb-4 flex gap-2 border-b border-slate-200">
          <button
            type="button"
            onClick={() => setSection("purchases")}
            className={`min-h-11 border-b-2 px-3 text-sm font-bold ${
              section === "purchases"
                ? "border-[#14532D] text-[#14532D]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            Pembelian
          </button>
          <button
            type="button"
            onClick={() => setSection("suppliers")}
            className={`min-h-11 border-b-2 px-3 text-sm font-bold ${
              section === "suppliers"
                ? "border-[#14532D] text-[#14532D]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            Supplier
          </button>
        </div>
      )}

      {section === "suppliers" && ownerNormal ? (
        <SupplierManager onSaved={handleSupplierSaved} />
      ) : (
        <>
          {catalogError && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {catalogError}
            </div>
          )}
          <div className="mb-4 grid gap-3 rounded-2xl border border-slate-200 bg-white p-3 sm:grid-cols-[minmax(0,1fr)_220px_220px] sm:p-4">
            <label className="relative block min-w-0">
              <span className="sr-only">Cari pembelian</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari kode, supplier, pengaju..."
                className={`${controlClass} pl-9`}
              />
            </label>
            <label>
              <span className="sr-only">Status pembelian</span>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as PurchaseStatus | "all")}
                className={controlClass}
              >
                {STATUS_OPTIONS.map((status) => (
                  <option key={status.value} value={status.value}>{status.label}</option>
                ))}
              </select>
            </label>
            {ownerNormal ? (
              <label>
                <span className="sr-only">Cabang pembelian</span>
                <select
                  value={branchFilter}
                  onChange={(event) => setBranchFilter(event.target.value)}
                  className={controlClass}
                >
                  <option value="all">Semua Cabang</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>{branch.name}</option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="flex min-h-11 items-center gap-2 rounded-xl bg-emerald-50 px-3 text-xs font-semibold text-[#14532D]">
                <Store className="h-4 w-4 shrink-0" />
                Cabang sesi: {user.branch_name || activeBranch?.name || "Cabang aktif"}
              </div>
            )}
          </div>

          {loading ? (
            <div className="space-y-3" aria-label="Memuat pembelian">
              {Array.from({ length: 3 }).map((_, index) => (
                <div key={index} className="h-28 animate-pulse rounded-2xl bg-slate-200/70" />
              ))}
            </div>
          ) : listError ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
              <p>{listError}</p>
              <button
                type="button"
                onClick={() => setRefreshKey((value) => value + 1)}
                className="mt-3 min-h-10 rounded-lg border border-red-200 bg-white px-3 font-semibold"
              >
                Coba lagi
              </button>
            </div>
          ) : filteredPurchases.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-12 text-center">
              <ClipboardList className="mx-auto h-8 w-8 text-slate-300" />
              <h2 className="mt-3 text-sm font-bold text-slate-700">Tidak ada pembelian</h2>
              <p className="mt-1 text-xs text-slate-500">
                {search ? "Tidak ada hasil yang cocok dengan pencarian." : `Belum ada data untuk filter ${STATUS_OPTIONS.find((item) => item.value === statusFilter)?.label ?? "ini"}.`}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredPurchases.map((purchase) => (
                <PurchaseCard
                  key={purchase.id}
                  purchase={purchase}
                  ownerNormal={ownerNormal}
                  onOpen={() => openDetail(purchase.id)}
                />
              ))}
              {purchases.length === 100 && (
                <p className="text-center text-[11px] text-slate-500">
                  Menampilkan hingga 100 pembelian terbaru sesuai filter.
                </p>
              )}
            </div>
          )}
        </>
      )}

      {detailId !== null && (
        <ModalShell
          title={detail?.purchase.purchase_code ?? "Detail Pembelian"}
          subtitle={detail?.purchase.branch_name}
          onClose={closeDetail}
          size="max-w-5xl"
        >
          {detailLoading ? (
            <div className="space-y-3" aria-label="Memuat detail">
              <div className="h-20 animate-pulse rounded-xl bg-slate-100" />
              <div className="h-48 animate-pulse rounded-xl bg-slate-100" />
            </div>
          ) : detailError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <p>{detailError}</p>
              <button
                type="button"
                onClick={() => void loadDetail(detailId)}
                className="mt-3 min-h-10 rounded-lg border border-red-200 bg-white px-3 font-semibold"
              >
                Muat ulang detail
              </button>
            </div>
          ) : ownerDetail ? (
            <OwnerPurchaseDetails
              detail={ownerDetail}
              onEdit={() => setFormMode("edit")}
              onApprove={() => setAction("approve")}
              onReject={() => {
                setRejectReason("");
                setRejectError("");
                setAction("reject");
              }}
              onCancel={() => setAction("cancel")}
              canApprove={ownerCanApprove}
              busy={actionBusy}
            />
          ) : submitterDetail ? (
            <SubmitterPurchaseDetails
              detail={submitterDetail}
              canCancel={sellerMayCancel}
              onCancel={() => setAction("cancel")}
              busy={actionBusy}
            />
          ) : null}
        </ModalShell>
      )}

      {formMode === "create" && ownerNormal && (
        <OwnerPurchaseForm
          branchName={activeBranch?.name ?? user.branch_name ?? "Cabang aktif"}
          products={products}
          suppliers={suppliers}
          loading={catalogLoading}
          onClose={() => setFormMode(null)}
          onSave={handleOwnerSave}
          onSupplierAdded={handleSupplierSaved}
        />
      )}
      {formMode === "edit" && ownerDetail && (
        <OwnerPurchaseForm
          branchName={ownerDetail.purchase.branch_name}
          products={products}
          suppliers={suppliers}
          loading={catalogLoading}
          initialDetail={ownerDetail}
          onClose={() => setFormMode(null)}
          onSave={handleOwnerSave}
          onSupplierAdded={handleSupplierSaved}
        />
      )}
      {formMode === "create" && submitter && (
        <SubmitterPurchaseForm
          branchName={user.branch_name || activeBranch?.name || "Cabang sesi"}
          products={products}
          suppliers={suppliers.filter((supplier) => supplier.is_active === 1)}
          loading={catalogLoading}
          onClose={() => setFormMode(null)}
          onCreate={handleSubmitterCreate}
        />
      )}

      {action === "approve" && ownerDetail && (
        <ConfirmPurchaseAction
          title="Setujui pembelian?"
          description="Stok dan HPP cabang akan diperbarui. Pembelian yang sudah disetujui tidak dapat diedit atau dihapus."
          purchase={ownerDetail.purchase}
          items={ownerDetail.items}
          onCancel={() => setAction(null)}
          onConfirm={() => void runDecision("approve")}
          busy={actionBusy}
          confirmLabel="Setujui Pembelian"
        />
      )}
      {action === "cancel" && (ownerDetail || submitterDetail) && (
        <ConfirmPurchaseAction
          title="Batalkan pengajuan?"
          description="Pengajuan pending akan menjadi read-only dan tidak dapat dipulihkan."
          purchase={ownerDetail?.purchase ?? submitterDetail!.purchase}
          items={ownerDetail?.items ?? submitterDetail!.items}
          onCancel={() => setAction(null)}
          onConfirm={() => void runDecision("cancel")}
          busy={actionBusy}
          confirmLabel="Batalkan Pengajuan"
          destructive
        />
      )}
      {action === "reject" && ownerDetail && (
        <ModalShell
          title="Tolak Pengajuan"
          subtitle={ownerDetail.purchase.purchase_code}
          onClose={() => !rejectBusy && setAction(null)}
          size="max-w-lg"
        >
          <form onSubmit={runReject} className="space-y-4">
            <Field label="Alasan penolakan (wajib)">
              <textarea
                autoFocus
                required
                minLength={3}
                maxLength={500}
                rows={4}
                value={rejectReason}
                onChange={(event) => setRejectReason(event.target.value)}
                className={`${controlClass} resize-y py-2.5`}
              />
            </Field>
            {rejectError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{rejectError}</p>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={rejectBusy}
                onClick={() => setAction(null)}
                className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-600 disabled:opacity-50"
              >
                Kembali
              </button>
              <button
                type="submit"
                disabled={rejectBusy || rejectReason.trim().length < 3}
                className="min-h-11 rounded-xl bg-red-700 px-4 text-sm font-bold text-white disabled:opacity-50"
              >
                {rejectBusy ? "Menyimpan..." : "Tolak Pengajuan"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}
    </div>
  );
}

interface DraftPurchaseLine {
  key: string;
  productId: string;
  unitId: string;
  qty: string;
}

interface OwnerDraftPurchaseLine extends DraftPurchaseLine {
  unitPurchasePrice: string;
  itemDiscount: string;
}

function createDraftLine(key: string): DraftPurchaseLine {
  return { key, productId: "", unitId: "", qty: "1" };
}

function createOwnerDraftLine(key: string): OwnerDraftPurchaseLine {
  return { ...createDraftLine(key), unitPurchasePrice: "", itemDiscount: "0" };
}

function duplicateLineError(lines: DraftPurchaseLine[]): string {
  const seen = new Set<string>();
  for (const line of lines) {
    if (!line.productId || !line.unitId) continue;
    const key = `${line.productId}:${line.unitId}`;
    if (seen.has(key)) return "Produk dan satuan yang sama tidak boleh menjadi dua baris. Gabungkan jumlahnya.";
    seen.add(key);
  }
  return "";
}

function SubmitterPurchaseForm({
  branchName,
  products,
  suppliers,
  loading,
  onClose,
  onCreate,
}: {
  branchName: string;
  products: PurchaseProductOption[];
  suppliers: SupplierOption[];
  loading: boolean;
  onClose: () => void;
  onCreate: (payload: Record<string, unknown>) => Promise<void>;
}) {
  const [lines, setLines] = useState<DraftPurchaseLine[]>([createDraftLine("line-0")]);
  const [supplierId, setSupplierId] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function updateLine(key: string, patch: Partial<DraftPurchaseLine>) {
    setLines((current) => current.map((line) => line.key === key ? { ...line, ...patch } : line));
    setError("");
  }

  function selectedProduct(line: DraftPurchaseLine): PurchaseProductOption | undefined {
    return products.find((product) => String(product.id) === line.productId);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (lines.length < 1 || lines.length > 20) {
      setError("Pengajuan harus berisi 1 sampai 20 item.");
      return;
    }
    const duplicate = duplicateLineError(lines);
    if (duplicate) {
      setError(duplicate);
      return;
    }
    const items: Array<{ product_id: number; unit_id: number; qty: number }> = [];
    for (const line of lines) {
      const qty = Number(line.qty);
      if (!Number.isFinite(qty) || qty <= 0 || !Number.isSafeInteger(Number(line.productId)) || !Number.isSafeInteger(Number(line.unitId))) {
        setError("Pilih produk dan satuan, lalu masukkan jumlah lebih dari 0 untuk setiap item.");
        return;
      }
      const product = selectedProduct(line);
      const unit = product?.units.find((option) => option.id === Number(line.unitId));
      if (!product || product.is_active !== 1 || !unit) {
        setError("Produk atau satuan tidak tersedia. Periksa kembali item pengajuan.");
        return;
      }
      items.push({ product_id: product.id, unit_id: unit.id, qty });
    }
    const payload: Record<string, unknown> = {
      items,
      notes: notes.trim(),
    };
    if (supplierId) payload.supplier_id = Number(supplierId);
    else if (supplierName.trim()) payload.supplier_name = supplierName.trim();
    setBusy(true);
    try {
      await onCreate(payload);
    } catch (submitError) {
      setError(errorText(submitError, "Gagal mengirim pengajuan."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalShell
      title="Buat Pengajuan Pembelian"
      subtitle={`Cabang sesi: ${branchName}`}
      onClose={() => !busy && onClose()}
      size="max-w-3xl"
    >
      {loading ? (
        <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Memuat produk dan supplier...</p>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs leading-relaxed text-emerald-900">
            Form ini tidak meminta atau menampilkan harga, diskon, ongkir, pembayaran, total, atau utang. Owner normal akan melengkapi rincian harga.
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Supplier terdaftar (opsional)">
              <select
                value={supplierId}
                onChange={(event) => {
                  setSupplierId(event.target.value);
                  if (event.target.value) setSupplierName("");
                }}
                className={controlClass}
              >
                <option value="">Tanpa supplier terdaftar</option>
                {suppliers.filter((supplier) => supplier.is_active === 1).map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                ))}
              </select>
            </Field>
            {!supplierId && (
              <Field label="Nama supplier lain (opsional)" hint="Nama ini hanya menjadi catatan pengajuan, tidak membuat data supplier.">
                <input
                  maxLength={160}
                  value={supplierName}
                  onChange={(event) => setSupplierName(event.target.value)}
                  className={controlClass}
                  placeholder="Nama supplier"
                />
              </Field>
            )}
          </div>

          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-slate-800">Item</h3>
              <button
                type="button"
                disabled={lines.length >= 20}
                onClick={() => setLines((current) => [...current, createDraftLine(`line-${Date.now()}-${current.length}`)])}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#14532D]/25 px-3 text-xs font-bold text-[#14532D] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" /> Tambah Item
              </button>
            </div>
            <div className="space-y-3">
              {lines.map((line, index) => {
                const product = selectedProduct(line);
                const unit = product?.units.find((option) => option.id === Number(line.unitId));
                const baseQty = unit ? Number(line.qty || 0) * unit.conversion_qty : 0;
                return (
                  <article key={line.key} className="rounded-2xl border border-slate-200 p-3 sm:p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Item {index + 1}</span>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLines((current) => current.filter((entry) => entry.key !== line.key))}
                          className="min-h-9 rounded-lg px-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Produk">
                        <select
                          required
                          value={line.productId}
                          onChange={(event) => {
                            const nextProduct = products.find((item) => item.id === Number(event.target.value));
                            updateLine(line.key, {
                              productId: event.target.value,
                              unitId: String(nextProduct?.units[0]?.id ?? ""),
                            });
                          }}
                          className={controlClass}
                        >
                          <option value="">Pilih produk</option>
                          {products.filter((item) => item.is_active === 1).map((item) => (
                            <option key={item.id} value={item.id}>{item.name} · {item.sku}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Satuan">
                        <select
                          required
                          disabled={!product}
                          value={line.unitId}
                          onChange={(event) => updateLine(line.key, { unitId: event.target.value })}
                          className={controlClass}
                        >
                          <option value="">Pilih satuan</option>
                          {product?.units.map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.unit_name} · 1 = {formatQty(option.conversion_qty)} {product.base_unit}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Jumlah" hint={unit ? `Setara ${formatQty(baseQty)} ${product?.base_unit} satuan dasar.` : undefined}>
                        <input
                          required
                          type="number"
                          min="0.000001"
                          step="any"
                          value={line.qty}
                          onChange={(event) => updateLine(line.key, { qty: event.target.value })}
                          className={`${controlClass} font-mono-num`}
                        />
                      </Field>
                      {product && (
                        <div className="flex min-h-11 items-center rounded-xl bg-slate-50 px-3 text-xs text-slate-600">
                          Stok cabang saat ini: <strong className="ml-1 font-mono-num text-slate-800">{formatQty(product.stock_base)} {product.base_unit}</strong>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <Field label="Catatan (opsional)">
            <textarea
              maxLength={1000}
              rows={3}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              className={`${controlClass} resize-y py-2.5`}
              placeholder="Catatan untuk owner"
            />
          </Field>
          {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">{error}</p>}
          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
            <button type="button" disabled={busy} onClick={onClose} className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-600 disabled:opacity-50">Kembali</button>
            <button type="submit" disabled={busy || lines.length === 0 || products.length === 0} className="min-h-11 rounded-xl bg-[#14532D] px-5 text-sm font-bold text-white disabled:opacity-50">
              {busy ? "Mengirim..." : "Kirim Pengajuan"}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
}

function OwnerPurchaseForm({
  branchName,
  products,
  suppliers,
  loading,
  initialDetail,
  onClose,
  onSave,
  onSupplierAdded,
}: {
  branchName: string;
  products: PurchaseProductOption[];
  suppliers: SupplierOption[];
  loading: boolean;
  initialDetail?: OwnerPurchaseDetail;
  onClose: () => void;
  onSave: (payload: Record<string, unknown>, approveAfterSave: boolean) => Promise<void>;
  onSupplierAdded: (supplier: OwnerSupplier) => Promise<void>;
}) {
  const initialPurchase = initialDetail?.purchase;
  const initialLines = initialDetail?.items.map((item, index) => {
    const product = products.find((option) => option.id === item.product_id);
    const unit = product?.units.find(
      (option) => option.unit_name === item.unit_name && option.conversion_qty === item.conversion_qty
    );
    return {
      key: `existing-${item.id}-${index}`,
      productId: String(item.product_id),
      unitId: unit ? String(unit.id) : "",
      qty: String(item.qty),
      unitPurchasePrice: item.unit_purchase_price === null ? "" : String(item.unit_purchase_price),
      itemDiscount: String(item.item_discount),
    };
  }) ?? [createOwnerDraftLine("line-0")];
  const [lines, setLines] = useState<OwnerDraftPurchaseLine[]>(initialLines);
  const [supplierChoice, setSupplierChoice] = useState(
    initialPurchase?.supplier_id ? String(initialPurchase.supplier_id) : initialPurchase?.supplier_name ? "free" : ""
  );
  const [supplierName, setSupplierName] = useState(
    initialPurchase?.supplier_id ? "" : initialPurchase?.supplier_name ?? ""
  );
  const [notes, setNotes] = useState(initialPurchase?.notes ?? "");
  const [headerDiscount, setHeaderDiscount] = useState(String(initialPurchase?.header_discount ?? 0));
  const [freight, setFreight] = useState(String(initialPurchase?.freight ?? 0));
  const [paymentMethod, setPaymentMethod] = useState<PurchasePaymentMethod>(initialPurchase?.payment_method ?? "tunai");
  const [paidAmount, setPaidAmount] = useState(String(initialPurchase?.paid_amount ?? 0));
  const [dueDate, setDueDate] = useState(initialPurchase?.due_date ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingApprove, setConfirmingApprove] = useState(false);
  const [showQuickSupplier, setShowQuickSupplier] = useState(false);
  const [quickSupplier, setQuickSupplier] = useState({ name: "", phone: "", address: "" });
  const [supplierBusy, setSupplierBusy] = useState(false);
  const [quickSupplierError, setQuickSupplierError] = useState("");

  function productFor(line: OwnerDraftPurchaseLine): PurchaseProductOption | undefined {
    return products.find((product) => String(product.id) === line.productId);
  }

  const previewLines: PurchasePreviewLine[] = lines.map((line) => {
    const product = productFor(line);
    const unit = product?.units.find((option) => option.id === Number(line.unitId));
    const qty = Number(line.qty || 0);
    const price = line.unitPurchasePrice.trim() === "" ? null : Number(line.unitPurchasePrice);
    return {
      qty: Number.isFinite(qty) ? qty : 0,
      baseQty: unit && Number.isFinite(qty) ? qty * unit.conversion_qty : 0,
      unitPurchasePrice: price !== null && Number.isFinite(price) ? price : null,
      itemDiscount: Number(line.itemDiscount || 0),
    };
  });
  const parsedHeaderDiscount = Number(headerDiscount);
  const parsedFreight = Number(freight);
  const parsedPaidAmount = Number(paidAmount);
  const basePreview = calculatePurchasePreview(
    previewLines,
    Number.isFinite(parsedHeaderDiscount) ? parsedHeaderDiscount : 0,
    Number.isFinite(parsedFreight) ? parsedFreight : 0,
    0
  );
  const preview = calculatePurchasePreview(
    previewLines,
    Number.isFinite(parsedHeaderDiscount) ? parsedHeaderDiscount : 0,
    Number.isFinite(parsedFreight) ? parsedFreight : 0,
    paymentMethod === "utang_supplier"
      ? Number.isFinite(parsedPaidAmount) ? parsedPaidAmount : 0
      : basePreview.totalAmount
  );

  function updateLine(key: string, patch: Partial<OwnerDraftPurchaseLine>) {
    setLines((current) => current.map((line) => line.key === key ? { ...line, ...patch } : line));
    setError("");
  }

  function validateAndBuildPayload(): Record<string, unknown> | null {
    setError("");
    if (lines.length < 1 || lines.length > 20) {
      setError("Pembelian harus memiliki 1 sampai 20 item.");
      return null;
    }
    const duplicate = duplicateLineError(lines);
    if (duplicate) {
      setError(duplicate);
      return null;
    }
    const payloadItems: Array<Record<string, number>> = [];
    let grossSubtotal = 0;
    let itemDiscountTotal = 0;
    for (const line of lines) {
      const qty = Number(line.qty);
      const price = line.unitPurchasePrice.trim() === "" ? NaN : Number(line.unitPurchasePrice);
      const itemDiscount = Number(line.itemDiscount || 0);
      const product = productFor(line);
      const unit = product?.units.find((option) => option.id === Number(line.unitId));
      if (!product || product.is_active !== 1 || !unit || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0 || !Number.isFinite(itemDiscount) || itemDiscount < 0) {
        setError("Pilih produk dan satuan aktif, isi jumlah lebih dari 0, serta isi harga dan diskon valid. Harga 0 boleh untuk barang bonus.");
        return null;
      }
      const grossLine = qty * price;
      if (!Number.isFinite(grossLine) || itemDiscount > grossLine + 0.000001) {
        setError(`Diskon item ${product.name} tidak boleh melebihi nilai kotor item.`);
        return null;
      }
      grossSubtotal += grossLine;
      itemDiscountTotal += itemDiscount;
      payloadItems.push({
        product_id: product.id,
        unit_id: unit.id,
        qty,
        unit_purchase_price: price,
        item_discount: itemDiscount,
      });
    }
    const parsedHeaderDiscount = Number(headerDiscount);
    const parsedFreight = Number(freight);
    if (!Number.isFinite(parsedHeaderDiscount) || parsedHeaderDiscount < 0 || parsedHeaderDiscount > grossSubtotal - itemDiscountTotal + 0.000001) {
      setError("Diskon header tidak boleh melebihi subtotal setelah diskon item.");
      return null;
    }
    if (!Number.isFinite(parsedFreight) || parsedFreight < 0) {
      setError("Ongkir tidak boleh negatif.");
      return null;
    }
    const netItemTotal = preview.netItemTotal;
    const totalAmount = netItemTotal + parsedFreight;
    const paid = paymentMethod === "utang_supplier" ? Number(paidAmount) : totalAmount;
    if (!Number.isFinite(paid) || paid < 0 || paid > totalAmount + 0.000001) {
      setError("Jumlah dibayar tidak boleh negatif atau melebihi total tagihan.");
      return null;
    }
    const remainingDebt = Math.max(0, totalAmount - paid);
    if (paymentMethod !== "utang_supplier" && Math.abs(paid - totalAmount) > 0.000001) {
      setError("Pembayaran tunai, transfer, dan QRIS harus lunas.");
      return null;
    }
    if (supplierChoice && supplierChoice !== "free") {
      const selectedSupplier = suppliers.find((supplier) => String(supplier.id) === supplierChoice);
      if (!selectedSupplier || selectedSupplier.is_active !== 1) {
        setError("Supplier yang dipilih nonaktif. Aktifkan kembali supplier atau pilih supplier aktif sebelum menyimpan.");
        return null;
      }
    }
    if (remainingDebt > 0 && (!supplierChoice || supplierChoice === "free" || !dueDate)) {
      setError("Utang supplier memerlukan supplier terdaftar dan tanggal jatuh tempo.");
      return null;
    }
    if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      setError("Tanggal jatuh tempo tidak valid.");
      return null;
    }

    const payload: Record<string, unknown> = {
      items: payloadItems,
      notes: notes.trim(),
      header_discount: parsedHeaderDiscount,
      freight: parsedFreight,
      payment_method: paymentMethod,
      paid_amount: paid,
      due_date: dueDate || null,
    };
    if (supplierChoice && supplierChoice !== "free") payload.supplier_id = Number(supplierChoice);
    else if (supplierChoice === "free" && supplierName.trim()) payload.supplier_name = supplierName.trim();
    return payload;
  }

  async function save(approveAfterSave: boolean) {
    const payload = validateAndBuildPayload();
    if (!payload) return;
    setBusy(true);
    try {
      await onSave(payload, approveAfterSave);
    } catch (submitError) {
      setError(errorText(submitError, "Gagal menyimpan pembelian."));
    } finally {
      setBusy(false);
    }
  }

  async function addQuickSupplier() {
    const name = quickSupplier.name.trim();
    if (!name) {
      setQuickSupplierError("Nama supplier wajib diisi.");
      return;
    }
    setSupplierBusy(true);
    setQuickSupplierError("");
    try {
      const response = await apiFetch<{ supplier: OwnerSupplier }>("/api/suppliers", {
        method: "POST",
        body: JSON.stringify({
          name,
          phone: quickSupplier.phone.trim(),
          address: quickSupplier.address.trim(),
        }),
      });
      await onSupplierAdded(response.supplier);
      setSupplierChoice(String(response.supplier.id));
      setSupplierName("");
      setQuickSupplier({ name: "", phone: "", address: "" });
      setShowQuickSupplier(false);
    } catch (saveError) {
      setQuickSupplierError(errorText(saveError, "Gagal menambahkan supplier."));
    } finally {
      setSupplierBusy(false);
    }
  }

  const totalBaseQty = previewLines.reduce((total, line) => total + line.baseQty, 0);
  const formTitle = initialDetail ? "Review & Edit Pembelian" : "Pembelian Baru";

  return (
    <ModalShell
      title={confirmingApprove ? "Konfirmasi Persetujuan" : formTitle}
      subtitle={`Cabang pembelian: ${branchName}`}
      onClose={() => {
        if (busy) return;
        if (confirmingApprove) setConfirmingApprove(false);
        else onClose();
      }}
      size="max-w-5xl"
    >
      {confirmingApprove ? (
        <div className="space-y-4">
          <div className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-2">
            <div><p className="text-xs text-slate-500">Cabang</p><p className="mt-1 text-sm font-bold">{branchName}</p></div>
            <div><p className="text-xs text-slate-500">Supplier</p><p className="mt-1 text-sm font-bold">{supplierChoice === "free" ? supplierName || "Tanpa supplier" : suppliers.find((item) => String(item.id) === supplierChoice)?.name || "Tanpa supplier"}</p></div>
            <div><p className="text-xs text-slate-500">Item / qty dasar</p><p className="mt-1 text-sm font-bold">{lines.length} item · {formatQty(totalBaseQty)} satuan dasar</p></div>
            <div><p className="text-xs text-slate-500">Total bersih item</p><p className="mt-1 font-mono-num text-sm font-bold">{formatRp(preview.netItemTotal)}</p></div>
            <div><p className="text-xs text-slate-500">Ongkir</p><p className="mt-1 font-mono-num text-sm font-bold">{formatRp(preview.freight)}</p></div>
            <div><p className="text-xs text-slate-500">Total tagihan</p><p className="mt-1 font-mono-num text-sm font-extrabold">{formatRp(preview.totalAmount)}</p></div>
            <div><p className="text-xs text-slate-500">Dibayar / sisa utang</p><p className="mt-1 font-mono-num text-sm font-bold">{formatRp(paymentMethod === "utang_supplier" ? Number(paidAmount || 0) : preview.totalAmount)} / {formatRp(preview.supplierDebt)}</p></div>
          </div>
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-900">
            Setelah disetujui, stok dan HPP cabang diperbarui, ongkir dicatat sebagai pengeluaran, dan pembelian tidak dapat diedit atau dihapus.
          </p>
          {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">{error}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" disabled={busy} onClick={() => setConfirmingApprove(false)} className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-600 disabled:opacity-50">Kembali ke Form</button>
            <button type="button" disabled={busy} onClick={() => void save(true)} className="min-h-11 rounded-xl bg-[#14532D] px-5 text-sm font-bold text-white disabled:opacity-50">{busy ? "Menyimpan..." : "Simpan & Setujui"}</button>
          </div>
        </div>
      ) : loading ? (
        <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Memuat katalog produk dan supplier...</p>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save(false);
          }}
          className="space-y-5"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Supplier">
              <select
                value={supplierChoice}
                onChange={(event) => {
                  setSupplierChoice(event.target.value);
                  if (event.target.value !== "free") setSupplierName("");
                }}
                className={controlClass}
              >
                <option value="">Tanpa supplier</option>
                {suppliers.filter((supplier) => supplier.is_active === 1).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
                {suppliers.some((supplier) => supplier.id === Number(supplierChoice) && supplier.is_active !== 1) && (
                  <option value={supplierChoice} disabled>{suppliers.find((supplier) => supplier.id === Number(supplierChoice))?.name} (nonaktif)</option>
                )}
                <option value="free">Nama supplier lain</option>
              </select>
              {supplierChoice !== "free" && supplierChoice !== "" && suppliers.find((supplier) => String(supplier.id) === supplierChoice)?.is_active !== 1 && (
                <span className="mt-1 block text-[11px] text-amber-700">Aktifkan supplier pada tab Supplier sebelum menyimpan pengajuan ini.</span>
              )}
            </Field>
            {supplierChoice === "free" ? (
              <Field label="Nama supplier lain">
                <input required maxLength={160} value={supplierName} onChange={(event) => setSupplierName(event.target.value)} className={controlClass} />
              </Field>
            ) : (
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => setShowQuickSupplier((value) => !value)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#14532D]/25 px-3 text-xs font-bold text-[#14532D]"
                >
                  <Plus className="h-4 w-4" /> Tambah supplier
                </button>
              </div>
            )}
          </div>

          {showQuickSupplier && (
            <div className="grid gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3 sm:grid-cols-3">
              <Field label="Nama supplier">
                <input required maxLength={160} value={quickSupplier.name} onChange={(event) => setQuickSupplier({ ...quickSupplier, name: event.target.value })} className={controlClass} />
              </Field>
              <Field label="Telepon (opsional)">
                <input maxLength={80} value={quickSupplier.phone} onChange={(event) => setQuickSupplier({ ...quickSupplier, phone: event.target.value })} className={controlClass} />
              </Field>
              <Field label="Alamat (opsional)">
                <input maxLength={500} value={quickSupplier.address} onChange={(event) => setQuickSupplier({ ...quickSupplier, address: event.target.value })} className={controlClass} />
              </Field>
              {quickSupplierError && <p role="alert" className="text-xs text-red-700 sm:col-span-3">{quickSupplierError}</p>}
              <div className="flex gap-2 sm:col-span-3">
                <button type="button" disabled={supplierBusy} onClick={() => void addQuickSupplier()} className="min-h-10 rounded-lg bg-[#14532D] px-3 text-xs font-bold text-white disabled:opacity-50">{supplierBusy ? "Menyimpan..." : "Simpan Supplier"}</button>
                <button type="button" disabled={supplierBusy} onClick={() => setShowQuickSupplier(false)} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600">Tutup</button>
              </div>
            </div>
          )}

          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-slate-800">Item & Harga</h3>
              <button
                type="button"
                disabled={lines.length >= 20}
                onClick={() => setLines((current) => [...current, createOwnerDraftLine(`line-${Date.now()}-${current.length}`)])}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#14532D]/25 px-3 text-xs font-bold text-[#14532D] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" /> Tambah Item
              </button>
            </div>
            <div className="space-y-3">
              {lines.map((line, index) => {
                const product = productFor(line);
                const unit = product?.units.find((option) => option.id === Number(line.unitId));
                const previewLine = preview.lines[index];
                return (
                  <article key={line.key} className="rounded-2xl border border-slate-200 p-3 sm:p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Item {index + 1}</span>
                      {lines.length > 1 && <button type="button" onClick={() => setLines((current) => current.filter((entry) => entry.key !== line.key))} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-red-700 hover:bg-red-50">Hapus</button>}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <Field label="Produk">
                        <select
                          required
                          value={line.productId}
                          onChange={(event) => {
                            const nextProduct = products.find((item) => item.id === Number(event.target.value));
                            updateLine(line.key, {
                              productId: event.target.value,
                              unitId: String(nextProduct?.units[0]?.id ?? ""),
                            });
                          }}
                          className={controlClass}
                        >
                          <option value="">Pilih produk</option>
                          {products.map((item) => <option key={item.id} value={item.id} disabled={item.is_active !== 1}>{item.name} · {item.sku}{item.is_active !== 1 ? " (nonaktif)" : ""}</option>)}
                        </select>
                      </Field>
                      <Field label="Satuan">
                        <select required disabled={!product} value={line.unitId} onChange={(event) => updateLine(line.key, { unitId: event.target.value })} className={controlClass}>
                          <option value="">Pilih satuan aktif</option>
                          {product?.units.map((option) => <option key={option.id} value={option.id}>{option.unit_name} · 1 = {formatQty(option.conversion_qty)} {product.base_unit}</option>)}
                        </select>
                      </Field>
                      <Field label="Jumlah">
                        <input required type="number" min="0.000001" step="any" value={line.qty} onChange={(event) => updateLine(line.key, { qty: event.target.value })} className={`${controlClass} font-mono-num`} />
                      </Field>
                      <Field label="Harga beli kotor per satuan">
                        <input required type="number" min="0" step="any" value={line.unitPurchasePrice} onChange={(event) => updateLine(line.key, { unitPurchasePrice: event.target.value })} className={`${controlClass} font-mono-num`} placeholder="0 untuk bonus" />
                      </Field>
                      <Field label="Diskon item">
                        <input type="number" min="0" step="any" value={line.itemDiscount} onChange={(event) => updateLine(line.key, { itemDiscount: event.target.value })} className={`${controlClass} font-mono-num`} />
                      </Field>
                      <div className="rounded-xl bg-slate-50 px-3 py-2.5 text-xs">
                        <p className="text-slate-500">{unit ? `Qty dasar: ${formatQty(Number(line.qty || 0) * unit.conversion_qty)} ${product?.base_unit}` : "Pilih produk dan satuan"}</p>
                        <p className="mt-1 font-mono-num font-bold text-slate-700">Bersih item: {previewLine?.netAmount === null || previewLine?.netAmount === undefined ? "Harga belum diisi" : formatRp(previewLine.netAmount)}</p>
                      </div>
                    </div>
                    {product && line.unitId === "" && (
                      <p className="mt-2 text-[11px] text-amber-700">Satuan pengajuan lama tidak tersedia pada katalog aktif. Pilih satuan yang sesuai sebelum menyimpan.</p>
                    )}
                  </article>
                );
              })}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 p-4">
            <h3 className="mb-3 text-sm font-extrabold text-slate-800">Diskon & Pembayaran</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Diskon header">
                <input type="number" min="0" step="any" value={headerDiscount} onChange={(event) => setHeaderDiscount(event.target.value)} className={`${controlClass} font-mono-num`} />
              </Field>
              <Field label="Ongkir">
                <input type="number" min="0" step="any" value={freight} onChange={(event) => setFreight(event.target.value)} className={`${controlClass} font-mono-num`} />
              </Field>
              <Field label="Metode pembayaran">
                <select
                  value={paymentMethod}
                  onChange={(event) => {
                    const nextMethod = event.target.value as PurchasePaymentMethod;
                    setPaymentMethod(nextMethod);
                    if (nextMethod === "utang_supplier" && paymentMethod !== "utang_supplier") setPaidAmount("0");
                  }}
                  className={controlClass}
                >
                  <option value="tunai">Tunai</option>
                  <option value="transfer">Transfer</option>
                  <option value="qris">QRIS</option>
                  <option value="utang_supplier">Utang supplier</option>
                </select>
              </Field>
              <Field label="Jumlah dibayar" hint={paymentMethod === "utang_supplier" ? "Isi jumlah pembayaran sebagian atau 0." : "Pembayaran non-utang otomatis lunas sesuai total tagihan."}>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={paymentMethod === "utang_supplier" ? paidAmount : preview.complete ? String(preview.totalAmount) : ""}
                  disabled={paymentMethod !== "utang_supplier"}
                  onChange={(event) => setPaidAmount(event.target.value)}
                  className={`${controlClass} font-mono-num disabled:bg-slate-100`}
                />
              </Field>
              {paymentMethod === "utang_supplier" && (
                <Field label="Tanggal jatuh tempo" hint={preview.supplierDebt > 0 ? "Wajib jika masih ada sisa utang." : "Opsional jika tagihan lunas."}>
                  <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} className={controlClass} />
                </Field>
              )}
              <div className="grid grid-cols-2 gap-3 rounded-xl bg-emerald-50 px-3 py-2.5 sm:col-span-2 lg:col-span-1">
                <div><p className="text-[11px] text-slate-500">Total tagihan</p><p className="mt-1 font-mono-num text-sm font-extrabold text-[#0D3B1E]">{preview.complete ? formatRp(preview.totalAmount) : "Lengkapi harga"}</p></div>
                <div><p className="text-[11px] text-slate-500">Sisa utang</p><p className="mt-1 font-mono-num text-sm font-extrabold text-[#0D3B1E]">{preview.complete ? formatRp(preview.supplierDebt) : "—"}</p></div>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <h3 className="text-sm font-extrabold text-slate-800">Ringkasan Preview</h3>
            <div className="mt-3 grid gap-x-6 gap-y-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div><p className="text-slate-500">Subtotal kotor</p><p className="mt-1 font-mono-num text-sm font-bold text-slate-800">{preview.complete ? formatRp(preview.grossSubtotal) : "Lengkapi harga"}</p></div>
              <div><p className="text-slate-500">Total diskon item</p><p className="mt-1 font-mono-num text-sm font-bold text-slate-800">{preview.complete ? formatRp(preview.itemDiscountTotal) : "Lengkapi harga"}</p></div>
              <div><p className="text-slate-500">Diskon header</p><p className="mt-1 font-mono-num text-sm font-bold text-slate-800">{preview.complete ? formatRp(preview.headerDiscount) : "Lengkapi harga"}</p></div>
              <div><p className="text-slate-500">Nilai bersih item</p><p className="mt-1 font-mono-num text-sm font-bold text-slate-800">{preview.complete ? formatRp(preview.netItemTotal) : "Lengkapi harga"}</p></div>
              <div><p className="text-slate-500">Ongkir</p><p className="mt-1 font-mono-num text-sm font-bold text-slate-800">{preview.complete ? formatRp(preview.freight) : "Lengkapi harga"}</p></div>
              <div><p className="text-slate-500">Total tagihan</p><p className="mt-1 font-mono-num text-sm font-extrabold text-[#0D3B1E]">{preview.complete ? formatRp(preview.totalAmount) : "Lengkapi harga"}</p></div>
              <div><p className="text-slate-500">Dibayar</p><p className="mt-1 font-mono-num text-sm font-bold text-slate-800">{preview.complete ? formatRp(paymentMethod === "utang_supplier" ? Number(paidAmount || 0) : preview.totalAmount) : "Lengkapi harga"}</p></div>
              <div><p className="text-slate-500">Sisa utang</p><p className="mt-1 font-mono-num text-sm font-extrabold text-[#0D3B1E]">{preview.complete ? formatRp(preview.supplierDebt) : "—"}</p></div>
            </div>
          </section>

          <Field label="Catatan (opsional)">
            <textarea maxLength={1000} rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} className={`${controlClass} resize-y py-2.5`} />
          </Field>
          {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">{error}</p>}
          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:flex-wrap sm:justify-end">
            <button type="button" disabled={busy} onClick={onClose} className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-600 disabled:opacity-50">Kembali</button>
            <button type="submit" disabled={busy || loading || lines.length === 0} className="min-h-11 rounded-xl border border-[#14532D]/30 px-4 text-sm font-bold text-[#14532D] disabled:opacity-50">{busy ? "Menyimpan..." : initialDetail ? "Simpan Perubahan" : "Simpan Pengajuan"}</button>
            <button
              type="button"
              disabled={busy || loading || !preview.complete || lines.length === 0}
              onClick={() => {
                if (!validateAndBuildPayload()) return;
                setConfirmingApprove(true);
              }}
              className="min-h-11 rounded-xl bg-[#14532D] px-4 text-sm font-bold text-white disabled:opacity-50"
            >
              Simpan & Setujui
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
}

function SupplierManager({ onSaved }: { onSaved: (supplier: OwnerSupplier) => Promise<void> }) {
  const [suppliers, setSuppliers] = useState<OwnerSupplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<OwnerSupplier | "new" | null>(null);
  const [busySupplierId, setBusySupplierId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState({ name: "", phone: "", address: "" });

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch<{ suppliers: OwnerSupplier[] }>("/api/suppliers?include_inactive=1");
      setSuppliers(response.suppliers);
    } catch (loadError) {
      setError(errorText(loadError, "Gagal memuat supplier."));
      setSuppliers([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSuppliers();
  }, [loadSuppliers]);

  function openEditor(supplier: OwnerSupplier | "new") {
    setEditor(supplier);
    setFormError("");
    setForm(supplier === "new"
      ? { name: "", phone: "", address: "" }
      : { name: supplier.name, phone: supplier.phone, address: supplier.address });
  }

  async function saveSupplier(event: FormEvent) {
    event.preventDefault();
    const name = form.name.trim();
    if (!name || name.length > 160 || form.phone.trim().length > 80 || form.address.trim().length > 500) {
      setFormError("Nama wajib diisi; panjang nama, telepon, atau alamat melebihi batas.");
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const response = editor === "new"
        ? await apiFetch<{ supplier: OwnerSupplier }>("/api/suppliers", {
            method: "POST",
            body: JSON.stringify({ name, phone: form.phone.trim(), address: form.address.trim() }),
          })
        : await apiFetch<{ supplier: OwnerSupplier }>(`/api/suppliers/${editor!.id}`, {
            method: "PUT",
            body: JSON.stringify({ name, phone: form.phone.trim(), address: form.address.trim() }),
          });
      setSuppliers((previous) => {
        const remaining = previous.filter((item) => item.id !== response.supplier.id);
        return [...remaining, response.supplier].sort((a, b) => a.name.localeCompare(b.name, "id"));
      });
      await onSaved(response.supplier);
      setEditor(null);
    } catch (saveError) {
      setFormError(errorText(saveError, "Gagal menyimpan supplier."));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(supplier: OwnerSupplier) {
    const nextActive = supplier.is_active === 1 ? 0 : 1;
    const prompt = nextActive
      ? `Aktifkan kembali supplier "${supplier.name}"?`
      : `Nonaktifkan supplier "${supplier.name}"? Supplier dengan utang tidak dapat dihapus.`;
    if (!window.confirm(prompt)) return;
    setBusySupplierId(supplier.id);
    setError("");
    try {
      const response = await apiFetch<{ supplier: OwnerSupplier }>(`/api/suppliers/${supplier.id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: supplier.name,
          phone: supplier.phone,
          address: supplier.address,
          is_active: nextActive,
        }),
      });
      setSuppliers((previous) =>
        previous.map((item) => item.id === supplier.id ? response.supplier : item)
      );
      await onSaved(response.supplier);
    } catch (toggleError) {
      setError(errorText(toggleError, "Gagal memperbarui status supplier."));
    } finally {
      setBusySupplierId(null);
    }
  }

  return (
    <section>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-extrabold text-[#0D3B1E]">Supplier</h2>
          <p className="mt-1 text-xs text-slate-500">Daftar supplier, status, dan saldo utang hanya untuk owner normal.</p>
        </div>
        <button
          type="button"
          onClick={() => openEditor("new")}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#14532D] px-4 text-sm font-bold text-white"
        >
          <Plus className="h-4 w-4" /> Tambah Supplier
        </button>
      </div>
      {error && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
          <span>{error}</span>
          <button type="button" onClick={() => void loadSuppliers()} className="min-h-9 rounded-lg border border-red-200 bg-white px-3 text-xs font-bold">Coba lagi</button>
        </div>
      )}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((item) => <div key={item} className="h-20 animate-pulse rounded-2xl bg-slate-200/70" />)}
        </div>
      ) : suppliers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          Belum ada supplier. Tambahkan supplier agar pembayaran dengan utang dapat ditautkan dengan benar.
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {suppliers.map((supplier) => (
            <article key={supplier.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-sm font-extrabold text-slate-800">{supplier.name}</h3>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${supplier.is_active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                      {supplier.is_active ? "Aktif" : "Nonaktif"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{supplier.phone || "Tanpa telepon"}{supplier.address ? ` · ${supplier.address}` : ""}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[11px] text-slate-500">Total utang</p>
                  <p className="mt-1 font-mono-num text-sm font-extrabold text-[#0D3B1E]">{formatRp(supplier.total_debt)}</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                <button type="button" onClick={() => openEditor(supplier)} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-700">Edit</button>
                <button
                  type="button"
                  disabled={busySupplierId === supplier.id}
                  onClick={() => void toggleActive(supplier)}
                  className={`min-h-10 rounded-lg px-3 text-xs font-bold disabled:opacity-50 ${supplier.is_active ? "border border-amber-200 bg-amber-50 text-amber-800" : "border border-emerald-200 bg-emerald-50 text-emerald-800"}`}
                >
                  {busySupplierId === supplier.id ? "Menyimpan..." : supplier.is_active ? "Nonaktifkan" : "Aktifkan"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {editor !== null && (
        <ModalShell
          title={editor === "new" ? "Tambah Supplier" : "Edit Supplier"}
          onClose={() => !saving && setEditor(null)}
          size="max-w-lg"
        >
          <form onSubmit={saveSupplier} className="space-y-4">
            <Field label="Nama supplier">
              <input required maxLength={160} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className={controlClass} />
            </Field>
            <Field label="Telepon (opsional)">
              <input maxLength={80} value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} className={controlClass} />
            </Field>
            <Field label="Alamat (opsional)">
              <textarea maxLength={500} rows={3} value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} className={`${controlClass} resize-y py-2.5`} />
            </Field>
            {formError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{formError}</p>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" disabled={saving} onClick={() => setEditor(null)} className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-600 disabled:opacity-50">Kembali</button>
              <button type="submit" disabled={saving} className="min-h-11 rounded-xl bg-[#14532D] px-4 text-sm font-bold text-white disabled:opacity-50">{saving ? "Menyimpan..." : "Simpan Supplier"}</button>
            </div>
          </form>
        </ModalShell>
      )}
    </section>
  );
}

function PurchaseCard({
  purchase,
  ownerNormal,
  onOpen,
}: {
  purchase: PurchaseListRow;
  ownerNormal: boolean;
  onOpen: () => void;
}) {
  const ownerPurchase = ownerNormal ? purchase as OwnerPurchaseSummary : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition hover:border-[#14532D]/40 hover:shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono-num text-sm font-extrabold text-[#0D3B1E]">{purchase.purchase_code}</span>
            <StatusBadge status={purchase.status} />
          </div>
          <p className="mt-2 truncate text-sm font-bold text-slate-800">
            {purchase.supplier_name || "Tanpa supplier"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Pengaju: {purchase.requested_by_name} (@{purchase.requested_by_username})
          </p>
        </div>
        <div className="text-left text-xs text-slate-500 sm:text-right">
          <p className="font-semibold text-slate-700">{purchase.branch_name}</p>
          <p className="mt-1">{formatDateTimeWib(purchase.created_at)}</p>
        </div>
      </div>
      {ownerPurchase && (
        <div className="mt-4 grid gap-2 border-t border-slate-100 pt-3 text-xs sm:grid-cols-3">
          <p><span className="text-slate-500">Total tagihan</span><strong className="ml-2 font-mono-num text-slate-800">{moneyOrDash(ownerPurchase.total_amount)}</strong></p>
          <p><span className="text-slate-500">Pembayaran</span><strong className="ml-2 text-slate-800">{ownerPurchase.payment_status || "Belum diisi"}</strong></p>
          <p><span className="text-slate-500">Sisa utang</span><strong className="ml-2 font-mono-num text-slate-800">{moneyOrDash(ownerPurchase.supplier_debt)}</strong></p>
        </div>
      )}
    </button>
  );
}

function PurchaseCommonDetails({
  purchase,
  items,
}: {
  purchase: OwnerPurchaseSummary | SubmitterPurchaseSummary;
  items: OwnerPurchaseItem[] | SubmitterPurchaseItem[];
}) {
  return (
    <>
      <div className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-3">
        <div><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Status</p><div className="mt-1.5"><StatusBadge status={purchase.status} /></div></div>
        <div><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Cabang</p><p className="mt-1 text-sm font-bold text-slate-800">{purchase.branch_name}</p></div>
        <div><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Supplier</p><p className="mt-1 text-sm font-bold text-slate-800">{purchase.supplier_name || "Tanpa supplier"}</p></div>
        <div><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Pengaju</p><p className="mt-1 text-sm font-bold text-slate-800">{purchase.requested_by_name} <span className="font-normal text-slate-500">(@{purchase.requested_by_username})</span></p></div>
        <div><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Tanggal pengajuan</p><p className="mt-1 text-sm text-slate-800">{formatDateTimeWib(purchase.created_at)}</p></div>
        {purchase.reviewed_at && (
          <div><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Ditinjau</p><p className="mt-1 text-sm text-slate-800">{purchase.reviewer_name || "Owner"} · {formatDateTimeWib(purchase.reviewed_at)}</p></div>
        )}
      </div>

      <section className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-slate-800">Item Pembelian</h3>
          <span className="text-xs text-slate-500">{items.length} item</span>
        </div>
        <div className="space-y-2">
          {items.map((item) => (
            <article key={item.id} className="rounded-xl border border-slate-200 p-3 sm:p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-800">{item.product_name}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {formatQty(item.qty)} {item.unit_name} × {formatQty(item.conversion_qty)} konversi · {formatQty(item.base_qty)} satuan dasar
                  </p>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      {purchase.notes && (
        <section className="mt-4 rounded-xl border border-slate-200 p-3.5">
          <h3 className="text-xs font-bold text-slate-600">Catatan</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{purchase.notes}</p>
        </section>
      )}
      {purchase.status === "rejected" && purchase.rejection_reason && (
        <section className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3.5">
          <h3 className="text-xs font-bold text-red-700">Alasan penolakan</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm text-red-800">{purchase.rejection_reason}</p>
        </section>
      )}
    </>
  );
}

function SubmitterPurchaseDetails({
  detail,
  canCancel,
  onCancel,
  busy,
}: {
  detail: SubmitterPurchaseDetail;
  canCancel: boolean;
  onCancel: () => void;
  busy: boolean;
}) {
  const { purchase, items } = detail;
  return (
    <div>
      <PurchaseCommonDetails purchase={purchase} items={items} />
      {canCancel && (
        <div className="mt-5 flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
          <p className="mr-auto self-center text-xs leading-relaxed text-slate-500">
            Jika ada kesalahan, batalkan pengajuan lalu buat pengajuan baru.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Batalkan Pengajuan
          </button>
        </div>
      )}
    </div>
  );
}

function OwnerPurchaseDetails({
  detail,
  onEdit,
  onApprove,
  onReject,
  onCancel,
  canApprove,
  busy,
}: {
  detail: OwnerPurchaseDetail;
  onEdit: () => void;
  onApprove: () => void;
  onReject: () => void;
  onCancel: () => void;
  canApprove: boolean;
  busy: boolean;
}) {
  const { purchase, items } = detail;
  const pending = purchase.status === "pending";
  const completePrices = items.every((item) => item.unit_purchase_price !== null);
  return (
    <div>
      <PurchaseCommonDetails purchase={purchase} items={items} />

      <section className="mt-5 rounded-2xl border border-[#14532D]/15 bg-emerald-50/40 p-4">
        <h3 className="mb-3 text-sm font-extrabold text-[#0D3B1E]">Rincian Harga & Pembayaran</h3>
        <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <MoneyRow label="Subtotal kotor" value={purchase.gross_subtotal} />
          <MoneyRow label="Total diskon item" value={purchase.item_discount_total} />
          <MoneyRow label="Diskon header" value={purchase.header_discount} />
          <MoneyRow label="Total bersih item" value={purchase.net_item_total} strong />
          <MoneyRow label="Ongkir" value={purchase.freight} />
          <MoneyRow label="Total tagihan" value={purchase.total_amount} strong />
          <MoneyRow label="Dibayar" value={purchase.paid_amount} />
          <MoneyRow label="Sisa utang" value={purchase.supplier_debt} />
          <div><p className="text-xs text-slate-500">Metode pembayaran</p><p className="mt-1 text-sm font-semibold text-slate-800">{purchase.payment_method || "Belum diisi"}</p></div>
          <div><p className="text-xs text-slate-500">Status pembayaran</p><p className="mt-1 text-sm font-semibold capitalize text-slate-800">{purchase.payment_status || "Belum diisi"}</p></div>
          <div><p className="text-xs text-slate-500">Jatuh tempo</p><p className="mt-1 text-sm text-slate-800">{purchase.due_date || "—"}</p></div>
        </div>
      </section>

      <section className="mt-4">
        <h3 className="mb-2 text-sm font-extrabold text-slate-800">Rincian per Item</h3>
        <div className="space-y-2">
          {items.map((item) => (
            <article key={item.id} className="rounded-xl border border-slate-200 p-3 sm:p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-slate-800">{item.product_name}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {formatQty(item.qty)} {item.unit_name} · {formatQty(item.base_qty)} satuan dasar
                  </p>
                </div>
                <div className="text-left text-xs sm:text-right">
                  <p className="font-mono-num font-bold text-slate-800">{moneyOrDash(item.net_amount)}</p>
                  <p className="mt-1 text-slate-500">Bersih per satuan dasar: {moneyOrDash(item.net_cost_per_base)}</p>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 text-xs sm:grid-cols-4">
                <MoneyRow label="Harga beli/satuan" value={item.unit_purchase_price} />
                <MoneyRow label="Diskon item" value={item.item_discount} />
                <MoneyRow label="Alokasi diskon header" value={item.header_discount_allocation} />
                <MoneyRow label="Bersih item" value={item.net_amount} />
              </div>
            </article>
          ))}
        </div>
      </section>

      {pending && !completePrices && (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-800">
          Harga item belum lengkap. Isi harga untuk setiap item sebelum menyetujui. Harga 0 dapat digunakan untuk barang bonus.
        </p>
      )}
      {pending && (
        <div className="mt-5 flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:flex-wrap sm:justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-600 disabled:opacity-50"
          >
            Batalkan
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onReject}
            className="min-h-11 rounded-xl border border-red-200 bg-red-50 px-4 text-sm font-bold text-red-700 disabled:opacity-50"
          >
            Tolak
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onEdit}
            className="min-h-11 rounded-xl border border-[#14532D]/30 px-4 text-sm font-bold text-[#14532D] disabled:opacity-50"
          >
            Isi Harga / Edit
          </button>
          <button
            type="button"
            disabled={busy || !canApprove}
            onClick={onApprove}
            title={!canApprove ? "Lengkapi harga dan pembayaran sebelum approve." : undefined}
            className="min-h-11 rounded-xl bg-[#14532D] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            Setujui
          </button>
        </div>
      )}
    </div>
  );
}

function MoneyRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: number | null;
  strong?: boolean;
}) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`mt-1 font-mono-num text-sm ${strong ? "font-extrabold text-[#0D3B1E]" : "font-semibold text-slate-800"}`}>
        {moneyOrDash(value)}
      </p>
    </div>
  );
}

function ConfirmPurchaseAction({
  title,
  description,
  purchase,
  items,
  onCancel,
  onConfirm,
  busy,
  confirmLabel,
  destructive = false,
}: {
  title: string;
  description: string;
  purchase: OwnerPurchaseSummary | SubmitterPurchaseSummary;
  items: OwnerPurchaseItem[] | SubmitterPurchaseItem[];
  onCancel: () => void;
  onConfirm: () => void;
  busy: boolean;
  confirmLabel: string;
  destructive?: boolean;
}) {
  const ownerPurchase = "total_amount" in purchase ? purchase : null;
  const totalBaseQty = items.reduce((total, item) => total + item.base_qty, 0);
  return (
    <ModalShell title={title} subtitle={purchase.purchase_code} onClose={() => !busy && onCancel()} size="max-w-xl">
      <div className="space-y-4">
        <div className="grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">
          <div><p className="text-xs text-slate-500">Cabang</p><p className="mt-1 text-sm font-bold">{purchase.branch_name}</p></div>
          <div><p className="text-xs text-slate-500">Supplier</p><p className="mt-1 text-sm font-bold">{purchase.supplier_name || "Tanpa supplier"}</p></div>
          <div><p className="text-xs text-slate-500">Jumlah item</p><p className="mt-1 text-sm font-bold">{items.length} · {formatQty(totalBaseQty)} satuan dasar</p></div>
          {ownerPurchase && <>
            <div><p className="text-xs text-slate-500">Total bersih item</p><p className="mt-1 font-mono-num text-sm font-bold">{moneyOrDash(ownerPurchase.net_item_total)}</p></div>
            <div><p className="text-xs text-slate-500">Ongkir</p><p className="mt-1 font-mono-num text-sm font-bold">{moneyOrDash(ownerPurchase.freight)}</p></div>
            <div><p className="text-xs text-slate-500">Total tagihan</p><p className="mt-1 font-mono-num text-sm font-extrabold">{moneyOrDash(ownerPurchase.total_amount)}</p></div>
            <div><p className="text-xs text-slate-500">Dibayar / sisa utang</p><p className="mt-1 font-mono-num text-sm font-bold">{moneyOrDash(ownerPurchase.paid_amount)} / {moneyOrDash(ownerPurchase.supplier_debt)}</p></div>
          </>}
        </div>
        <p className="text-sm leading-relaxed text-slate-600">{description}</p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold text-slate-600 disabled:opacity-50"
          >
            Kembali
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-11 rounded-xl px-4 text-sm font-bold text-white disabled:opacity-50 ${
              destructive ? "bg-red-700 hover:bg-red-800" : "bg-[#14532D] hover:bg-[#0D3B1E]"
            }`}
          >
            {busy ? "Memproses..." : confirmLabel}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
