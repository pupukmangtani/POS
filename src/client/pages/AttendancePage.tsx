import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  Edit3,
  FilterX,
  MapPin,
  RefreshCw,
  Save,
  Settings2,
  UserCheck,
  X,
} from "lucide-react";
import { apiFetch, formatDateTimeWib, getJakartaDateKey } from "../lib/api";
import {
  ATTENDANCE_STATUS_META,
  ATTENDANCE_STATUS_VALUES,
  WORK_DAY_BITS,
  attendanceFieldLabel,
  checkoutSourceLabel,
  endReasonLabel,
  formatAttendanceDate,
  formatAttendanceEditValue,
  formatDateKeyRange,
  formatDurationMinutes,
  formatTimeWib,
  formatTimeWibOrLabel,
  isLockingAttendanceStatus,
  isoToWibLocalInput,
  sameInstant,
  wibLocalInputToIso,
} from "../lib/attendance";
import type {
  AttendanceDayDetail,
  AttendanceDay,
  AttendanceReportDay,
  AttendanceStatus,
  AttendanceSummary,
  BranchWorkSettingsItem,
  User,
} from "../types";

type AttendanceTab = "reports" | "settings";
type RangePreset = "today" | "7d" | "month" | "custom";

interface SettingsDraft {
  work_start_time: string;
  work_end_time: string;
  late_tolerance_minutes: string;
  work_days_mask: number;
}

interface BranchSaveState {
  saving: boolean;
  kind?: "success" | "error";
  message?: string;
}

function monthStartFor(dateKey: string): string {
  return `${dateKey.slice(0, 7)}-01`;
}

function StatusBadge({ status }: { status: AttendanceStatus }) {
  const meta = ATTENDANCE_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

function DayBranchCell({
  day,
  className = "",
}: {
  day: AttendanceReportDay | AttendanceDayDetail["day"];
  className?: string;
}) {
  const names = (day.branches ?? [])
    .map((branch) => branch.branch_name)
    .filter((name): name is string => Boolean(name));
  if (names.length === 0) {
    if (day.first_branch_name) names.push(day.first_branch_name);
    if (day.last_branch_name && !names.includes(day.last_branch_name)) {
      names.push(day.last_branch_name);
    }
  }
  const unique = [...new Set(names)];
  if (unique.length === 0) {
    return <span className={className || "text-slate-400"}>-</span>;
  }
  if (unique.length === 1) {
    return (
      <span className={`${className || "text-slate-700"} break-words`}>
        {unique[0]}
      </span>
    );
  }
  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}>
      <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
        {unique.length} cabang
      </span>
      <span className="break-words text-[11px] text-slate-600">{unique.join(" · ")}</span>
    </span>
  );
}

function ReviewMarkers({ day }: { day: AttendanceDay }) {
  const estimated =
    day.checkout_source === "last_activity" || day.checkout_source === "midnight";
  if (day.needs_review !== 1 && !estimated) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {day.needs_review === 1 && (
        <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
          Perlu koreksi
        </span>
      )}
      {estimated && (
        <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
          Perkiraan
        </span>
      )}
    </span>
  );
}

function segmentDurationMinutes(startedAt: string, endedAt: string | null): number | null {
  if (!endedAt) return null;
  const diff = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(diff) || diff < 0) return 0;
  return Math.round(diff / 60000);
}

export function AttendancePage() {
  const [tab, setTab] = useState<AttendanceTab>("reports");

  // Reference data
  const [users, setUsers] = useState<User[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState("");
  const [settingsList, setSettingsList] = useState<BranchWorkSettingsItem[]>([]);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsLoadError, setSettingsLoadError] = useState("");
  const [drafts, setDrafts] = useState<Record<number, SettingsDraft>>({});
  const [branchSaveState, setBranchSaveState] = useState<Record<number, BranchSaveState>>({});

  // Reports
  const initialToday = useMemo(() => getJakartaDateKey(), []);
  const [preset, setPreset] = useState<RangePreset>("month");
  const [fromDate, setFromDate] = useState(monthStartFor(initialToday));
  const [toDate, setToDate] = useState(initialToday);
  const [filterUserId, setFilterUserId] = useState("");
  const [filterBranchId, setFilterBranchId] = useState("");
  const [filterStatus, setFilterStatus] = useState<"" | AttendanceStatus>("");
  const [days, setDays] = useState<AttendanceReportDay[]>([]);
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reportsError, setReportsError] = useState("");
  const [feedback, setFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  // Mark status modal
  const [markOpen, setMarkOpen] = useState(false);
  const [markUserId, setMarkUserId] = useState("");
  const [markDate, setMarkDate] = useState(getJakartaDateKey());
  const [markStatus, setMarkStatus] = useState<AttendanceStatus>("hadir");
  const [markReason, setMarkReason] = useState("");
  const [markError, setMarkError] = useState("");
  const [savingMark, setSavingMark] = useState(false);

  // Detail drawer
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detail, setDetail] = useState<AttendanceDayDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailFeedback, setDetailFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);
  const [corrStatus, setCorrStatus] = useState<AttendanceStatus>("hadir");
  const [corrCheckIn, setCorrCheckIn] = useState("");
  const [corrCheckOut, setCorrCheckOut] = useState("");
  const [corrNote, setCorrNote] = useState("");
  const [corrReason, setCorrReason] = useState("");
  const [savingCorrection, setSavingCorrection] = useState(false);

  function showFeedback(kind: "success" | "error", text: string) {
    setFeedback({ kind, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  }

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setUsersError("");
    try {
      const res = await apiFetch<{ users: User[] }>("/api/auth/users");
      setUsers(res.users);
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : "Gagal memuat daftar karyawan.");
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    setSettingsLoadError("");
    try {
      const res = await apiFetch<{ settings: BranchWorkSettingsItem[] }>(
        "/api/attendance/settings"
      );
      setSettingsList(res.settings);
      setDrafts(
        Object.fromEntries(
          res.settings.map((item) => [
            item.branch_id,
            {
              work_start_time: item.work_start_time,
              work_end_time: item.work_end_time,
              late_tolerance_minutes: String(item.late_tolerance_minutes),
              work_days_mask: item.work_days_mask,
            } satisfies SettingsDraft,
          ])
        )
      );
      setBranchSaveState({});
    } catch (err) {
      setSettingsLoadError(
        err instanceof Error ? err.message : "Gagal memuat pengaturan jam kerja."
      );
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
    void loadSettings();
  }, [loadUsers, loadSettings]);

  const kasirUsers = useMemo(
    () => users.filter((user) => user.role === "kasir"),
    [users]
  );
  const activeKasirUsers = useMemo(
    () => kasirUsers.filter((user) => user.is_active !== 0),
    [kasirUsers]
  );

  const loadReports = useCallback(async () => {
    if (!fromDate || !toDate) {
      setReportsError("Tanggal mulai dan tanggal akhir wajib diisi.");
      setDays([]);
      setSummary(null);
      setReportsLoading(false);
      return;
    }
    if (fromDate > toDate) {
      setReportsError("Tanggal mulai tidak boleh setelah tanggal akhir.");
      setDays([]);
      setSummary(null);
      setReportsLoading(false);
      return;
    }
    setReportsLoading(true);
    setReportsError("");
    try {
      const params = new URLSearchParams({ from: fromDate, to: toDate });
      if (filterUserId) params.set("user_id", filterUserId);
      if (filterBranchId) params.set("branch_id", filterBranchId);
      if (filterStatus) params.set("status", filterStatus);
      const res = await apiFetch<{
        range: { from: string; to: string };
        summary: AttendanceSummary;
        days: AttendanceReportDay[];
      }>(`/api/attendance/reports?${params.toString()}`);
      setDays(res.days);
      setSummary(res.summary);
    } catch (err) {
      setReportsError(
        err instanceof Error ? err.message : "Gagal memuat laporan kehadiran."
      );
      setDays([]);
      setSummary(null);
    } finally {
      setReportsLoading(false);
    }
  }, [fromDate, toDate, filterUserId, filterBranchId, filterStatus]);

  useEffect(() => {
    if (tab === "reports") {
      void loadReports();
    }
  }, [tab, loadReports]);

  function applyPreset(next: RangePreset) {
    const today = getJakartaDateKey();
    setPreset(next);
    if (next === "today") {
      setFromDate(today);
      setToDate(today);
    } else if (next === "7d") {
      const range = formatDateKeyRange(7, today);
      setFromDate(range.from);
      setToDate(range.to);
    } else {
      setFromDate(monthStartFor(today));
      setToDate(today);
    }
  }

  function resetFilters() {
    const today = getJakartaDateKey();
    setPreset("month");
    setFromDate(monthStartFor(today));
    setToDate(today);
    setFilterUserId("");
    setFilterBranchId("");
    setFilterStatus("");
  }

  const summaryCards = useMemo(() => {
    const perluKoreksi = days.filter((day) => day.needs_review === 1).length;
    return [
      {
        label: "Hadir",
        value: summary ? String(summary.hadir) : "–",
        dot: "bg-emerald-500",
      },
      {
        label: "Terlambat",
        value: summary ? String(summary.terlambat) : "–",
        dot: "bg-amber-500",
      },
      { label: "Izin", value: summary ? String(summary.izin) : "–", dot: "bg-sky-500" },
      { label: "Sakit", value: summary ? String(summary.sakit) : "–", dot: "bg-rose-500" },
      { label: "Libur", value: summary ? String(summary.libur) : "–", dot: "bg-slate-400" },
      {
        label: "Setengah Hari",
        value: summary ? String(summary.setengah_hari) : "–",
        dot: "bg-violet-500",
      },
      {
        label: "Tidak Hadir",
        value: summary ? String(summary.tidak_hadir) : "–",
        dot: "bg-red-500",
      },
      {
        label: "Total Durasi Kerja",
        value: summary ? formatDurationMinutes(summary.total_duration_minutes) : "–",
        dot: "bg-[#14532D]",
      },
      {
        label: "Perlu Koreksi",
        value: summary ? String(perluKoreksi) : "–",
        dot: "bg-[#E65C1C]",
      },
    ];
  }, [days, summary]);

  // ---------- Detail & correction ----------

  function populateCorrectionForm(day: AttendanceDay) {
    setCorrStatus(day.status);
    setCorrCheckIn(isoToWibLocalInput(day.check_in_at));
    setCorrCheckOut(isoToWibLocalInput(day.check_out_at));
    setCorrNote(day.note ?? "");
  }

  const loadDetail = useCallback(async (id: number) => {
    setDetailLoading(true);
    setDetailError("");
    try {
      const res = await apiFetch<AttendanceDayDetail>(`/api/attendance/days/${id}`);
      setDetail(res);
      populateCorrectionForm(res.day);
      return res;
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Gagal memuat detail kehadiran.");
      return null;
    } finally {
      setDetailLoading(false);
    }
  }, []);

  async function openDetail(id: number) {
    setDetailId(id);
    setDetail(null);
    setDetailError("");
    setDetailFeedback(null);
    setCorrReason("");
    await loadDetail(id);
  }

  function closeDetail() {
    if (savingCorrection) return;
    setDetailId(null);
    setDetail(null);
    setDetailError("");
    setDetailFeedback(null);
  }

  async function handleSaveCorrection(e: FormEvent) {
    e.preventDefault();
    if (!detail || detailId === null) return;
    const reason = corrReason.trim();
    if (!reason) {
      setDetailFeedback({ kind: "error", text: "Alasan koreksi wajib diisi." });
      return;
    }
    const checkInIso = corrCheckIn ? wibLocalInputToIso(corrCheckIn) : null;
    const checkOutIso = corrCheckOut ? wibLocalInputToIso(corrCheckOut) : null;
    if (corrCheckIn && !checkInIso) {
      setDetailFeedback({ kind: "error", text: "Format jam masuk tidak valid." });
      return;
    }
    if (corrCheckOut && !checkOutIso) {
      setDetailFeedback({ kind: "error", text: "Format jam keluar tidak valid." });
      return;
    }
    if (
      checkInIso &&
      checkOutIso &&
      new Date(checkOutIso).getTime() < new Date(checkInIso).getTime()
    ) {
      setDetailFeedback({ kind: "error", text: "Jam keluar tidak boleh sebelum jam masuk." });
      return;
    }

    const day = detail.day;
    const payload: Record<string, unknown> = { reason };
    if (corrStatus !== day.status) payload.status = corrStatus;
    if (!sameInstant(checkInIso, day.check_in_at)) payload.check_in_at = checkInIso;
    if (!sameInstant(checkOutIso, day.check_out_at)) payload.check_out_at = checkOutIso;
    if (corrNote !== (day.note ?? "")) payload.note = corrNote;

    if (
      payload.status === undefined &&
      payload.check_in_at === undefined &&
      payload.check_out_at === undefined &&
      payload.note === undefined
    ) {
      setDetailFeedback({
        kind: "error",
        text: "Tidak ada perubahan yang perlu dikoreksi.",
      });
      return;
    }

    setSavingCorrection(true);
    setDetailFeedback(null);
    try {
      await apiFetch(`/api/attendance/days/${detailId}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      await Promise.all([loadDetail(detailId), loadReports()]);
      setCorrReason("");
      setDetailFeedback({ kind: "success", text: "Koreksi kehadiran berhasil disimpan." });
      showFeedback("success", "Koreksi kehadiran berhasil disimpan.");
    } catch (err) {
      setDetailFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Gagal menyimpan koreksi kehadiran.",
      });
    } finally {
      setSavingCorrection(false);
    }
  }

  // ---------- Mark status ----------

  function openMarkModal() {
    setMarkUserId(filterUserId || "");
    setMarkDate(getJakartaDateKey());
    setMarkStatus("hadir");
    setMarkReason("");
    setMarkError("");
    setMarkOpen(true);
  }

  async function handleMarkSubmit(e: FormEvent) {
    e.preventDefault();
    if (!markUserId) {
      setMarkError("Pilih kasir terlebih dahulu.");
      return;
    }
    if (!markDate) {
      setMarkError("Tanggal wajib diisi.");
      return;
    }
    const reason = markReason.trim();
    if (!reason) {
      setMarkError("Alasan wajib diisi.");
      return;
    }
    setSavingMark(true);
    setMarkError("");
    try {
      await apiFetch("/api/attendance/status", {
        method: "PUT",
        body: JSON.stringify({
          user_id: Number(markUserId),
          work_date: markDate,
          status: markStatus,
          reason,
        }),
      });
      setMarkOpen(false);
      showFeedback(
        "success",
        `Status kehadiran ${ATTENDANCE_STATUS_META[markStatus].label} berhasil disimpan.`
      );
      await loadReports();
    } catch (err) {
      setMarkError(err instanceof Error ? err.message : "Gagal menyimpan status kehadiran.");
    } finally {
      setSavingMark(false);
    }
  }

  // ---------- Settings ----------

  function updateDraft(branchId: number, patch: Partial<SettingsDraft>) {
    setDrafts((prev) => {
      const current = prev[branchId];
      if (!current) return prev;
      return { ...prev, [branchId]: { ...current, ...patch } };
    });
    setBranchSaveState((prev) => {
      if (!prev[branchId]?.message && !prev[branchId]?.saving) return prev;
      return { ...prev, [branchId]: { saving: false } };
    });
  }

  function toggleWorkDay(branchId: number, bit: number) {
    const current = drafts[branchId];
    if (!current) return;
    updateDraft(branchId, { work_days_mask: current.work_days_mask ^ bit });
  }

  async function handleSaveBranch(e: FormEvent, branchId: number) {
    e.preventDefault();
    const draft = drafts[branchId];
    if (!draft) return;

    if (draft.work_days_mask < 1 || draft.work_days_mask > 127) {
      setBranchSaveState((prev) => ({
        ...prev,
        [branchId]: {
          saving: false,
          kind: "error",
          message: "Pilih minimal satu hari kerja.",
        },
      }));
      return;
    }
    if (!draft.work_start_time || !draft.work_end_time) {
      setBranchSaveState((prev) => ({
        ...prev,
        [branchId]: {
          saving: false,
          kind: "error",
          message: "Jam buka dan jam tutup wajib diisi.",
        },
      }));
      return;
    }
    if (draft.work_start_time >= draft.work_end_time) {
      setBranchSaveState((prev) => ({
        ...prev,
        [branchId]: {
          saving: false,
          kind: "error",
          message: "Jam mulai harus sebelum jam selesai.",
        },
      }));
      return;
    }
    if (!/^\d+$/.test(draft.late_tolerance_minutes.trim())) {
      setBranchSaveState((prev) => ({
        ...prev,
        [branchId]: {
          saving: false,
          kind: "error",
          message: "Toleransi harus bilangan bulat 0-180 menit.",
        },
      }));
      return;
    }
    const tolerance = Number(draft.late_tolerance_minutes);
    if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 180) {
      setBranchSaveState((prev) => ({
        ...prev,
        [branchId]: {
          saving: false,
          kind: "error",
          message: "Toleransi harus bilangan bulat 0-180 menit.",
        },
      }));
      return;
    }

    setBranchSaveState((prev) => ({ ...prev, [branchId]: { saving: true } }));
    try {
      const res = await apiFetch<{
        success: boolean;
        settings: BranchWorkSettingsItem;
      }>(`/api/attendance/settings/${branchId}`, {
        method: "PUT",
        body: JSON.stringify({
          work_start_time: draft.work_start_time,
          work_end_time: draft.work_end_time,
          late_tolerance_minutes: tolerance,
          work_days_mask: draft.work_days_mask,
        }),
      });
      const saved = res.settings;
      setSettingsList((prev) =>
        prev.map((item) =>
          item.branch_id === branchId
            ? {
                ...item,
                work_start_time: saved.work_start_time ?? draft.work_start_time,
                work_end_time: saved.work_end_time ?? draft.work_end_time,
                late_tolerance_minutes:
                  saved.late_tolerance_minutes ?? tolerance,
                work_days_mask: saved.work_days_mask ?? draft.work_days_mask,
                updated_by: saved.updated_by ?? item.updated_by,
                updated_at: saved.updated_at ?? new Date().toISOString(),
                updated_by_username:
                  saved.updated_by_username ?? item.updated_by_username,
              }
            : item
        )
      );
      setBranchSaveState((prev) => ({
        ...prev,
        [branchId]: {
          saving: false,
          kind: "success",
          message:
            "Pengaturan berhasil disimpan dan berlaku untuk absensi berikutnya.",
        },
      }));
    } catch (err) {
      setBranchSaveState((prev) => ({
        ...prev,
        [branchId]: {
          saving: false,
          kind: "error",
          message: err instanceof Error ? err.message : "Gagal menyimpan pengaturan cabang.",
        },
      }));
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-lg font-extrabold text-[#0D3B1E] sm:text-xl">
            <CalendarCheck className="h-5 w-5 shrink-0 text-[#14532D]" />
            Absensi
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Laporan kehadiran kasir, koreksi owner, penandaan status, dan pengaturan jam kerja
            cabang.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openMarkModal}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#14532D] px-3.5 text-xs font-bold text-white shadow-xs hover:bg-[#0D3B1E]"
          >
            <UserCheck className="h-4 w-4" />
            Tandai Status
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200 bg-white p-1 shadow-2xs sm:inline-grid sm:auto-cols-max sm:grid-flow-col">
        <button
          type="button"
          onClick={() => setTab("reports")}
          className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold transition ${
            tab === "reports"
              ? "bg-[#14532D] text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-50"
          }`}
        >
          <Clock className="h-4 w-4" />
          Laporan Kehadiran
        </button>
        <button
          type="button"
          onClick={() => setTab("settings")}
          className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold transition ${
            tab === "settings"
              ? "bg-[#14532D] text-white shadow-xs"
              : "text-slate-600 hover:bg-slate-50"
          }`}
        >
          <Settings2 className="h-4 w-4" />
          Pengaturan Jam Kerja
        </button>
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            feedback.kind === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {feedback.kind === "success" && (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span className="break-words">{feedback.text}</span>
        </div>
      )}

      {/* ---------------- Tab: Laporan Kehadiran ---------------- */}
      {tab === "reports" && (
        <div className="space-y-4">
          <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: "today" as const, label: "Hari Ini" },
                  { id: "7d" as const, label: "7 Hari" },
                  { id: "month" as const, label: "Bulan Ini" },
                ]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => applyPreset(item.id)}
                  className={`min-h-[38px] rounded-xl px-3 text-xs font-bold transition ${
                    preset === item.id
                      ? "bg-[#14532D] text-white"
                      : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                <FilterX className="h-3.5 w-3.5" />
                Reset Filter
              </button>
              <button
                type="button"
                onClick={() => void loadReports()}
                disabled={reportsLoading}
                className="ml-auto inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${reportsLoading ? "animate-spin" : ""}`} />
                Muat Ulang
              </button>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              <label className="space-y-1 text-[11px] font-semibold text-slate-600">
                Tanggal Dari
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setPreset("custom");
                  }}
                  className="min-h-[40px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 outline-none focus:border-[#14532D]"
                />
              </label>
              <label className="space-y-1 text-[11px] font-semibold text-slate-600">
                Tanggal Sampai
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setPreset("custom");
                  }}
                  className="min-h-[40px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 outline-none focus:border-[#14532D]"
                />
              </label>
              <label className="space-y-1 text-[11px] font-semibold text-slate-600">
                Kasir
                <select
                  value={filterUserId}
                  onChange={(e) => setFilterUserId(e.target.value)}
                  disabled={usersLoading}
                  className="min-h-[40px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 outline-none focus:border-[#14532D] disabled:bg-slate-50"
                >
                  <option value="">
                    {usersLoading ? "Memuat kasir..." : "Semua Kasir"}
                  </option>
                  {kasirUsers.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name} (@{user.username})
                      {user.is_active === 0 ? " — nonaktif" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-[11px] font-semibold text-slate-600">
                Cabang
                <select
                  value={filterBranchId}
                  onChange={(e) => setFilterBranchId(e.target.value)}
                  className="min-h-[40px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 outline-none focus:border-[#14532D]"
                >
                  <option value="">Semua Cabang</option>
                  {settingsList.map((item) => (
                    <option key={item.branch_id} value={item.branch_id}>
                      {item.branch_name}
                      {item.is_active === 0 ? " — nonaktif" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-[11px] font-semibold text-slate-600">
                Status
                <select
                  value={filterStatus}
                  onChange={(e) =>
                    setFilterStatus(e.target.value as "" | AttendanceStatus)
                  }
                  className="min-h-[40px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 outline-none focus:border-[#14532D]"
                >
                  <option value="">Semua Status</option>
                  {ATTENDANCE_STATUS_VALUES.map((status) => (
                    <option key={status} value={status}>
                      {ATTENDANCE_STATUS_META[status].label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {usersError && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-800">
                {usersError}
              </p>
            )}
          </section>

          <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
            {summaryCards.map((card) => (
              <div
                key={card.label}
                className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-2xs"
              >
                <div className="flex items-center gap-1.5">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${card.dot}`} />
                  <p className="truncate text-[11px] font-semibold text-slate-500">
                    {card.label}
                  </p>
                </div>
                <p className="font-mono-num mt-1.5 truncate text-lg font-extrabold text-slate-900">
                  {card.value}
                </p>
              </div>
            ))}
          </section>

          {reportsError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
              <span>{reportsError}</span>
              <button
                type="button"
                onClick={() => void loadReports()}
                className="min-h-[34px] rounded-lg border border-red-200 bg-white px-3 text-[11px] font-bold text-red-700 hover:bg-red-100"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {reportsLoading && days.length === 0 ? (
            <div className="space-y-2.5">
              {Array.from({ length: 4 }).map((_, index) => (
                <div
                  key={index}
                  className="h-20 animate-pulse rounded-2xl bg-slate-200/70"
                />
              ))}
            </div>
          ) : !reportsError && days.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center">
              <CalendarCheck className="h-7 w-7 text-slate-300" />
              <p className="text-sm font-bold text-slate-600">
                Belum ada data kehadiran
              </p>
              <p className="text-xs text-slate-400">
                Tidak ada laporan kehadiran untuk filter yang dipilih.
              </p>
            </div>
          ) : days.length > 0 ? (
            <>
              {/* Desktop / laptop table */}
              <div className="hidden overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xs lg:block">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50/80 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        <th className="px-4 py-3">Tanggal</th>
                        <th className="px-3 py-3">Karyawan</th>
                        <th className="px-3 py-3">Cabang</th>
                        <th className="px-3 py-3">Masuk</th>
                        <th className="px-3 py-3">Keluar</th>
                        <th className="px-3 py-3">Durasi</th>
                        <th className="px-3 py-3">Status</th>
                        <th className="px-3 py-3">Keterangan</th>
                        <th className="px-4 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {days.map((day) => (
                        <tr
                          key={day.id}
                          onClick={() => void openDetail(day.id)}
                          className="cursor-pointer border-t border-slate-100 align-top hover:bg-slate-50/80"
                        >
                          <td className="px-4 py-3 font-mono-num font-bold text-slate-900">
                            {formatAttendanceDate(day.work_date)}
                          </td>
                          <td className="px-3 py-3">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void openDetail(day.id);
                              }}
                              className="text-left font-bold text-[#14532D] hover:underline"
                            >
                              {day.user_name}
                            </button>
                            <p className="font-mono-num text-[10px] text-slate-500">
                              @{day.user_username}
                            </p>
                          </td>
                          <td className="max-w-[180px] px-3 py-3">
                            <DayBranchCell day={day} />
                          </td>
                          <td className="font-mono-num whitespace-nowrap px-3 py-3 text-slate-700">
                            {formatTimeWibOrLabel(day.check_in_at, "-")}
                          </td>
                          <td className="font-mono-num whitespace-nowrap px-3 py-3">
                            {day.check_out_at ? (
                              <span className="text-slate-700">
                                {formatTimeWib(day.check_out_at)}
                              </span>
                            ) : (
                              <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                Belum checkout
                              </span>
                            )}
                          </td>
                          <td className="font-mono-num whitespace-nowrap px-3 py-3 font-semibold text-slate-800">
                            {formatDurationMinutes(day.total_minutes)}
                          </td>
                          <td className="px-3 py-3">
                            <StatusBadge status={day.status} />
                          </td>
                          <td className="max-w-[220px] px-3 py-3">
                            <p className="break-words text-[11px] text-slate-600">
                              {day.note || "-"}
                            </p>
                            <div className="mt-1">
                              <ReviewMarkers day={day} />
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void openDetail(day.id);
                              }}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                            >
                              Detail
                              <ChevronRight className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile / tablet cards */}
              <div className="space-y-2.5 lg:hidden">
                {days.map((day) => (
                  <article
                    key={day.id}
                    onClick={() => void openDetail(day.id)}
                    className="cursor-pointer rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs transition hover:border-[#14532D]/30"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono-num text-xs font-bold text-slate-900">
                          {formatAttendanceDate(day.work_date)}
                        </p>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void openDetail(day.id);
                          }}
                          className="mt-0.5 block text-left text-sm font-extrabold text-[#14532D] hover:underline"
                        >
                          {day.user_name}
                        </button>
                        <p className="font-mono-num text-[10px] text-slate-500">
                          @{day.user_username}
                        </p>
                      </div>
                      <StatusBadge status={day.status} />
                    </div>

                    <div className="mt-2">
                      <DayBranchCell day={day} className="text-xs" />
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-[11px]">
                      <div>
                        <p className="text-slate-500">Jam Masuk</p>
                        <p className="font-mono-num font-bold text-slate-800">
                          {formatTimeWibOrLabel(day.check_in_at, "-")}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Jam Keluar</p>
                        {day.check_out_at ? (
                          <p className="font-mono-num font-bold text-slate-800">
                            {formatTimeWib(day.check_out_at)}
                          </p>
                        ) : (
                          <p className="font-bold text-amber-700">Belum checkout</p>
                        )}
                      </div>
                      <div>
                        <p className="text-slate-500">Durasi</p>
                        <p className="font-mono-num font-bold text-slate-800">
                          {formatDurationMinutes(day.total_minutes)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-slate-500">Keterangan</p>
                        <p className="break-words font-medium text-slate-700">
                          {day.note || "-"}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <ReviewMarkers day={day} />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openDetail(day.id);
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                      >
                        Detail
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* ---------------- Tab: Pengaturan Jam Kerja ---------------- */}
      {tab === "settings" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-relaxed text-sky-900">
            <strong>Catatan:</strong> Perubahan jam kerja hanya berlaku untuk absensi
            berikutnya dan tidak menghitung ulang absensi lama secara otomatis. Default cabang
            adalah Senin-Sabtu, 08:00-17:00 WIB, toleransi keterlambatan 30 menit.
          </div>

          {settingsLoadError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
              <span>{settingsLoadError}</span>
              <button
                type="button"
                onClick={() => void loadSettings()}
                className="min-h-[34px] rounded-lg border border-red-200 bg-white px-3 text-[11px] font-bold text-red-700 hover:bg-red-100"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {settingsLoading && settingsList.length === 0 ? (
            <div className="space-y-2.5">
              {Array.from({ length: 2 }).map((_, index) => (
                <div
                  key={index}
                  className="h-48 animate-pulse rounded-2xl bg-slate-200/70"
                />
              ))}
            </div>
          ) : settingsList.length === 0 && !settingsLoading ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
              Belum ada cabang yang dapat diatur.
            </div>
          ) : (
            <div className="space-y-4">
              {settingsList.map((item) => {
                const draft = drafts[item.branch_id];
                if (!draft) return null;
                const saveState = branchSaveState[item.branch_id];
                return (
                  <form
                    key={item.branch_id}
                    onSubmit={(e) => void handleSaveBranch(e, item.branch_id)}
                    className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-slate-900">
                          <MapPin className="h-4 w-4 shrink-0 text-[#14532D]" />
                          {item.branch_name}
                          {item.is_primary === 1 && (
                            <span className="rounded-full bg-[#14532D]/10 px-2 py-0.5 text-[10px] font-bold text-[#14532D]">
                              Cabang Utama
                            </span>
                          )}
                          {item.is_active === 0 && (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                              Nonaktif
                            </span>
                          )}
                        </h2>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {item.updated_at
                            ? `Terakhir diperbarui ${formatDateTimeWib(item.updated_at)}${
                                item.updated_by_username
                                  ? ` oleh @${item.updated_by_username}`
                                  : ""
                              }`
                            : "Belum pernah diubah — memakai nilai default."}
                        </p>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="space-y-1 text-[11px] font-semibold text-slate-600">
                        Jam Buka / Masuk (WIB)
                        <input
                          type="time"
                          required
                          value={draft.work_start_time}
                          onChange={(e) =>
                            updateDraft(item.branch_id, {
                              work_start_time: e.target.value,
                            })
                          }
                          className="min-h-[42px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 outline-none focus:border-[#14532D]"
                        />
                      </label>
                      <label className="space-y-1 text-[11px] font-semibold text-slate-600">
                        Jam Tutup / Pulang (WIB)
                        <input
                          type="time"
                          required
                          value={draft.work_end_time}
                          onChange={(e) =>
                            updateDraft(item.branch_id, {
                              work_end_time: e.target.value,
                            })
                          }
                          className="min-h-[42px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 outline-none focus:border-[#14532D]"
                        />
                      </label>
                      <label className="space-y-1 text-[11px] font-semibold text-slate-600">
                        Toleransi Keterlambatan (menit)
                        <input
                          type="number"
                          required
                          min={0}
                          max={180}
                          step={1}
                          value={draft.late_tolerance_minutes}
                          onChange={(e) =>
                            updateDraft(item.branch_id, {
                              late_tolerance_minutes: e.target.value,
                            })
                          }
                          className="min-h-[42px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 outline-none focus:border-[#14532D]"
                        />
                      </label>
                    </div>

                    <div>
                      <p className="text-[11px] font-semibold text-slate-600">
                        Hari Buka / Hari Kerja
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {WORK_DAY_BITS.map((day) => {
                          const checked = (draft.work_days_mask & day.bit) !== 0;
                          return (
                            <label
                              key={day.bit}
                              className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border px-3 text-xs font-bold transition ${
                                checked
                                  ? "border-[#14532D] bg-[#14532D]/10 text-[#14532D]"
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleWorkDay(item.branch_id, day.bit)}
                                className="h-4 w-4 accent-[#14532D]"
                              />
                              {day.label}
                            </label>
                          );
                        })}
                      </div>
                      <p className="font-mono-num mt-1.5 text-[10px] text-slate-500">
                        work_days_mask: {draft.work_days_mask} · pilih minimal satu hari
                      </p>
                    </div>

                    <div className="flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-h-[20px] text-[11px] font-semibold">
                        {saveState?.message && (
                          <span
                            className={
                              saveState.kind === "success"
                                ? "text-emerald-700"
                                : "text-red-700"
                            }
                          >
                            {saveState.message}
                          </span>
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={saveState?.saving}
                        className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#14532D] px-4 text-xs font-bold text-white shadow-xs hover:bg-[#0D3B1E] disabled:opacity-60"
                      >
                        <Save className="h-4 w-4" />
                        {saveState?.saving ? "Menyimpan..." : "Simpan Pengaturan Cabang"}
                      </button>
                    </div>
                  </form>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ---------------- Modal: Tandai Status ---------------- */}
      {markOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={() => !savingMark && setMarkOpen(false)}
        >
          <div
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-[#0D3B1E]">
                  Tandai Status Kehadiran
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Atur status kehadiran kasir untuk tanggal WIB tertentu.
                </p>
              </div>
              <button
                type="button"
                disabled={savingMark}
                onClick={() => setMarkOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleMarkSubmit} className="mt-4 space-y-3">
              <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                Kasir
                <select
                  required
                  value={markUserId}
                  onChange={(e) => setMarkUserId(e.target.value)}
                  className="min-h-[42px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                >
                  <option value="">
                    {usersLoading ? "Memuat kasir..." : "Pilih kasir"}
                  </option>
                  {activeKasirUsers.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name} (@{user.username})
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                  Tanggal (WIB)
                  <input
                    type="date"
                    required
                    value={markDate}
                    onChange={(e) => setMarkDate(e.target.value)}
                    className="min-h-[42px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                  />
                </label>
                <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                  Status
                  <select
                    value={markStatus}
                    onChange={(e) => setMarkStatus(e.target.value as AttendanceStatus)}
                    className="min-h-[42px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                  >
                    {ATTENDANCE_STATUS_VALUES.map((status) => (
                      <option key={status} value={status}>
                        {ATTENDANCE_STATUS_META[status].label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {isLockingAttendanceStatus(markStatus) ? (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] font-semibold leading-relaxed text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Status <strong>{ATTENDANCE_STATUS_META[markStatus].label}</strong> akan
                    mengunci login kasir pada tanggal tersebut dan membuka kemungkinan
                    penugasan pengganti.
                  </span>
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[11px] font-semibold text-emerald-800">
                  Status <strong>{ATTENDANCE_STATUS_META[markStatus].label}</strong> tidak
                  mengunci login kasir.
                </div>
              )}

              <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                Alasan (wajib)
                <textarea
                  required
                  rows={3}
                  maxLength={500}
                  value={markReason}
                  onChange={(e) => setMarkReason(e.target.value)}
                  placeholder="Tuliskan alasan penandaan status..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900"
                />
              </label>

              {markError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                  {markError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={savingMark}
                  onClick={() => setMarkOpen(false)}
                  className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingMark}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#14532D] px-4 text-xs font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-60"
                >
                  {savingMark ? "Menyimpan..." : "Simpan Status"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ---------------- Drawer: Detail Kehadiran ---------------- */}
      {detailId !== null && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-xs"
          onClick={closeDetail}
        >
          <div
            className="flex h-full w-full max-w-2xl flex-col overflow-hidden bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#14532D]">
                  Detail Kehadiran
                </p>
                <h2 className="truncate text-base font-extrabold text-slate-900">
                  {detail ? detail.day.user_name : "Memuat detail..."}
                </h2>
                {detail && (
                  <p className="mt-0.5 break-words text-xs text-slate-500">
                    <span className="font-mono-num">@{detail.day.user_username}</span> ·{" "}
                    {formatAttendanceDate(detail.day.work_date)}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={savingCorrection}
                onClick={closeDetail}
                className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-50"
                aria-label="Tutup detail"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4 sm:p-5">
              {detailLoading && !detail ? (
                <div className="space-y-2.5">
                  <div className="h-24 animate-pulse rounded-2xl bg-slate-200/70" />
                  <div className="h-32 animate-pulse rounded-2xl bg-slate-200/70" />
                  <div className="h-40 animate-pulse rounded-2xl bg-slate-200/70" />
                </div>
              ) : detailError && !detail ? (
                <div className="flex flex-col items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-xs font-semibold text-red-700">
                  <span>{detailError}</span>
                  <button
                    type="button"
                    onClick={() => void loadDetail(detailId)}
                    className="min-h-[38px] rounded-xl border border-red-200 bg-white px-3 text-xs font-bold text-red-700 hover:bg-red-100"
                  >
                    Coba Lagi
                  </button>
                </div>
              ) : detail ? (
                <>
                  {detailLoading && (
                    <p className="text-[11px] font-semibold text-slate-400">
                      Memuat ulang detail...
                    </p>
                  )}
                  {detailError && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                      {detailError}
                    </div>
                  )}

                  <section className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                        Ringkasan Hari
                      </h3>
                      <StatusBadge status={detail.day.status} />
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
                      <div className="min-w-0 rounded-xl bg-white p-2.5 ring-1 ring-slate-200/70">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Cabang
                        </p>
                        <div className="mt-1">
                          <DayBranchCell day={detail.day} />
                        </div>
                      </div>
                      <div className="min-w-0 rounded-xl bg-white p-2.5 ring-1 ring-slate-200/70">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Jam Masuk
                        </p>
                        <p className="font-mono-num mt-1 font-bold text-slate-800">
                          {formatTimeWibOrLabel(detail.day.check_in_at, "-")}
                        </p>
                      </div>
                      <div className="min-w-0 rounded-xl bg-white p-2.5 ring-1 ring-slate-200/70">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Jam Keluar
                        </p>
                        <p className="font-mono-num mt-1 font-bold text-slate-800">
                          {detail.day.check_out_at
                            ? formatTimeWib(detail.day.check_out_at)
                            : "Belum checkout"}
                        </p>
                      </div>
                      <div className="min-w-0 rounded-xl bg-white p-2.5 ring-1 ring-slate-200/70">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Durasi
                        </p>
                        <p className="font-mono-num mt-1 font-bold text-slate-800">
                          {formatDurationMinutes(detail.day.total_minutes)}
                        </p>
                      </div>
                      <div className="min-w-0 rounded-xl bg-white p-2.5 ring-1 ring-slate-200/70">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Sumber Checkout
                        </p>
                        <p className="mt-1 break-words font-semibold text-slate-800">
                          {checkoutSourceLabel(detail.day.checkout_source)}
                        </p>
                      </div>
                      <div className="min-w-0 rounded-xl bg-white p-2.5 ring-1 ring-slate-200/70">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Perlu Koreksi
                        </p>
                        <p className="mt-1 font-semibold text-slate-800">
                          {detail.day.needs_review === 1 ? "Ya" : "Tidak"}
                        </p>
                      </div>
                      <div className="col-span-2 min-w-0 rounded-xl bg-white p-2.5 ring-1 ring-slate-200/70 sm:col-span-3">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Catatan
                        </p>
                        <p className="mt-1 break-words font-medium text-slate-700">
                          {detail.day.note || "-"}
                        </p>
                        <p className="mt-1 text-[10px] text-slate-400">
                          Sumber status:{" "}
                          {detail.day.status_source === "owner" ? "Owner" : "Sistem"}
                          {detail.day.updated_by ? " · pernah dikoreksi owner" : ""}
                        </p>
                      </div>
                    </div>
                  </section>

                  <section className="space-y-2">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                      Segmen Sesi ({detail.sessions.length})
                    </h3>
                    {detail.sessions.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-slate-200 px-4 py-4 text-center text-xs text-slate-500">
                        Tidak ada segmen sesi tercatat untuk hari ini.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {detail.sessions.map((segment) => {
                          const duration = segmentDurationMinutes(
                            segment.started_at,
                            segment.ended_at
                          );
                          return (
                            <div
                              key={segment.id}
                              className="rounded-xl border border-slate-200 bg-white p-3 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="flex min-w-0 items-center gap-1.5 font-bold text-slate-900">
                                  <MapPin className="h-3.5 w-3.5 shrink-0 text-[#14532D]" />
                                  <span className="break-words">
                                    {segment.branch_name || "Cabang tidak tersedia"}
                                  </span>
                                </span>
                                <span className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                      segment.mode === "owner_substitute"
                                        ? "border-amber-200 bg-amber-50 text-amber-800"
                                        : "border-emerald-200 bg-emerald-50 text-emerald-700"
                                    }`}
                                  >
                                    {segment.mode === "owner_substitute"
                                      ? "Owner Pengganti"
                                      : "Kasir"}
                                  </span>
                                  {segment.mode === "owner_substitute" &&
                                    segment.counted_for_attendance === 0 && (
                                      <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                        Tidak dihitung kehadiran/gaji kasir
                                      </span>
                                    )}
                                  {segment.mode !== "owner_substitute" &&
                                    segment.counted_for_attendance === 0 && (
                                      <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                        Tidak dihitung
                                      </span>
                                    )}
                                </span>
                              </div>
                              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] text-slate-600 sm:grid-cols-4">
                                <div>
                                  <p className="text-[10px] text-slate-400">Mulai</p>
                                  <p className="font-mono-num font-semibold text-slate-800">
                                    {formatTimeWib(segment.started_at)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] text-slate-400">Selesai</p>
                                  <p className="font-mono-num font-semibold text-slate-800">
                                    {segment.ended_at
                                      ? formatTimeWib(segment.ended_at)
                                      : "Masih aktif"}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] text-slate-400">Durasi</p>
                                  <p className="font-mono-num font-semibold text-slate-800">
                                    {duration === null
                                      ? "-"
                                      : formatDurationMinutes(duration)}
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[10px] text-slate-400">
                                    Alasan Berakhir
                                  </p>
                                  <p className="break-words font-semibold text-slate-800">
                                    {endReasonLabel(segment.end_reason)}
                                  </p>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  <form
                    onSubmit={handleSaveCorrection}
                    className="space-y-3 rounded-2xl border border-[#14532D]/20 bg-white p-4 shadow-2xs"
                  >
                    <div className="flex items-start gap-2">
                      <Edit3 className="mt-0.5 h-4 w-4 shrink-0 text-[#14532D]" />
                      <div>
                        <h3 className="text-sm font-extrabold text-[#0D3B1E]">
                          Koreksi Kehadiran
                        </h3>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          Waktu diisi mengikuti zona WIB (Asia/Jakarta) dan alasan koreksi
                          wajib diisi.
                        </p>
                      </div>
                    </div>

                    {detailFeedback && (
                      <div
                        className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                          detailFeedback.kind === "success"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : "border-red-200 bg-red-50 text-red-700"
                        }`}
                      >
                        {detailFeedback.text}
                      </div>
                    )}

                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                        Status
                        <select
                          value={corrStatus}
                          onChange={(e) =>
                            setCorrStatus(e.target.value as AttendanceStatus)
                          }
                          className="min-h-[42px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800"
                        >
                          {ATTENDANCE_STATUS_VALUES.map((status) => (
                            <option key={status} value={status}>
                              {ATTENDANCE_STATUS_META[status].label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                        Jam Masuk (WIB)
                        <input
                          type="datetime-local"
                          step={60}
                          value={corrCheckIn}
                          onChange={(e) => setCorrCheckIn(e.target.value)}
                          className="min-h-[42px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
                        />
                      </label>
                      <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                        Jam Keluar (WIB)
                        <input
                          type="datetime-local"
                          step={60}
                          value={corrCheckOut}
                          onChange={(e) => setCorrCheckOut(e.target.value)}
                          className="min-h-[42px] w-full min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
                        />
                      </label>
                    </div>

                    <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                      Catatan
                      <textarea
                        rows={2}
                        maxLength={1000}
                        value={corrNote}
                        onChange={(e) => setCorrNote(e.target.value)}
                        placeholder="Catatan tambahan untuk kehadiran ini..."
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900"
                      />
                    </label>
                    <label className="block space-y-1 text-[11px] font-semibold text-slate-600">
                      Alasan Koreksi (wajib)
                      <textarea
                        required
                        rows={2}
                        maxLength={500}
                        value={corrReason}
                        onChange={(e) => setCorrReason(e.target.value)}
                        placeholder="Contoh: kasir lupa logout, koreksi jam keluar sesuai catatan..."
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900"
                      />
                    </label>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingCorrection}
                        className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#14532D] px-4 text-xs font-bold text-white shadow-xs hover:bg-[#0D3B1E] disabled:opacity-60"
                      >
                        <Save className="h-4 w-4" />
                        {savingCorrection ? "Menyimpan..." : "Simpan Koreksi"}
                      </button>
                    </div>
                  </form>

                  <section className="space-y-2">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                      Riwayat Koreksi ({detail.edits.length})
                    </h3>
                    {detail.edits.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-slate-200 px-4 py-4 text-center text-xs text-slate-500">
                        Belum ada riwayat koreksi untuk kehadiran ini.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {detail.edits.map((edit) => (
                          <div
                            key={edit.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[11px]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-slate-800">
                                {attendanceFieldLabel(edit.field)}
                              </span>
                              <span className="text-[10px] text-slate-500">
                                {formatDateTimeWib(edit.edited_at)}
                              </span>
                            </div>
                            <p className="mt-1 break-words text-slate-700">
                              <span className="text-slate-500">
                                {formatAttendanceEditValue(edit.field, edit.old_value)}
                              </span>{" "}
                              →{" "}
                              <span className="font-semibold text-slate-900">
                                {formatAttendanceEditValue(edit.field, edit.new_value)}
                              </span>
                            </p>
                            <p className="mt-1 break-words text-slate-600">
                              Alasan:{" "}
                              <span className="font-medium text-slate-800">
                                {edit.reason || "-"}
                              </span>
                            </p>
                            <p className="mt-0.5 text-[10px] text-slate-500">
                              Oleh {edit.editor_name || "Owner"}
                              {edit.editor_username ? ` (@${edit.editor_username})` : ""}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
