import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  LockKeyhole,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { ApiError, apiFetch, formatDateTimeWib, formatRp, getJakartaDateKey } from "../lib/api";
import {
  addPayrollAdjustment,
  createPayrollDraft,
  deletePayrollAdjustment,
  fetchPayroll,
  fetchPayrollPreview,
  fetchPayrolls,
  fetchSalaryProfiles,
  formatAdjustmentType,
  formatMoneyInput,
  formatPayrollPeriod,
  formatPayrollStatus,
  formatSalaryType,
  parseMoneyInput,
  payPayroll,
  recalculatePayroll,
  saveSalaryProfile,
} from "../lib/payroll";
import type {
  Branch,
  Payroll,
  PayrollAdjustmentType,
  PayrollComponents,
  PayrollPreview,
  PayrollSummary,
  PayrollStatus,
  SalaryProfileInput,
  SalaryProfileListItem,
  SalaryType,
  User,
} from "../types";

type PayrollTab = "period" | "profiles";

interface ProfileForm {
  salary_type: SalaryType;
  monthly_salary: string;
  daily_rate: string;
  shift_rate: string;
  meal_allowance_per_day: string;
  transport_allowance_per_day: string;
  denominator_branch_id: string;
  effective_from: string;
  is_active: boolean;
}

interface AdjustmentForm {
  adjustment_type: PayrollAdjustmentType;
  amount: string;
  reason: string;
}

function currentMonth(): string {
  return getJakartaDateKey().slice(0, 7);
}

function profileMoney(profile: SalaryProfileListItem): number | null {
  switch (profile.salary_type) {
    case "monthly":
      return profile.monthly_salary;
    case "daily":
      return profile.daily_rate;
    case "per_shift":
      return profile.shift_rate;
    default:
      return null;
  }
}

function profileRateText(profile: SalaryProfileListItem): string {
  const amount = profileMoney(profile);
  return amount === null ? "-" : formatRp(amount);
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function statusClass(status: PayrollStatus): string {
  return status === "paid"
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : "border-amber-200 bg-amber-50 text-amber-800";
}

function weightLabel(payroll: Pick<Payroll, "summary" | "profile">): string {
  return payroll.profile.salary_type === "per_shift"
    ? `${payroll.summary.total_weight} shift`
    : `${payroll.summary.total_weight} bobot`;
}

function ProfileState({
  profile,
}: {
  profile: SalaryProfileListItem;
}) {
  if (profile.id === null) {
    return (
      <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-800">
        Belum diatur
      </span>
    );
  }
  return (
    <span
      className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${
        profile.is_active === 1
          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
          : "border-slate-200 bg-slate-100 text-slate-600"
      }`}
    >
      {profile.is_active === 1 ? "Profil aktif" : "Profil nonaktif"}
    </span>
  );
}

function MoneyRow({
  label,
  amount,
  emphasize = false,
  signed = false,
}: {
  label: string;
  amount: number;
  emphasize?: boolean;
  signed?: boolean;
}) {
  const negative = signed && amount < 0;
  const displayed = signed
    ? `${amount > 0 ? "+" : amount < 0 ? "-" : ""}${formatRp(Math.abs(amount))}`
    : formatRp(amount);
  return (
    <div
      className={`flex items-center justify-between gap-3 border-b border-slate-100 py-2 last:border-b-0 ${
        emphasize ? "font-extrabold text-[#0D3B1E]" : "text-slate-700"
      }`}
    >
      <span className="text-xs">{label}</span>
      <span
        className={`shrink-0 text-right font-mono-num text-xs ${
          negative ? "text-rose-700" : ""
        }`}
      >
        {displayed}
      </span>
    </div>
  );
}

function SummaryCounts({ summary }: { summary: PayrollSummary }) {
  const counts = [
    ["Hadir", summary.status_counts.hadir],
    ["Terlambat", summary.status_counts.terlambat],
    ["Setengah hari", summary.status_counts.setengah_hari],
    ["Izin", summary.status_counts.izin],
    ["Sakit", summary.status_counts.sakit],
    ["Tidak hadir", summary.status_counts.tidak_hadir],
    ["Belum tercatat", summary.unrecorded_workdays],
    ["Libur mingguan", summary.libur_mingguan_terjadwal],
    ["Libur diliburkan", summary.libur_diliburkan],
    ["Kerja hari libur", summary.kerja_hari_libur],
  ] as const;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
      {counts.map(([label, count]) => (
        <div key={label} className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
          <p className="text-[10px] font-semibold text-slate-500">{label}</p>
          <p className="mt-1 font-mono-num text-sm font-extrabold text-slate-900">{count}</p>
        </div>
      ))}
    </div>
  );
}

function ComponentBreakdown({
  components,
  total,
}: {
  components: PayrollComponents;
  total: number;
}) {
  const subtotal =
    components.salary_base_rupiah +
    components.meal_allowance_rupiah +
    components.transport_allowance_rupiah +
    components.overtime_rupiah +
    components.bonus_rupiah -
    components.deductions_rupiah;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="text-xs font-extrabold text-slate-800">Rincian Komponen Gaji</h3>
      <div className="mt-2">
        <MoneyRow label="Gaji dasar (komponen rupiah)" amount={components.salary_base_rupiah} />
        <MoneyRow label="Uang makan" amount={components.meal_allowance_rupiah} />
        <MoneyRow label="Transport" amount={components.transport_allowance_rupiah} />
        <MoneyRow label="Lembur" amount={components.overtime_rupiah} />
        <MoneyRow label="Bonus" amount={components.bonus_rupiah} />
        <MoneyRow label="Potongan" amount={-components.deductions_rupiah} signed />
        <MoneyRow label="Subtotal komponen" amount={subtotal} emphasize />
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 py-2 text-slate-600">
          <span className="text-xs">Subtotal sebelum pembulatan</span>
          <span className="shrink-0 font-mono-num text-xs">
            Rp{components.total_before_rounding_exact.display_rupiah}
          </span>
        </div>
        <MoneyRow
          label="Penyesuaian pembulatan Rp100"
          amount={components.rounding_adjustment_rupiah}
          signed
        />
        <MoneyRow label="Total akhir" amount={total} emphasize />
      </div>
    </div>
  );
}

export function PayrollPage({
  branches,
  activeBranchId,
}: {
  branches: Branch[];
  activeBranchId: number;
}) {
  const [tab, setTab] = useState<PayrollTab>("period");
  const [profiles, setProfiles] = useState<SalaryProfileListItem[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [referenceLoading, setReferenceLoading] = useState(true);
  const [referenceError, setReferenceError] = useState("");

  const [period, setPeriod] = useState(currentMonth);
  const [filterUserId, setFilterUserId] = useState("");
  const [filterStatus, setFilterStatus] = useState<PayrollStatus | "all">("all");
  const [payrolls, setPayrolls] = useState<Payroll[]>([]);
  const [payrollsLoading, setPayrollsLoading] = useState(true);
  const [payrollsError, setPayrollsError] = useState("");
  const payrollListRequestId = useRef(0);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(
    null
  );

  const [previewUserId, setPreviewUserId] = useState("");
  const [previewPeriod, setPreviewPeriod] = useState(currentMonth);
  const [preview, setPreview] = useState<PayrollPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");

  const [profileTarget, setProfileTarget] = useState<SalaryProfileListItem | null>(null);
  const [profileForm, setProfileForm] = useState<ProfileForm | null>(null);
  const [profileError, setProfileError] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);

  const [detailId, setDetailId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Payroll | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailBusy, setDetailBusy] = useState(false);
  const [adjustmentForm, setAdjustmentForm] = useState<AdjustmentForm>({
    adjustment_type: "overtime",
    amount: "",
    reason: "",
  });
  const [adjustmentError, setAdjustmentError] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [paymentBranchId, setPaymentBranchId] = useState(String(activeBranchId));
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);
  const [paymentError, setPaymentError] = useState("");

  const loadProfiles = useCallback(async () => {
    setReferenceError("");
    try {
      setProfiles(await fetchSalaryProfiles());
    } catch (error) {
      setReferenceError(errorText(error, "Gagal memuat profil gaji."));
    }
  }, []);

  const loadUsers = useCallback(async () => {
    const response = await apiFetch<{ users: User[] }>("/api/auth/users");
    setUsers(response.users);
  }, []);

  const loadPayrollList = useCallback(
    async (overrides?: {
      period?: string;
      userId?: string;
      status?: PayrollStatus | "all";
    }) => {
      const requestId = ++payrollListRequestId.current;
      setPayrollsLoading(true);
      setPayrollsError("");
      try {
        const results = await fetchPayrolls({
          period: overrides?.period ?? period,
          userId: overrides?.userId ?? filterUserId,
          status: overrides?.status ?? filterStatus,
        });
        if (requestId === payrollListRequestId.current) setPayrolls(results);
        return results;
      } catch (error) {
        if (requestId === payrollListRequestId.current) {
          setPayrollsError(errorText(error, "Gagal memuat daftar payroll."));
          setPayrolls([]);
        }
        return [];
      } finally {
        if (requestId === payrollListRequestId.current) setPayrollsLoading(false);
      }
    },
    [period, filterUserId, filterStatus]
  );

  useEffect(() => {
    let active = true;
    setReferenceLoading(true);
    Promise.all([fetchSalaryProfiles(), apiFetch<{ users: User[] }>("/api/auth/users")])
      .then(([profilesResponse, usersResponse]) => {
        if (!active) return;
        setProfiles(profilesResponse);
        setUsers(usersResponse.users);
        setReferenceError("");
      })
      .catch((error: unknown) => {
        if (active) setReferenceError(errorText(error, "Gagal memuat data referensi gaji."));
      })
      .finally(() => {
        if (active) setReferenceLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void loadPayrollList();
  }, [loadPayrollList]);

  const summaryCards = useMemo(() => {
    const drafts = payrolls.filter((item) => item.status === "draft");
    const paid = payrolls.filter((item) => item.status === "paid");
    return [
      { label: "Jumlah draft", value: String(drafts.length), tone: "amber" },
      {
        label: "Total draft",
        value: formatRp(drafts.reduce((sum, item) => sum + item.total_rupiah, 0)),
        tone: "amber",
      },
      { label: "Jumlah dibayar", value: String(paid.length), tone: "green" },
      {
        label: "Total dibayar",
        value: formatRp(paid.reduce((sum, item) => sum + item.total_rupiah, 0)),
        tone: "green",
      },
    ];
  }, [payrolls]);

  const activeProfileForPreview = profiles.find(
    (profile) => String(profile.user_id) === previewUserId
  );

  function openProfileEditor(profile: SalaryProfileListItem) {
    setProfileTarget(profile);
    setProfileError("");
    setProfileForm({
      salary_type: profile.salary_type ?? "monthly",
      monthly_salary:
        profile.monthly_salary === null ? "" : formatMoneyInput(String(profile.monthly_salary)),
      daily_rate: profile.daily_rate === null ? "" : formatMoneyInput(String(profile.daily_rate)),
      shift_rate: profile.shift_rate === null ? "" : formatMoneyInput(String(profile.shift_rate)),
      meal_allowance_per_day: formatMoneyInput(
        String(profile.meal_allowance_per_day ?? 0)
      ),
      transport_allowance_per_day: formatMoneyInput(
        String(profile.transport_allowance_per_day ?? 0)
      ),
      denominator_branch_id: String(
        profile.denominator_branch_id ??
          profile.cashier_branch_id ??
          branches.find((branch) => branch.is_primary === 1)?.id ??
          ""
      ),
      effective_from: profile.effective_from ?? getJakartaDateKey(),
      is_active: profile.is_active !== 0,
    });
  }

  function closeProfileEditor() {
    if (profileSaving) return;
    setProfileTarget(null);
    setProfileForm(null);
    setProfileError("");
  }

  async function handleProfileSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profileTarget || !profileForm) return;
    setProfileError("");
    const monthly = parseMoneyInput(profileForm.monthly_salary);
    const daily = parseMoneyInput(profileForm.daily_rate);
    const shift = parseMoneyInput(profileForm.shift_rate);
    const meal = parseMoneyInput(profileForm.meal_allowance_per_day);
    const transport = parseMoneyInput(profileForm.transport_allowance_per_day);
    const rate =
      profileForm.salary_type === "monthly"
        ? monthly
        : profileForm.salary_type === "daily"
          ? daily
          : shift;
    if (rate === null || rate <= 0) {
      setProfileError("Tarif utama wajib diisi dengan nominal rupiah integer lebih dari Rp0.");
      return;
    }
    if (meal === null || transport === null || meal < 0 || transport < 0) {
      setProfileError("Tunjangan harus berupa nominal rupiah integer minimal Rp0.");
      return;
    }
    const denominator =
      profileForm.salary_type === "monthly" && profileForm.denominator_branch_id
        ? Number(profileForm.denominator_branch_id)
        : null;
    if (
      profileForm.salary_type === "monthly" &&
      (!Number.isSafeInteger(denominator) || (denominator ?? 0) <= 0)
    ) {
      setProfileError("Pilih cabang denominator untuk profil bulanan.");
      return;
    }
    const payload: SalaryProfileInput = {
      salary_type: profileForm.salary_type,
      monthly_salary: profileForm.salary_type === "monthly" ? monthly : null,
      daily_rate: profileForm.salary_type === "daily" ? daily : null,
      shift_rate: profileForm.salary_type === "per_shift" ? shift : null,
      meal_allowance_per_day: meal,
      transport_allowance_per_day: transport,
      denominator_branch_id: denominator,
      effective_from: profileForm.effective_from,
      is_active: profileForm.is_active,
    };
    setProfileSaving(true);
    try {
      await saveSalaryProfile(profileTarget.user_id, payload);
      await loadProfiles();
      await loadPayrollList();
      setFeedback({ kind: "success", text: `Profil gaji ${profileTarget.user_name} berhasil disimpan.` });
      setProfileTarget(null);
      setProfileForm(null);
    } catch (error) {
      setProfileError(errorText(error, "Gagal menyimpan profil gaji."));
    } finally {
      setProfileSaving(false);
    }
  }

  async function handlePreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPreview(null);
    setPreviewError("");
    const userId = Number(previewUserId);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      setPreviewError("Pilih kasir terlebih dahulu.");
      return;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(previewPeriod)) {
      setPreviewError("Pilih periode bulan yang valid.");
      return;
    }
    setPreviewLoading(true);
    try {
      setPreview(await fetchPayrollPreview(userId, previewPeriod));
    } catch (error) {
      setPreviewError(errorText(error, "Gagal memuat preview payroll."));
    } finally {
      setPreviewLoading(false);
    }
  }

  async function openPayrollDetail(payrollId: number) {
    setDetailId(payrollId);
    setDetail(null);
    setDetailError("");
    setDetailLoading(true);
    setAdjustmentError("");
    try {
      setDetail(await fetchPayroll(payrollId));
    } catch (error) {
      setDetailError(errorText(error, "Gagal memuat detail payroll."));
    } finally {
      setDetailLoading(false);
    }
  }

  function closePayrollDetail() {
    if (detailBusy) return;
    setDetailId(null);
    setDetail(null);
    setDetailError("");
    setAdjustmentError("");
    setPayOpen(false);
    setPaymentError("");
  }

  async function refreshPayrollDetail(payrollId = detailId) {
    if (payrollId === null) return;
    setDetailLoading(true);
    try {
      setDetail(await fetchPayroll(payrollId));
      setDetailError("");
      await loadPayrollList();
    } catch (error) {
      setDetailError(errorText(error, "Gagal memperbarui detail payroll."));
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleCreateDraft() {
    if (!preview) return;
    setFeedback(null);
    const listFilters = {
      period: preview.period,
      userId: String(preview.user.id),
      status: "all" as const,
    };
    try {
      const created = await createPayrollDraft(preview.user.id, preview.period);
      setPeriod(listFilters.period);
      setFilterUserId(listFilters.userId);
      setFilterStatus(listFilters.status);
      await loadPayrollList(listFilters);
      setPreview(null);
      await openPayrollDetail(created.id);
    } catch (error) {
      const message = errorText(error, "Gagal membuat draft payroll.");
      setFeedback({ kind: "error", text: message });
      if (error instanceof ApiError && error.status === 409) {
        setPeriod(listFilters.period);
        setFilterUserId(listFilters.userId);
        setFilterStatus(listFilters.status);
        const refreshedPayrolls = await loadPayrollList(listFilters);
        const existing = refreshedPayrolls.find(
          (item) => item.user_id === preview.user.id && item.period === preview.period
        );
        if (existing) await openPayrollDetail(existing.id);
      }
    }
  }

  async function handleRecalculate() {
    if (!detail || detail.status !== "draft") return;
    setDetailBusy(true);
    setAdjustmentError("");
    try {
      await recalculatePayroll(detail.id);
      await refreshPayrollDetail(detail.id);
      setFeedback({ kind: "success", text: "Draft dihitung ulang memakai data terbaru." });
    } catch (error) {
      setAdjustmentError(errorText(error, "Gagal menghitung ulang draft."));
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleAddAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || detail.status !== "draft") return;
    const amount = parseMoneyInput(adjustmentForm.amount);
    const reason = adjustmentForm.reason.trim();
    if (amount === null || amount <= 0) {
      setAdjustmentError("Nominal penyesuaian wajib berupa integer rupiah lebih dari Rp0.");
      return;
    }
    if (!reason) {
      setAdjustmentError("Alasan penyesuaian wajib diisi.");
      return;
    }
    setDetailBusy(true);
    setAdjustmentError("");
    try {
      await addPayrollAdjustment(detail.id, {
        adjustment_type: adjustmentForm.adjustment_type,
        amount_rupiah: amount,
        reason,
      });
      setAdjustmentForm({ adjustment_type: "overtime", amount: "", reason: "" });
      await refreshPayrollDetail(detail.id);
    } catch (error) {
      setAdjustmentError(errorText(error, "Gagal menambahkan penyesuaian."));
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleDeleteAdjustment(adjustmentId: number) {
    if (!detail || detail.status !== "draft") return;
    if (!window.confirm("Hapus penyesuaian ini dan hitung ulang total draft?")) return;
    setDetailBusy(true);
    setAdjustmentError("");
    try {
      await deletePayrollAdjustment(detail.id, adjustmentId);
      await refreshPayrollDetail(detail.id);
    } catch (error) {
      setAdjustmentError(errorText(error, "Gagal menghapus penyesuaian."));
    } finally {
      setDetailBusy(false);
    }
  }

  async function handlePay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || detail.status !== "draft") return;
    const branchId = Number(paymentBranchId);
    if (!Number.isSafeInteger(branchId) || branchId <= 0) {
      setPaymentError("Pilih cabang pencatatan pembayaran.");
      return;
    }
    if (!paymentConfirmed) {
      setPaymentError("Konfirmasi penguncian snapshot sebelum melanjutkan.");
      return;
    }
    setDetailBusy(true);
    setPaymentError("");
    try {
      await payPayroll(detail.id, branchId);
      setPayOpen(false);
      setPaymentConfirmed(false);
      await refreshPayrollDetail(detail.id);
      setFeedback({ kind: "success", text: "Payroll berhasil ditandai dibayar dan dikunci." });
    } catch (error) {
      setPaymentError(errorText(error, "Gagal menandai payroll dibayar."));
    } finally {
      setDetailBusy(false);
    }
  }

  const userNameById = useMemo(
    () => new Map(users.map((user) => [user.id, user.name || user.username])),
    [users]
  );
  const displayPayroll =
    detail?.status === "paid" && detail.snapshot
      ? {
          ...detail,
          profile: detail.snapshot.profile,
          summary: detail.snapshot.summary,
          components: detail.snapshot.components,
          total_rupiah: detail.snapshot.total_rupiah,
          is_provisional: detail.snapshot.is_provisional,
          adjustments: detail.adjustments,
        }
      : detail;
  const profileRows = useMemo(
    () => [...profiles].sort((a, b) => a.user_name.localeCompare(b.user_name, "id")),
    [profiles]
  );

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-lg font-extrabold text-[#0D3B1E] sm:text-xl">
            <Wallet className="h-5 w-5 shrink-0 text-[#14532D]" />
            Gaji
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Kelola profil, preview, draft, dan pembayaran gaji kasir.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void loadProfiles();
            void loadPayrollList();
          }}
          disabled={payrollsLoading || referenceLoading}
          className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${payrollsLoading ? "animate-spin" : ""}`} />
          Muat Ulang
        </button>
      </header>

      <div className="flex gap-2 border-b border-slate-200">
        {([
          ["period", "Periode Gaji"],
          ["profiles", "Profil Gaji"],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`min-h-[42px] border-b-2 px-4 text-xs font-bold ${
              tab === id
                ? "border-[#14532D] text-[#14532D]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold ${
            feedback.kind === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {feedback.kind === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="min-w-0 flex-1 break-words">{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="rounded p-0.5 opacity-70 hover:opacity-100"
            aria-label="Tutup pemberitahuan"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {referenceError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
          <span>{referenceError}</span>
          <button
            type="button"
            onClick={() => {
              void loadProfiles();
              void loadUsers().catch((error: unknown) =>
                setReferenceError(errorText(error, "Gagal memuat daftar pengguna."))
              );
            }}
            className="min-h-[36px] rounded-lg border border-red-200 bg-white px-3 text-[11px] font-bold"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {tab === "profiles" ? (
        <section className="space-y-3">
          <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-relaxed text-sky-900">
            Untuk gaji bulanan, denominator mengikuti jadwal cabang denominator yang dipilih,
            bukan gabungan cabang dan bukan cabang aktual kehadiran harian.
          </div>
          {referenceLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="h-24 animate-pulse rounded-2xl bg-slate-200/70" />
              ))}
            </div>
          ) : profileRows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center text-xs text-slate-500">
              Belum ada akun kasir untuk diatur.
            </div>
          ) : (
            <>
              <div className="space-y-2.5 xl:hidden">
                {profileRows.map((profile) => (
                  <article
                    key={profile.user_id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-extrabold text-slate-900">
                          {profile.user_name}
                        </p>
                        <p className="mt-0.5 break-all font-mono-num text-[11px] text-slate-500">
                          @{profile.username}
                        </p>
                      </div>
                      <ProfileState profile={profile} />
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                      <div>
                        <p className="text-slate-500">Akun</p>
                        <p className="font-bold text-slate-800">
                          {profile.user_is_active === 1 ? "Aktif" : "Nonaktif"}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Jenis / tarif utama</p>
                        <p className="font-bold text-slate-800">
                          {formatSalaryType(profile.salary_type)} · {profileRateText(profile)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Cabang utama</p>
                        <p className="break-words font-semibold text-slate-800">
                          {branches.find((branch) => branch.id === profile.cashier_branch_id)?.name ??
                            "-"}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Denominator</p>
                        <p className="break-words font-semibold text-slate-800">
                          {profile.salary_type === "monthly"
                            ? profile.denominator_branch_name ?? "-"
                            : "Tidak digunakan"}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Makan / transport</p>
                        <p className="font-mono-num font-semibold text-slate-800">
                          {formatRp(profile.meal_allowance_per_day ?? 0)} /{" "}
                          {formatRp(profile.transport_allowance_per_day ?? 0)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Berlaku sejak</p>
                        <p className="font-semibold text-slate-800">
                          {profile.effective_from ?? "-"}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openProfileEditor(profile)}
                      className="mt-3 min-h-[42px] w-full rounded-xl bg-[#14532D] px-4 text-xs font-bold text-white hover:bg-[#0D3B1E]"
                    >
                      {profile.id === null ? "Atur Profil" : "Edit Profil"}
                    </button>
                  </article>
                ))}
              </div>
              <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs xl:block">
                <table className="w-full min-w-[1050px] text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Kasir</th>
                      <th className="px-3 py-3">Akun</th>
                      <th className="px-3 py-3">Cabang utama</th>
                      <th className="px-3 py-3">Jenis / tarif</th>
                      <th className="px-3 py-3">Makan / transport</th>
                      <th className="px-3 py-3">Denominator</th>
                      <th className="px-3 py-3">Berlaku</th>
                      <th className="px-3 py-3">Profil</th>
                      <th className="px-4 py-3 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {profileRows.map((profile) => (
                      <tr key={profile.user_id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <p className="font-bold text-slate-900">{profile.user_name}</p>
                          <p className="mt-0.5 font-mono-num text-[10px] text-slate-500">
                            @{profile.username}
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          {profile.user_is_active === 1 ? "Aktif" : "Nonaktif"}
                        </td>
                        <td className="px-3 py-3">
                          {branches.find((branch) => branch.id === profile.cashier_branch_id)?.name ??
                            "-"}
                        </td>
                        <td className="px-3 py-3">
                          <p className="font-semibold text-slate-800">
                            {formatSalaryType(profile.salary_type)}
                          </p>
                          <p className="mt-0.5 font-mono-num text-slate-600">
                            {profileRateText(profile)}
                          </p>
                        </td>
                        <td className="px-3 py-3 font-mono-num">
                          {formatRp(profile.meal_allowance_per_day ?? 0)} /{" "}
                          {formatRp(profile.transport_allowance_per_day ?? 0)}
                        </td>
                        <td className="px-3 py-3">
                          {profile.salary_type === "monthly"
                            ? profile.denominator_branch_name ?? "-"
                            : "Tidak digunakan"}
                        </td>
                        <td className="px-3 py-3">{profile.effective_from ?? "-"}</td>
                        <td className="px-3 py-3">
                          <ProfileState profile={profile} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openProfileEditor(profile)}
                            className="min-h-[36px] rounded-lg border border-[#14532D]/20 px-3 text-[11px] font-bold text-[#14532D] hover:bg-[#14532D]/5"
                          >
                            {profile.id === null ? "Atur" : "Edit"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">Periode Gaji</h2>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Filter periode, kasir, dan status payroll.
                </p>
              </div>
              <div className="grid w-full gap-2 sm:w-auto sm:grid-cols-3">
                <label className="block space-y-1 text-[10px] font-semibold text-slate-600">
                  Bulan
                  <input
                    type="month"
                    value={period}
                    onChange={(event) => setPeriod(event.target.value)}
                    className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                  />
                </label>
                <label className="block space-y-1 text-[10px] font-semibold text-slate-600">
                  Kasir
                  <select
                    value={filterUserId}
                    onChange={(event) => setFilterUserId(event.target.value)}
                    className="min-h-[40px] w-full min-w-[160px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                  >
                    <option value="">Semua kasir</option>
                    {profiles.map((profile) => (
                      <option key={profile.user_id} value={profile.user_id}>
                        {profile.user_name} (@{profile.username})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-[10px] font-semibold text-slate-600">
                  Status
                  <select
                    value={filterStatus}
                    onChange={(event) =>
                      setFilterStatus(event.target.value as PayrollStatus | "all")
                    }
                    className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                  >
                    <option value="all">Semua</option>
                    <option value="draft">Draft</option>
                    <option value="paid">Dibayar</option>
                  </select>
                </label>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {summaryCards.map((card) => (
                <div
                  key={card.label}
                  className={`rounded-xl border px-3 py-3 ${
                    card.tone === "green"
                      ? "border-emerald-100 bg-emerald-50/70"
                      : "border-amber-100 bg-amber-50/70"
                  }`}
                >
                  <p className="text-[10px] font-semibold text-slate-500">{card.label}</p>
                  <p className="mt-1 break-words font-mono-num text-sm font-extrabold text-slate-900">
                    {card.value}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-[#14532D]/15 bg-gradient-to-br from-white to-emerald-50/50 p-4 shadow-2xs">
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-[#0D3B1E]">
              <CircleDollarSign className="h-4 w-4" />
              Preview dan Buat Draft
            </h2>
            <form onSubmit={handlePreview} className="mt-3 grid gap-2 sm:grid-cols-[1fr_180px_auto]">
              <label className="block space-y-1 text-[10px] font-semibold text-slate-600">
                Kasir
                <select
                  required
                  value={previewUserId}
                  onChange={(event) => {
                    setPreviewUserId(event.target.value);
                    setPreview(null);
                    setPreviewError("");
                  }}
                  className="min-h-[42px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                >
                  <option value="">Pilih kasir</option>
                  {profiles.map((profile) => (
                    <option key={profile.user_id} value={profile.user_id}>
                      {profile.user_name} (@{profile.username})
                      {profile.user_is_active !== 1 ? " · akun nonaktif" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1 text-[10px] font-semibold text-slate-600">
                Periode
                <input
                  type="month"
                  required
                  value={previewPeriod}
                  onChange={(event) => {
                    setPreviewPeriod(event.target.value);
                    setPreview(null);
                    setPreviewError("");
                  }}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                />
              </label>
              <button
                type="submit"
                disabled={previewLoading || referenceLoading}
                className="min-h-[42px] self-end rounded-xl border border-[#14532D]/20 bg-white px-4 text-xs font-bold text-[#14532D] hover:bg-emerald-50 disabled:opacity-50"
              >
                {previewLoading ? "Memuat..." : "Lihat Preview"}
              </button>
            </form>

            {activeProfileForPreview &&
              (activeProfileForPreview.id === null ||
                activeProfileForPreview.is_active !== 1) && (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] font-semibold leading-relaxed text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {activeProfileForPreview.id === null
                      ? "Kasir ini belum memiliki profil gaji."
                      : "Profil gaji kasir ini nonaktif."}{" "}
                    Aktifkan atau atur profil sebelum meminta preview.
                  </span>
                </div>
              )}
            {previewError && (
              <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-semibold text-red-700">
                {previewError}
              </div>
            )}

            {preview && (
              <div className="mt-4 space-y-4 border-t border-emerald-100 pt-4">
                {preview.provisional && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] font-semibold leading-relaxed text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      Preview sementara: periode belum selesai; hari wajib kerja mendatang belum
                      dihitung sebagai tidak hadir.
                    </span>
                  </div>
                )}
                {preview.summary.unrecorded_workdays > 0 && (
                  <div className="flex items-start gap-2 rounded-xl border border-orange-200 bg-orange-50 px-3 py-2.5 text-[11px] font-semibold leading-relaxed text-orange-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      Ada {preview.summary.unrecorded_workdays} hari wajib kerja yang sudah lewat
                      tanpa catatan absensi. Hari tersebut belum menambah bobot gaji.
                    </span>
                  </div>
                )}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words text-sm font-extrabold text-slate-900">
                      {preview.user.name}{" "}
                      <span className="font-mono-num text-xs font-semibold text-slate-500">
                        @{preview.user.username}
                      </span>
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      {formatPayrollPeriod(preview.period)} ·{" "}
                      {formatSalaryType(preview.profile.salary_type)}
                    </p>
                  </div>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[10px] font-bold text-emerald-800">
                    {preview.profile.salary_type === "per_shift"
                      ? `${preview.summary.total_weight} shift`
                      : `${preview.summary.total_weight} bobot`}
                  </span>
                </div>
                <div className="grid gap-3 lg:grid-cols-2">
                  <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
                    <h4 className="text-xs font-extrabold text-slate-800">Profil yang dipakai</h4>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                      <div>
                        <p className="text-slate-500">Jenis</p>
                        <p className="font-bold text-slate-800">
                          {formatSalaryType(preview.profile.salary_type)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Tarif utama</p>
                        <p className="font-mono-num font-bold text-slate-800">
                          {formatRp(
                            preview.profile.salary_type === "monthly"
                              ? preview.profile.monthly_salary ?? 0
                              : preview.profile.salary_type === "daily"
                                ? preview.profile.daily_rate ?? 0
                                : preview.profile.shift_rate ?? 0
                          )}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Cabang denominator / jadwal</p>
                        <p className="break-words font-semibold text-slate-800">
                          {preview.profile.denominator_branch_name ??
                            preview.profile.schedule_branch_name}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Denominator hari kerja</p>
                        <p className="font-mono-num font-bold text-slate-800">
                          {preview.summary.denominator_workdays ?? "Tidak digunakan"}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Uang makan / hari</p>
                        <p className="font-mono-num font-bold text-slate-800">
                          {formatRp(preview.profile.meal_allowance_per_day)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Transport / hari</p>
                        <p className="font-mono-num font-bold text-slate-800">
                          {formatRp(preview.profile.transport_allowance_per_day)}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <h4 className="mb-3 text-xs font-extrabold text-slate-800">
                        Ringkasan Absensi
                      </h4>
                      <SummaryCounts summary={preview.summary} />
                      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
                        <span>Libur di luar jadwal: {preview.summary.libur_di_luar_jadwal}</span>
                        <span>Hari tunjangan: {preview.summary.allowance_days}</span>
                        <span>Belum tiba: {preview.summary.future_required_workdays}</span>
                      </div>
                    </div>
                  </div>
                </div>
                <ComponentBreakdown components={preview.components} total={preview.total_rupiah} />
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-600"
                  >
                    Tutup Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateDraft()}
                    className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#14532D] px-4 text-xs font-bold text-white hover:bg-[#0D3B1E]"
                  >
                    <Save className="h-4 w-4" />
                    Buat Draft Payroll
                  </button>
                </div>
              </div>
            )}
          </div>

          {payrollsError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
              <span>{payrollsError}</span>
              <button
                type="button"
                onClick={() => void loadPayrollList()}
                className="min-h-[36px] rounded-lg border border-red-200 bg-white px-3 text-[11px] font-bold"
              >
                Coba Lagi
              </button>
            </div>
          )}
          {payrollsLoading && payrolls.length === 0 ? (
            <div className="space-y-2.5">
              {Array.from({ length: 3 }).map((_, index) => (
                <div key={index} className="h-24 animate-pulse rounded-2xl bg-slate-200/70" />
              ))}
            </div>
          ) : payrolls.length === 0 && !payrollsError ? (
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center">
              <CalendarDays className="h-7 w-7 text-slate-300" />
              <p className="text-sm font-bold text-slate-600">
                Belum ada payroll untuk {formatPayrollPeriod(period)}
              </p>
              <p className="text-xs text-slate-400">
                Lihat preview kasir di atas untuk membuat draft periode ini.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-2.5 lg:hidden">
                {payrolls.map((payroll) => (
                  <button
                    key={payroll.id}
                    type="button"
                    onClick={() => void openPayrollDetail(payroll.id)}
                    className="w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs hover:border-[#14532D]/40"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-extrabold text-slate-900">
                          {payroll.user_name}
                        </p>
                        <p className="mt-0.5 font-mono-num text-[10px] text-slate-500">
                          @{payroll.user_username} · {formatPayrollPeriod(payroll.period)}
                        </p>
                      </div>
                      <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusClass(payroll.status)}`}>
                        {formatPayrollStatus(payroll.status)}
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap items-end justify-between gap-2">
                      <div>
                        <p className="text-[10px] text-slate-500">
                          {formatSalaryType(payroll.profile.salary_type)} · {weightLabel(payroll)}
                        </p>
                        <p className="mt-1 font-mono-num text-sm font-extrabold text-[#0D3B1E]">
                          {formatRp(payroll.total_rupiah)}
                        </p>
                        {payroll.paid_at && (
                          <p className="mt-1 text-[10px] text-slate-500">
                            Dibayar {formatDateTimeWib(payroll.paid_at)}
                          </p>
                        )}
                      </div>
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    </div>
                  </button>
                ))}
              </div>
              <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs lg:block">
                <table className="w-full min-w-[900px] text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Periode</th>
                      <th className="px-3 py-3">Kasir</th>
                      <th className="px-3 py-3">Jenis gaji</th>
                      <th className="px-3 py-3">Bobot / shift</th>
                      <th className="px-3 py-3">Total</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="px-3 py-3">Dibayar pada</th>
                      <th className="px-4 py-3 text-right">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payrolls.map((payroll) => (
                      <tr key={payroll.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-semibold text-slate-800">
                          {formatPayrollPeriod(payroll.period)}
                        </td>
                        <td className="px-3 py-3">
                          <p className="font-bold text-slate-900">{payroll.user_name}</p>
                          <p className="font-mono-num text-[10px] text-slate-500">
                            @{payroll.user_username}
                          </p>
                        </td>
                        <td className="px-3 py-3">{formatSalaryType(payroll.profile.salary_type)}</td>
                        <td className="px-3 py-3 font-mono-num">{weightLabel(payroll)}</td>
                        <td className="px-3 py-3 font-mono-num font-bold text-slate-900">
                          {formatRp(payroll.total_rupiah)}
                        </td>
                        <td className="px-3 py-3">
                          <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusClass(payroll.status)}`}>
                            {formatPayrollStatus(payroll.status)}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-slate-600">
                          {payroll.paid_at ? formatDateTimeWib(payroll.paid_at) : "-"}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void openPayrollDetail(payroll.id)}
                            className="min-h-[36px] rounded-lg border border-[#14532D]/20 px-3 text-[11px] font-bold text-[#14532D] hover:bg-[#14532D]/5"
                          >
                            Detail
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {profileTarget && profileForm && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={closeProfileEditor}
        >
          <div
            className="max-h-[94dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-white p-4 shadow-2xl sm:rounded-2xl sm:p-5"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm font-extrabold text-[#0D3B1E]">
                  {profileTarget.id === null ? "Atur Profil Gaji" : "Edit Profil Gaji"}
                </h2>
                <p className="mt-1 break-words text-xs text-slate-500">
                  {profileTarget.user_name} · @{profileTarget.username}
                </p>
              </div>
              <button
                type="button"
                disabled={profileSaving}
                onClick={closeProfileEditor}
                aria-label="Tutup form profil"
                className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleProfileSave} className="mt-4 space-y-3">
              <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                Jenis gaji
                <select
                  value={profileForm.salary_type}
                  onChange={(event) =>
                    setProfileForm({
                      ...profileForm,
                      salary_type: event.target.value as SalaryType,
                    })
                  }
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                >
                  <option value="monthly">Bulanan</option>
                  <option value="daily">Harian</option>
                  <option value="per_shift">Per Shift</option>
                </select>
              </label>

              {profileForm.salary_type === "monthly" && (
                <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                  Gaji bulanan (Rp)
                  <input
                    required
                    inputMode="numeric"
                    value={profileForm.monthly_salary}
                    onChange={(event) =>
                      setProfileForm({
                        ...profileForm,
                        monthly_salary: formatMoneyInput(event.target.value),
                      })
                    }
                    placeholder="Contoh: 3.000.000"
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-right font-mono-num text-sm font-bold text-slate-800"
                  />
                </label>
              )}
              {profileForm.salary_type === "daily" && (
                <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                  Tarif harian (Rp)
                  <input
                    required
                    inputMode="numeric"
                    value={profileForm.daily_rate}
                    onChange={(event) =>
                      setProfileForm({
                        ...profileForm,
                        daily_rate: formatMoneyInput(event.target.value),
                      })
                    }
                    placeholder="Contoh: 125.000"
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-right font-mono-num text-sm font-bold text-slate-800"
                  />
                </label>
              )}
              {profileForm.salary_type === "per_shift" && (
                <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                  Tarif per shift (Rp)
                  <input
                    required
                    inputMode="numeric"
                    value={profileForm.shift_rate}
                    onChange={(event) =>
                      setProfileForm({
                        ...profileForm,
                        shift_rate: formatMoneyInput(event.target.value),
                      })
                    }
                    placeholder="Contoh: 100.000"
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-right font-mono-num text-sm font-bold text-slate-800"
                  />
                </label>
              )}

              {profileForm.salary_type === "monthly" && (
                <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                  Cabang denominator (wajib)
                  <select
                    required
                    value={profileForm.denominator_branch_id}
                    onChange={(event) =>
                      setProfileForm({
                        ...profileForm,
                        denominator_branch_id: event.target.value,
                      })
                    }
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                  >
                    <option value="">Pilih cabang denominator</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                        {branch.id === profileTarget.cashier_branch_id ? " · cabang utama" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                  Uang makan per hari (Rp)
                  <input
                    inputMode="numeric"
                    value={profileForm.meal_allowance_per_day}
                    onChange={(event) =>
                      setProfileForm({
                        ...profileForm,
                        meal_allowance_per_day: formatMoneyInput(event.target.value),
                      })
                    }
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-right font-mono-num text-sm font-bold text-slate-800"
                  />
                </label>
                <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                  Transport per hari (Rp)
                  <input
                    inputMode="numeric"
                    value={profileForm.transport_allowance_per_day}
                    onChange={(event) =>
                      setProfileForm({
                        ...profileForm,
                        transport_allowance_per_day: formatMoneyInput(event.target.value),
                      })
                    }
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-right font-mono-num text-sm font-bold text-slate-800"
                  />
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                  Tanggal berlaku
                  <input
                    required
                    type="date"
                    value={profileForm.effective_from}
                    onChange={(event) =>
                      setProfileForm({ ...profileForm, effective_from: event.target.value })
                    }
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                  />
                </label>
                <label className="flex min-h-[42px] items-center gap-2 self-end rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={profileForm.is_active}
                    onChange={(event) =>
                      setProfileForm({ ...profileForm, is_active: event.target.checked })
                    }
                    className="h-4 w-4 accent-[#14532D]"
                  />
                  Profil aktif
                </label>
              </div>
              {profileError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-semibold text-red-700">
                  {profileError}
                </div>
              )}
              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={profileSaving}
                  onClick={closeProfileEditor}
                  className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#14532D] px-4 text-xs font-bold text-white disabled:opacity-60"
                >
                  <Save className="h-4 w-4" />
                  {profileSaving ? "Menyimpan..." : "Simpan Profil"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {detailId !== null && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={closePayrollDetail}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Detail payroll"
            className="flex max-h-[96dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#14532D]">
                  Detail Payroll
                </p>
                <h2 className="mt-0.5 break-words text-base font-extrabold text-slate-900">
                  {detail ? detail.user_name : "Memuat detail..."}
                </h2>
                {detail && (
                  <p className="mt-0.5 break-words text-xs text-slate-500">
                    @{detail.user_username} · {formatPayrollPeriod(detail.period)}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {detail && (
                  <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusClass(detail.status)}`}>
                    {detail.status === "paid" && <LockKeyhole className="mr-1 inline h-3 w-3" />}
                    {detail.status === "paid" ? "Terkunci · Dibayar" : "Draft"}
                  </span>
                )}
                <button
                  type="button"
                  disabled={detailBusy}
                  onClick={closePayrollDetail}
                  aria-label="Tutup detail payroll"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4 sm:p-5">
              {detailLoading && !detail ? (
                <div className="space-y-3">
                  <div className="h-24 animate-pulse rounded-2xl bg-slate-200/70" />
                  <div className="h-40 animate-pulse rounded-2xl bg-slate-200/70" />
                </div>
              ) : detailError && !detail ? (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
                  {detailError}
                </div>
              ) : displayPayroll ? (
                <>
                  {displayPayroll.is_provisional && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] font-semibold text-amber-900">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      Payroll ini ditandai sementara karena periode belum selesai.
                    </div>
                  )}
                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                      <h3 className="text-xs font-extrabold text-slate-800">Profil yang dipakai</h3>
                      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                        <div>
                          <p className="text-slate-500">Jenis gaji</p>
                          <p className="font-bold text-slate-800">
                            {formatSalaryType(displayPayroll.profile.salary_type)}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Tanggal berlaku</p>
                          <p className="font-semibold text-slate-800">
                            {displayPayroll.profile.effective_from}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Tarif utama</p>
                          <p className="font-mono-num font-bold text-slate-800">
                            {formatRp(
                              displayPayroll.profile.salary_type === "monthly"
                                ? displayPayroll.profile.monthly_salary ?? 0
                                : displayPayroll.profile.salary_type === "daily"
                                  ? displayPayroll.profile.daily_rate ?? 0
                                  : displayPayroll.profile.shift_rate ?? 0
                            )}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Cabang denominator / jadwal</p>
                          <p className="break-words font-semibold text-slate-800">
                            {displayPayroll.profile.denominator_branch_name ??
                              displayPayroll.profile.schedule_branch_name ??
                              "-"}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Denominator hari kerja</p>
                          <p className="font-mono-num font-bold text-slate-800">
                            {displayPayroll.summary.denominator_workdays ?? "Tidak digunakan"}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Uang makan / transport per hari</p>
                          <p className="font-mono-num font-bold text-slate-800">
                            {formatRp(displayPayroll.profile.meal_allowance_per_day)} /{" "}
                            {formatRp(displayPayroll.profile.transport_allowance_per_day)}
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <h3 className="mb-3 text-xs font-extrabold text-slate-800">
                        Ringkasan Absensi · {weightLabel(displayPayroll)}
                      </h3>
                      <SummaryCounts summary={displayPayroll.summary} />
                      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
                        <span>Libur di luar jadwal: {displayPayroll.summary.libur_di_luar_jadwal}</span>
                        <span>Hari tunjangan: {displayPayroll.summary.allowance_days}</span>
                        <span>Belum tiba: {displayPayroll.summary.future_required_workdays}</span>
                      </div>
                    </div>
                  </div>

                  <ComponentBreakdown
                    components={displayPayroll.components}
                    total={displayPayroll.total_rupiah}
                  />

                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-extrabold text-slate-800">
                        Penyesuaian Manual
                      </h3>
                      {displayPayroll.status === "draft" && (
                        <p className="text-[10px] text-slate-500">
                          Hitung ulang memakai absensi, profil, dan jadwal terbaru; penyesuaian tetap.
                        </p>
                      )}
                    </div>
                    {displayPayroll.adjustments.length === 0 ? (
                      <p className="mt-3 rounded-xl bg-slate-50 px-3 py-3 text-xs text-slate-500">
                        Belum ada penyesuaian.
                      </p>
                    ) : (
                      <div className="mt-3 space-y-2">
                        {displayPayroll.adjustments.map((adjustment) => (
                          <div
                            key={adjustment.id}
                            className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 p-3"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-slate-800">
                                {formatAdjustmentType(adjustment.adjustment_type)}
                              </p>
                              <p className="mt-1 break-words text-[11px] text-slate-600">
                                {adjustment.reason}
                              </p>
                              <p className="mt-1 text-[10px] text-slate-400">
                                Oleh {userNameById.get(adjustment.created_by ?? 0) ??
                                  (adjustment.created_by ? `Pengguna #${adjustment.created_by}` : "-")}
                                {adjustment.created_at
                                  ? ` · ${formatDateTimeWib(adjustment.created_at)}`
                                  : ""}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span
                                className={`font-mono-num text-xs font-extrabold ${
                                  adjustment.adjustment_type === "deduction"
                                    ? "text-rose-700"
                                    : "text-emerald-700"
                                }`}
                              >
                                {adjustment.adjustment_type === "deduction" ? "-" : "+"}
                                {formatRp(adjustment.amount_rupiah)}
                              </span>
                              {displayPayroll.status === "draft" && (
                                <button
                                  type="button"
                                  disabled={detailBusy}
                                  onClick={() => void handleDeleteAdjustment(adjustment.id)}
                                  aria-label="Hapus penyesuaian"
                                  className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {displayPayroll.status === "draft" && (
                      <form
                        onSubmit={handleAddAdjustment}
                        className="mt-4 grid gap-2 border-t border-slate-100 pt-4 sm:grid-cols-[150px_180px_1fr_auto]"
                      >
                        <label className="block space-y-1 text-[10px] font-semibold text-slate-600">
                          Jenis
                          <select
                            value={adjustmentForm.adjustment_type}
                            onChange={(event) =>
                              setAdjustmentForm({
                                ...adjustmentForm,
                                adjustment_type: event.target.value as PayrollAdjustmentType,
                              })
                            }
                            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold"
                          >
                            <option value="overtime">Lembur</option>
                            <option value="bonus">Bonus</option>
                            <option value="deduction">Potongan</option>
                          </select>
                        </label>
                        <label className="block space-y-1 text-[10px] font-semibold text-slate-600">
                          Nominal (Rp)
                          <input
                            inputMode="numeric"
                            required
                            value={adjustmentForm.amount}
                            onChange={(event) =>
                              setAdjustmentForm({
                                ...adjustmentForm,
                                amount: formatMoneyInput(event.target.value),
                              })
                            }
                            className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-right font-mono-num text-xs font-bold"
                          />
                        </label>
                        <label className="block min-w-0 space-y-1 text-[10px] font-semibold text-slate-600">
                          Alasan (wajib)
                          <input
                            required
                            maxLength={500}
                            value={adjustmentForm.reason}
                            onChange={(event) =>
                              setAdjustmentForm({ ...adjustmentForm, reason: event.target.value })
                            }
                            placeholder="Contoh: lembur bongkar barang"
                            className="min-h-[40px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium"
                          />
                        </label>
                        <button
                          type="submit"
                          disabled={detailBusy}
                          className="inline-flex min-h-[40px] items-center justify-center gap-1.5 self-end rounded-xl bg-[#14532D] px-3 text-xs font-bold text-white disabled:opacity-50"
                        >
                          <Plus className="h-4 w-4" />
                          Tambah
                        </button>
                      </form>
                    )}
                    {adjustmentError && (
                      <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                        {adjustmentError}
                      </p>
                    )}
                  </div>

                  {displayPayroll.status === "paid" ? (
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
                      <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-900">
                        <BadgeCheck className="h-4 w-4" />
                        Snapshot pembayaran terkunci
                      </div>
                      <div className="mt-3 grid gap-2 text-[11px] sm:grid-cols-3">
                        <div>
                          <p className="text-emerald-800/70">Dibayar pada</p>
                          <p className="mt-0.5 font-semibold text-emerald-950">
                            {displayPayroll.paid_at
                              ? formatDateTimeWib(displayPayroll.paid_at)
                              : "-"}
                          </p>
                        </div>
                        <div>
                          <p className="text-emerald-800/70">Dibayar oleh</p>
                          <p className="mt-0.5 font-semibold text-emerald-950">
                            {userNameById.get(displayPayroll.paid_by ?? 0) ??
                              (displayPayroll.paid_by
                                ? `Pengguna #${displayPayroll.paid_by}`
                                : "-")}
                          </p>
                        </div>
                        <div>
                          <p className="text-emerald-800/70">Cabang pencatatan</p>
                          <p className="mt-0.5 font-semibold text-emerald-950">
                            {displayPayroll.payment_branch_name ?? "-"}
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-[11px] leading-relaxed text-amber-950">
                      Setelah dibayar, snapshot akan terkunci. Payroll tidak dapat diedit,
                      dihitung ulang, atau dihapus; sistem juga membuat pengeluaran kategori gaji.
                    </div>
                  )}
                </>
              ) : null}
            </div>

            {detail && (
              <footer className="flex flex-col-reverse gap-2 border-t border-slate-200 bg-white px-4 py-3 sm:flex-row sm:justify-end sm:px-5">
                <button
                  type="button"
                  disabled={detailBusy || detailLoading}
                  onClick={() => void refreshPayrollDetail(detail.id)}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-700 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${detailLoading ? "animate-spin" : ""}`} />
                  Refresh Detail
                </button>
                {detail.status === "draft" && (
                  <>
                    <button
                      type="button"
                      disabled={detailBusy || detailLoading}
                      onClick={() => void handleRecalculate()}
                      className="min-h-[42px] rounded-xl border border-[#14532D]/20 px-4 text-xs font-bold text-[#14532D] disabled:opacity-50"
                    >
                      Hitung Ulang Draft
                    </button>
                    <button
                      type="button"
                      disabled={detailBusy || detailLoading || branches.length === 0}
                      onClick={() => {
                        setPaymentBranchId(String(activeBranchId));
                        setPaymentConfirmed(false);
                        setPaymentError("");
                        setPayOpen(true);
                      }}
                      className="min-h-[42px] rounded-xl bg-[#14532D] px-4 text-xs font-bold text-white disabled:opacity-50"
                    >
                      Tandai Dibayar
                    </button>
                  </>
                )}
              </footer>
            )}
          </section>
        </div>
      )}

      {payOpen && detail?.status === "draft" && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/60 p-4 backdrop-blur-xs sm:items-center"
          onClick={() => !detailBusy && setPayOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Konfirmasi pembayaran payroll"
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-[#0D3B1E]">Konfirmasi Pembayaran</h2>
                <p className="mt-1 text-xs text-slate-500">
                  {detail.user_name} · {formatPayrollPeriod(detail.period)}
                </p>
              </div>
              <button
                type="button"
                disabled={detailBusy}
                onClick={() => setPayOpen(false)}
                aria-label="Tutup konfirmasi"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 rounded-xl border border-emerald-100 bg-emerald-50 p-3">
              <p className="text-[10px] font-semibold text-emerald-800">Total akhir</p>
              <p className="mt-1 font-mono-num text-xl font-extrabold text-emerald-950">
                {formatRp(detail.total_rupiah)}
              </p>
            </div>
            <form onSubmit={handlePay} className="mt-4 space-y-3">
              <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                Cabang pencatatan pembayaran
                <select
                  required
                  value={paymentBranchId}
                  onChange={(event) => setPaymentBranchId(event.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                >
                  <option value="">Pilih cabang</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] leading-relaxed text-amber-950">
                Setelah dibayar, snapshot terkunci dan tidak dapat diedit atau dihitung ulang.
                Sistem akan membuat pengeluaran kategori gaji di cabang pilihan.
              </div>
              <label className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 text-[11px] font-semibold leading-relaxed text-slate-700">
                <input
                  type="checkbox"
                  checked={paymentConfirmed}
                  onChange={(event) => setPaymentConfirmed(event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#14532D]"
                />
                Saya sudah memeriksa total dan memahami snapshot akan terkunci.
              </label>
              {paymentError && (
                <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                  {paymentError}
                </p>
              )}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={detailBusy}
                  onClick={() => setPayOpen(false)}
                  className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={detailBusy || !paymentConfirmed}
                  className="min-h-[42px] rounded-xl bg-[#14532D] px-4 text-xs font-bold text-white disabled:opacity-50"
                >
                  {detailBusy ? "Memproses..." : "Konfirmasi Dibayar"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
