import { useEffect, useState, type FormEvent } from "react";
import {
  Save,
  UserPlus,
  Store,
  Users,
  ShieldCheck,
  Clock,
  History,
  Trash2,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  CalendarOff,
  UserCheck,
  Building2,
  Plus,
  X,
  CalendarCheck,
} from "lucide-react";
import {
  apiFetch,
  formatDateShort,
  formatDateTimeWib,
  getJakartaDateKey,
} from "../lib/api";
import type {
  AuditLog,
  AuthSession,
  Branch,
  BranchPermission,
  CashierAbsence,
  StoreSettings,
  User,
} from "../types";

interface SettingsPageProps {
  currentUser: User;
  branches: Branch[];
  activeBranchId: number;
  onBranchesUpdated: () => Promise<void>;
  onSettingsUpdated: () => void;
  onOpenAttendance?: () => void;
}

type SettingsTab = "store" | "users" | "sessions" | "audit";

const AUDIT_ACTION_LABELS: Record<string, string> = {
  login: "Login",
  logout: "Logout",
  force_logout: "Paksa Logout",
  session_expired: "Sesi Kedaluwarsa",
  session_access_revoked: "Akses Sesi Dicabut",
  branch_permissions_changed: "Izin Cabang Diubah",
  absence_marked: "Kasir Ditandai Absen",
  absence_cancelled: "Absensi Dibatalkan",
  substitute_assigned: "Pengganti Ditugaskan",
  substitute_cancelled: "Pengganti Dibatalkan",
  user_deactivated: "Akun Dinonaktifkan",
  approval_requested: "Pengajuan Baru",
  approval_approved: "Pengajuan Disetujui",
  approval_rejected: "Pengajuan Ditolak",
  approval_cancelled: "Pengajuan Dibatalkan",
};

const AUDIT_ACTION_STYLES: Record<string, string> = {
  login: "bg-emerald-100 text-emerald-800",
  logout: "bg-slate-200 text-slate-700",
  force_logout: "bg-red-100 text-red-700",
  session_expired: "bg-amber-100 text-amber-800",
  session_access_revoked: "bg-red-100 text-red-700",
  branch_permissions_changed: "bg-indigo-100 text-indigo-800",
  absence_marked: "bg-amber-100 text-amber-800",
  absence_cancelled: "bg-slate-200 text-slate-700",
  substitute_assigned: "bg-emerald-100 text-emerald-800",
  substitute_cancelled: "bg-slate-200 text-slate-700",
  user_deactivated: "bg-red-100 text-red-700",
  approval_requested: "bg-amber-100 text-amber-800",
  approval_approved: "bg-emerald-100 text-emerald-800",
  approval_rejected: "bg-red-100 text-red-700",
  approval_cancelled: "bg-slate-200 text-slate-700",
};

function formatAuditDetails(detailsJson: string): string {
  try {
    const parsed = JSON.parse(detailsJson || "{}") as Record<string, unknown>;
    const entries = Object.entries(parsed).filter(
      ([, value]) => value !== null && value !== undefined && value !== ""
    );
    if (entries.length === 0) return "Tidak ada detail tambahan";
    return entries
      .map(([key, value]) => {
        const label = key.replace(/_/g, " ");
        const text =
          Array.isArray(value) || (typeof value === "object" && value !== null)
            ? JSON.stringify(value)
            : String(value);
        return `${label}: ${text}`;
      })
      .join(" · ");
  } catch {
    return detailsJson || "Tidak ada detail tambahan";
  }
}

function sessionModeLabel(mode: AuthSession["mode"]): string {
  if (mode === "normal") return "Owner Normal";
  if (mode === "substitute") return "Owner Pengganti";
  return "Kasir";
}

export function SettingsPage({
  currentUser,
  branches,
  activeBranchId,
  onBranchesUpdated,
  onSettingsUpdated,
  onOpenAttendance,
}: SettingsPageProps) {
  const [tab, setTab] = useState<SettingsTab>("store");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(
    null
  );

  // Store profile & branches
  const [settings, setSettings] = useState<StoreSettings>({
    store_name: "Mangtani — Supply Farming",
    store_tagline: "Tumbuh Bersama Petani",
    store_address: "Jl. Palasari, Cibiru, Kota Bandung",
    store_phone: "0812-2021-8899",
    default_due_days: "14",
  });
  const [users, setUsers] = useState<User[]>([]);
  const [saving, setSaving] = useState(false);
  const [newUser, setNewUser] = useState({
    name: "",
    username: "",
    password: "",
    role: "kasir" as "owner" | "kasir",
    branch_id: String(activeBranchId),
  });
  const [newBranch, setNewBranch] = useState({ name: "", address: "", phone: "" });
  const [savingBranch, setSavingBranch] = useState(false);

  // Branch permissions editor
  const [permissionUserId, setPermissionUserId] = useState<number | null>(null);
  const [permissionDraft, setPermissionDraft] = useState<{
    selected: number[];
    primary: number | null;
  }>({ selected: [], primary: null });
  const [loadingPermissions, setLoadingPermissions] = useState(false);
  const [savingPermissions, setSavingPermissions] = useState(false);

  // Active sessions
  const [sessions, setSessions] = useState<AuthSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);

  // Absences & substitutions
  const [absences, setAbsences] = useState<CashierAbsence[]>([]);
  const [absencesLoading, setAbsencesLoading] = useState(false);
  const [absenceDateFilter, setAbsenceDateFilter] = useState("");
  const [newAbsence, setNewAbsence] = useState({
    user_id: "",
    date: getJakartaDateKey(),
    reason: "",
  });
  const [savingAbsence, setSavingAbsence] = useState(false);
  const [assigningAbsenceId, setAssigningAbsenceId] = useState<number | null>(null);
  const [assignmentDraft, setAssignmentDraft] = useState({
    replacement_user_id: "",
    branch_id: "",
  });
  const [absenceBranchOptions, setAbsenceBranchOptions] = useState<Record<number, Branch[]>>({});
  const [loadingAssignmentFor, setLoadingAssignmentFor] = useState<number | null>(null);
  const [savingAssignment, setSavingAssignment] = useState(false);

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditLoadingMore, setAuditLoadingMore] = useState(false);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditActionFilter, setAuditActionFilter] = useState("all");
  const [auditSearch, setAuditSearch] = useState("");

  function showFeedback(kind: "success" | "error", text: string) {
    setFeedback({ kind, text });
  }

  async function loadUsers() {
    const res = await apiFetch<{ users: User[] }>("/api/auth/users");
    setUsers(res.users);
  }

  async function load() {
    try {
      const [sRes, uRes] = await Promise.all([
        apiFetch<{ settings: StoreSettings }>("/api/settings"),
        apiFetch<{ users: User[] }>("/api/auth/users"),
      ]);
      if (sRes.settings) setSettings((prev) => ({ ...prev, ...sRes.settings }));
      setUsers(uRes.users);
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal memuat pengaturan.");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (tab === "users") {
      void loadUsers().catch((err) =>
        showFeedback("error", err instanceof Error ? err.message : "Gagal memuat pengguna.")
      );
    } else if (tab === "sessions") {
      void loadSessions();
      void loadAbsences(absenceDateFilter);
    } else if (tab === "audit") {
      void loadAudit(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // ---------- Store & branch handlers ----------

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ settings }),
      });
      onSettingsUpdated();
      showFeedback("success", "Pengaturan toko berhasil disimpan.");
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal menyimpan pengaturan.");
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateBranch(e: FormEvent) {
    e.preventDefault();
    setSavingBranch(true);
    try {
      await apiFetch("/api/branches", {
        method: "POST",
        body: JSON.stringify(newBranch),
      });
      setNewBranch({ name: "", address: "", phone: "" });
      await onBranchesUpdated();
      showFeedback("success", "Cabang baru berhasil ditambahkan.");
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal membuat cabang.");
    } finally {
      setSavingBranch(false);
    }
  }

  // ---------- User & permission handlers ----------

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    try {
      await apiFetch("/api/auth/users", {
        method: "POST",
        body: JSON.stringify({
          ...newUser,
          branch_id: newUser.role === "kasir" ? Number(newUser.branch_id) : null,
        }),
      });
      setNewUser({
        name: "",
        username: "",
        password: "",
        role: "kasir",
        branch_id: String(activeBranchId),
      });
      await loadUsers();
      showFeedback("success", "Akun pengguna berhasil dibuat.");
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal membuat akun.");
    }
  }

  async function toggleUserActive(u: User) {
    const nextActive = u.is_active !== 1;
    if (
      !window.confirm(
        nextActive
          ? `Aktifkan kembali akun ${u.name}?`
          : `Nonaktifkan akun ${u.name}? Sesi aktif akun ini akan diakhiri.`
      )
    ) {
      return;
    }
    try {
      await apiFetch(`/api/auth/users/${u.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: nextActive }),
      });
      await loadUsers();
      showFeedback(
        "success",
        nextActive ? `Akun ${u.name} diaktifkan.` : `Akun ${u.name} dinonaktifkan.`
      );
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal mengubah status akun.");
    }
  }

  function closePermissionEditor() {
    setPermissionUserId(null);
    setPermissionDraft({ selected: [], primary: null });
  }

  async function openPermissionEditor(u: User) {
    if (permissionUserId === u.id) {
      closePermissionEditor();
      return;
    }
    setPermissionUserId(u.id);
    setPermissionDraft({ selected: [], primary: null });
    setLoadingPermissions(true);
    try {
      const res = await apiFetch<{ permissions: BranchPermission[] }>(
        `/api/auth/users/${u.id}/branch-permissions`
      );
      const branchIds = new Set(branches.map((branch) => branch.id));
      const selected = res.permissions
        .map((permission) => permission.branch_id)
        .filter((branchId) => branchIds.has(branchId));
      const primary =
        res.permissions.find((permission) => permission.is_primary === 1)?.branch_id ??
        selected[0] ??
        null;
      setPermissionDraft({ selected, primary: primary && selected.includes(primary) ? primary : selected[0] ?? null });
    } catch (err) {
      closePermissionEditor();
      showFeedback("error", err instanceof Error ? err.message : "Gagal memuat izin cabang.");
    } finally {
      setLoadingPermissions(false);
    }
  }

  function togglePermissionBranch(branchId: number) {
    setPermissionDraft((prev) => {
      const selected = prev.selected.includes(branchId)
        ? prev.selected.filter((id) => id !== branchId)
        : [...prev.selected, branchId];
      let primary = prev.primary;
      if (primary === null || !selected.includes(primary)) {
        primary = selected[0] ?? null;
      }
      return { selected, primary };
    });
  }

  async function savePermissions(u: User) {
    if (permissionDraft.selected.length === 0) {
      showFeedback("error", "Pilih minimal satu cabang untuk kasir ini.");
      return;
    }
    if (!permissionDraft.primary || !permissionDraft.selected.includes(permissionDraft.primary)) {
      showFeedback("error", "Pilih tepat satu cabang utama untuk kasir ini.");
      return;
    }
    setSavingPermissions(true);
    try {
      await apiFetch(`/api/auth/users/${u.id}/branch-permissions`, {
        method: "PUT",
        body: JSON.stringify({
          permissions: permissionDraft.selected.map((branchId) => ({
            branch_id: branchId,
            is_primary: branchId === permissionDraft.primary,
          })),
        }),
      });
      closePermissionEditor();
      await loadUsers();
      showFeedback(
        "success",
        `Izin cabang ${u.name} disimpan. Sesi aktif kasir tersebut telah diakhiri.`
      );
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal menyimpan izin cabang.");
    } finally {
      setSavingPermissions(false);
    }
  }

  // ---------- Session handlers ----------

  async function loadSessions() {
    setSessionsLoading(true);
    try {
      const res = await apiFetch<{ sessions: AuthSession[] }>("/api/auth/sessions");
      setSessions(res.sessions);
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal memuat sesi aktif.");
    } finally {
      setSessionsLoading(false);
    }
  }

  async function forceLogout(session: AuthSession) {
    if (
      !window.confirm(
        `Paksa logout sesi ${session.name} (@${session.username})${
          session.branch_name ? ` di ${session.branch_name}` : ""
        }?`
      )
    ) {
      return;
    }
    try {
      await apiFetch(`/api/auth/sessions/${session.id}`, { method: "DELETE" });
      await loadSessions();
      showFeedback("success", `Sesi ${session.name} berhasil diakhiri.`);
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal mengakhiri sesi.");
    }
  }

  // ---------- Absence & substitution handlers ----------

  async function loadAbsences(date = absenceDateFilter) {
    setAbsencesLoading(true);
    try {
      const query = date ? `?date=${encodeURIComponent(date)}` : "";
      const res = await apiFetch<{ absences: CashierAbsence[] }>(`/api/auth/absences${query}`);
      setAbsences(res.absences);
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal memuat data absensi.");
    } finally {
      setAbsencesLoading(false);
    }
  }

  function handleAbsenceDateFilter(value: string) {
    setAbsenceDateFilter(value);
    void loadAbsences(value);
  }

  async function handleCreateAbsence(e: FormEvent) {
    e.preventDefault();
    if (!newAbsence.user_id || !newAbsence.date) {
      showFeedback("error", "Pilih kasir dan tanggal absensi.");
      return;
    }
    setSavingAbsence(true);
    try {
      await apiFetch("/api/auth/absences", {
        method: "POST",
        body: JSON.stringify({
          user_id: Number(newAbsence.user_id),
          date: newAbsence.date,
          reason: newAbsence.reason.trim(),
        }),
      });
      setNewAbsence((prev) => ({ ...prev, user_id: "", reason: "" }));
      await Promise.all([loadAbsences(), loadSessions()]);
      showFeedback(
        "success",
        "Kasir ditandai tidak hadir. Jika tanggalnya hari ini, sesi kasir tersebut telah diakhiri."
      );
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal menandai absensi.");
    } finally {
      setSavingAbsence(false);
    }
  }

  async function cancelAbsence(absence: CashierAbsence) {
    const extra = absence.substitution_id
      ? " Pengganti yang terkait juga akan dibatalkan."
      : "";
    if (
      !window.confirm(
        `Batalkan penandaan tidak hadir untuk ${absence.cashier_name} pada ${formatDateShort(
          absence.absence_date
        )}?${extra}`
      )
    ) {
      return;
    }
    try {
      await apiFetch(`/api/auth/absences/${absence.id}`, { method: "DELETE" });
      if (assigningAbsenceId === absence.id) setAssigningAbsenceId(null);
      await Promise.all([loadAbsences(), loadSessions()]);
      showFeedback("success", "Penandaan absensi dibatalkan.");
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal membatalkan absensi.");
    }
  }

  function closeAssignment() {
    setAssigningAbsenceId(null);
    setAssignmentDraft({ replacement_user_id: "", branch_id: "" });
  }

  async function openAssignment(absence: CashierAbsence) {
    if (assigningAbsenceId === absence.id) {
      closeAssignment();
      return;
    }
    setAssigningAbsenceId(absence.id);
    setAssignmentDraft({ replacement_user_id: "", branch_id: "" });

    let options = absenceBranchOptions[absence.id];
    if (!options) {
      setLoadingAssignmentFor(absence.id);
      try {
        const res = await apiFetch<{ permissions: BranchPermission[] }>(
          `/api/auth/users/${absence.user_id}/branch-permissions`
        );
        options = res.permissions.map((permission) => ({
          id: permission.branch_id,
          name: permission.name,
          address: permission.address,
          phone: permission.phone,
          is_primary: permission.is_primary,
        }));
        setAbsenceBranchOptions((prev) => ({ ...prev, [absence.id]: options ?? [] }));
      } catch (err) {
        closeAssignment();
        showFeedback(
          "error",
          err instanceof Error ? err.message : "Gagal memuat izin cabang kasir yang absen."
        );
        return;
      } finally {
        setLoadingAssignmentFor(null);
      }
    }
    const primary = options.find((branch) => branch.is_primary === 1) ?? options[0];
    setAssignmentDraft({
      replacement_user_id: "",
      branch_id: primary ? String(primary.id) : "",
    });
  }

  async function saveAssignment(absence: CashierAbsence) {
    if (!assignmentDraft.replacement_user_id || !assignmentDraft.branch_id) {
      showFeedback("error", "Pilih kasir pengganti dan cabang penugasan.");
      return;
    }
    setSavingAssignment(true);
    try {
      await apiFetch(`/api/auth/absences/${absence.id}/substitutions`, {
        method: "POST",
        body: JSON.stringify({
          replacement_user_id: Number(assignmentDraft.replacement_user_id),
          branch_id: Number(assignmentDraft.branch_id),
        }),
      });
      closeAssignment();
      await Promise.all([loadAbsences(), loadSessions()]);
      showFeedback("success", "Kasir pengganti berhasil ditugaskan.");
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal menugaskan pengganti.");
    } finally {
      setSavingAssignment(false);
    }
  }

  async function cancelSubstitution(absence: CashierAbsence) {
    if (!absence.substitution_id) return;
    if (
      !window.confirm(
        `Batalkan penugasan pengganti ${absence.replacement_name || ""} untuk ${
          absence.cashier_name
        }?`
      )
    ) {
      return;
    }
    try {
      await apiFetch(
        `/api/auth/absences/${absence.id}/substitutions/${absence.substitution_id}`,
        { method: "DELETE" }
      );
      await Promise.all([loadAbsences(), loadSessions()]);
      showFeedback("success", "Penugasan pengganti dibatalkan.");
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal membatalkan pengganti.");
    }
  }

  // ---------- Audit handlers ----------

  async function loadAudit(reset: boolean, overrides?: { action?: string; q?: string }) {
    const beforeId = reset || auditLogs.length === 0 ? null : auditLogs[auditLogs.length - 1].id;
    const action = overrides?.action ?? auditActionFilter;
    const q = overrides?.q ?? auditSearch;
    if (reset) setAuditLoading(true);
    else setAuditLoadingMore(true);
    try {
      const params = new URLSearchParams({ limit: "50" });
      if (beforeId !== null) params.set("before_id", String(beforeId));
      if (action && action !== "all") params.set("action", action);
      if (q.trim()) params.set("q", q.trim());
      const res = await apiFetch<{ logs: AuditLog[] }>(`/api/auth/audit-logs?${params.toString()}`);
      if (reset) setAuditLogs(res.logs);
      else setAuditLogs((prev) => [...prev, ...res.logs]);
      setAuditHasMore(res.logs.length === 50);
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : "Gagal memuat audit log.");
    } finally {
      setAuditLoading(false);
      setAuditLoadingMore(false);
    }
  }

  const tabs: Array<{
    id: SettingsTab;
    label: string;
    shortLabel: string;
    icon: typeof Store;
  }> = [
    { id: "store", label: "Toko & Cabang", shortLabel: "Toko", icon: Store },
    { id: "users", label: "Pengguna & Izin", shortLabel: "Pengguna", icon: Users },
    { id: "sessions", label: "Sesi & Absensi", shortLabel: "Sesi", icon: ShieldCheck },
    { id: "audit", label: "Audit Log", shortLabel: "Audit", icon: History },
  ];

  const activeKasirUsers = users.filter((u) => u.role === "kasir" && u.is_active === 1);
  const branchName = (branchId: number | null) => {
    if (!branchId) return null;
    return branches.find((branch) => branch.id === branchId)?.name ?? `Cabang #${branchId}`;
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <div>
        <h1 className="text-xl font-extrabold text-[#0D3B1E]">Pengaturan & Manajemen Owner</h1>
        <p className="text-xs text-slate-500">
          Atur identitas toko, cabang, akun, izin banyak cabang, sesi aktif, absensi pengganti, dan
          audit log
        </p>
      </div>

      <div className="no-scrollbar flex gap-1.5 overflow-x-auto rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-2xs">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setFeedback(null);
              }}
              className={`flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl px-3.5 text-xs font-bold transition ${
                active
                  ? "bg-[#14532D] text-white shadow-2xs"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="hidden sm:inline">{item.label}</span>
              <span className="sm:hidden">{item.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.kind === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
            aria-label="Tutup pesan"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ---------------- Tab: Toko & Cabang ---------------- */}
      {tab === "store" && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
              <Building2 className="h-4 w-4 text-[#14532D]" /> Cabang Usaha
            </h2>
            <div className="mb-4 space-y-2">
              {branches.map((branch) => (
                <div
                  key={branch.id}
                  className="flex flex-col gap-1.5 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <span className="font-bold text-slate-900">{branch.name}</span>
                    {branch.is_primary === 1 && (
                      <span className="ml-2 rounded-full bg-[#14532D]/10 px-2 py-0.5 text-[10px] font-bold text-[#14532D]">
                        Cabang utama
                      </span>
                    )}
                    <p className="mt-0.5 break-words text-slate-500">
                      {branch.address || "Alamat belum diatur"}
                    </p>
                  </div>
                  <span className="font-mono-num shrink-0 text-slate-500">{branch.phone}</span>
                </div>
              ))}
              {branches.length === 0 && (
                <p className="text-xs text-slate-500">Belum ada cabang aktif.</p>
              )}
            </div>
            <form
              onSubmit={handleCreateBranch}
              className="grid gap-2.5 border-t border-slate-100 pt-4 sm:grid-cols-3"
            >
              <input
                required
                value={newBranch.name}
                onChange={(e) => setNewBranch({ ...newBranch, name: e.target.value })}
                placeholder="Nama cabang baru"
                className="min-h-[40px] min-w-0 rounded-xl border border-slate-200 px-3 text-xs"
              />
              <input
                value={newBranch.address}
                onChange={(e) => setNewBranch({ ...newBranch, address: e.target.value })}
                placeholder="Alamat cabang"
                className="min-h-[40px] min-w-0 rounded-xl border border-slate-200 px-3 text-xs"
              />
              <div className="flex gap-2">
                <input
                  value={newBranch.phone}
                  onChange={(e) => setNewBranch({ ...newBranch, phone: e.target.value })}
                  placeholder="No. WA cabang"
                  className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-slate-200 px-3 text-xs"
                />
                <button
                  type="submit"
                  disabled={savingBranch}
                  className="min-h-[40px] shrink-0 rounded-xl bg-[#14532D] px-3 text-xs font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-50"
                >
                  {savingBranch ? "Menyimpan..." : "Tambah"}
                </button>
              </div>
            </form>
          </section>

          <form
            onSubmit={handleSaveSettings}
            className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs"
          >
            <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900">
              <Store className="h-4 w-4 text-[#14532D]" /> Profil Kios (Muncul di Struk)
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  Nama Toko
                </label>
                <input
                  value={settings.store_name}
                  onChange={(e) => setSettings({ ...settings, store_name: e.target.value })}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  Slogan / Tagline
                </label>
                <input
                  value={settings.store_tagline}
                  onChange={(e) => setSettings({ ...settings, store_tagline: e.target.value })}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-xs font-semibold text-slate-500">
                  Alamat Kios
                </label>
                <input
                  value={settings.store_address}
                  onChange={(e) => setSettings({ ...settings, store_address: e.target.value })}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="min-w-0">
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    No. WA Toko
                  </label>
                  <input
                    value={settings.store_phone}
                    onChange={(e) => setSettings({ ...settings, store_phone: e.target.value })}
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                  />
                </div>
                <div className="min-w-0">
                  <label className="mb-1 block text-xs font-semibold text-slate-500">
                    Tempo Kasbon (Hari)
                  </label>
                  <input
                    type="number"
                    value={settings.default_due_days}
                    onChange={(e) =>
                      setSettings({ ...settings, default_due_days: e.target.value })
                    }
                    className="font-mono-num min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
                  />
                </div>
              </div>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#14532D] px-5 text-xs font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-60"
            >
              <Save className="h-4 w-4" /> {saving ? "Menyimpan..." : "Simpan Pengaturan"}
            </button>
          </form>
        </div>
      )}

      {/* ---------------- Tab: Pengguna & Izin ---------------- */}
      {tab === "users" && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
            <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900">
              <Users className="h-4 w-4 text-[#14532D]" /> Manajemen Akun Pengguna
            </h2>

            <div className="mb-5 space-y-2.5">
              {users.map((u) => (
                <div
                  key={u.id}
                  className="rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-3 text-xs"
                >
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-bold text-slate-900">{u.name}</span>
                        <span className="font-mono-num text-slate-500">@{u.username}</span>
                        <span className="rounded-full bg-[#14532D]/10 px-2 py-0.5 text-[10px] font-bold uppercase text-[#14532D]">
                          {u.role}
                        </span>
                        {u.is_active !== 1 && (
                          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                            Nonaktif
                          </span>
                        )}
                      </div>
                      {u.role === "kasir" && (
                        <p className="mt-1 text-slate-500">
                          Cabang utama:{" "}
                          <span className="font-semibold text-slate-700">
                            {u.branch_name || "Belum ditugaskan"}
                          </span>
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {u.role === "kasir" && (
                        <button
                          type="button"
                          onClick={() => void openPermissionEditor(u)}
                          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-[#14532D] hover:bg-emerald-50"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Izin Cabang
                          {permissionUserId === u.id ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void toggleUserActive(u)}
                        className={`min-h-[32px] rounded-lg px-3 text-[11px] font-bold ${
                          u.is_active === 1
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {u.is_active === 1 ? "Aktif" : "Nonaktif"}
                      </button>
                    </div>
                  </div>

                  {permissionUserId === u.id && u.role === "kasir" && (
                    <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3.5">
                      <p className="mb-2.5 text-[11px] leading-relaxed text-slate-500">
                        Centang cabang yang diizinkan untuk kasir ini, lalu pilih satu cabang
                        utama. Menyimpan izin akan mengakhiri sesi aktif kasir tersebut.
                      </p>
                      {loadingPermissions ? (
                        <p className="text-xs text-slate-500">Memuat izin cabang...</p>
                      ) : (
                        <>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {branches.map((branch) => {
                              const checked = permissionDraft.selected.includes(branch.id);
                              const isPrimary = permissionDraft.primary === branch.id;
                              return (
                                <div
                                  key={branch.id}
                                  className={`rounded-xl border px-3 py-2.5 ${
                                    checked
                                      ? "border-[#14532D]/40 bg-[#14532D]/5"
                                      : "border-slate-200 bg-slate-50"
                                  }`}
                                >
                                  <label className="flex cursor-pointer items-center gap-2">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => togglePermissionBranch(branch.id)}
                                      className="h-4 w-4 accent-[#14532D]"
                                    />
                                    <span className="min-w-0 flex-1 truncate text-xs font-bold text-slate-900">
                                      {branch.name}
                                    </span>
                                  </label>
                                  <label
                                    className={`mt-1.5 flex items-center gap-2 pl-6 text-[11px] font-medium ${
                                      checked
                                        ? "cursor-pointer text-slate-600"
                                        : "cursor-not-allowed text-slate-400"
                                    }`}
                                  >
                                    <input
                                      type="radio"
                                      name={`primary-branch-${u.id}`}
                                      disabled={!checked}
                                      checked={isPrimary}
                                      onChange={() =>
                                        setPermissionDraft((prev) => ({
                                          ...prev,
                                          primary: branch.id,
                                        }))
                                      }
                                      className="h-3.5 w-3.5 accent-[#14532D]"
                                    />
                                    Cabang utama kasir
                                  </label>
                                </div>
                              );
                            })}
                          </div>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={savingPermissions}
                              onClick={() => void savePermissions(u)}
                              className="min-h-[36px] rounded-xl bg-[#14532D] px-3.5 text-[11px] font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-60"
                            >
                              {savingPermissions ? "Menyimpan..." : "Simpan Izin"}
                            </button>
                            <button
                              type="button"
                              onClick={closePermissionEditor}
                              className="min-h-[36px] rounded-xl border border-slate-200 px-3.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
                            >
                              Batal
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {users.length === 0 && (
                <p className="text-xs text-slate-500">Belum ada data pengguna.</p>
              )}
            </div>

            <form onSubmit={handleCreateUser} className="border-t border-slate-100 pt-4">
              <p className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <UserPlus className="h-3.5 w-3.5" /> Tambah Akun Kasir / Owner
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                <input
                  required
                  value={newUser.name}
                  onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
                  placeholder="Nama lengkap"
                  className="min-h-[40px] min-w-0 rounded-xl border border-slate-200 px-3 text-xs"
                />
                <input
                  required
                  value={newUser.username}
                  onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                  placeholder="Username"
                  className="min-h-[40px] min-w-0 rounded-xl border border-slate-200 px-3 text-xs"
                />
                <input
                  required
                  type="password"
                  minLength={6}
                  value={newUser.password}
                  onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                  placeholder="Password (min 6)"
                  className="min-h-[40px] min-w-0 rounded-xl border border-slate-200 px-3 text-xs"
                />
                {newUser.role === "kasir" && (
                  <select
                    required
                    value={newUser.branch_id}
                    onChange={(e) => setNewUser({ ...newUser, branch_id: e.target.value })}
                    className="min-h-[40px] min-w-0 rounded-xl border border-slate-200 px-2 text-xs font-semibold"
                  >
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                )}
                <div className="flex gap-2">
                  <select
                    value={newUser.role}
                    onChange={(e) =>
                      setNewUser({
                        ...newUser,
                        role: e.target.value as "owner" | "kasir",
                        branch_id: String(activeBranchId),
                      })
                    }
                    className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-slate-200 px-2 text-xs font-semibold"
                  >
                    <option value="kasir">Kasir</option>
                    <option value="owner">Owner</option>
                  </select>
                  <button
                    type="submit"
                    className="min-h-[40px] shrink-0 rounded-xl bg-[#14532D] px-3 text-xs font-bold text-white hover:bg-[#0D3B1E]"
                  >
                    Tambah
                  </button>
                </div>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* ---------------- Tab: Sesi & Absensi ---------------- */}
      {tab === "sessions" && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-[#14532D]" /> Sesi Aktif
              </h2>
              <button
                type="button"
                onClick={() => void loadSessions()}
                disabled={sessionsLoading}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-[11px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${sessionsLoading ? "animate-spin" : ""}`}
                />
                Muat Ulang
              </button>
            </div>

            {sessionsLoading && sessions.length === 0 ? (
              <p className="text-xs text-slate-500">Memuat sesi aktif...</p>
            ) : sessions.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-500">
                Tidak ada sesi aktif saat ini.
              </p>
            ) : (
              <div className="space-y-2.5">
                {sessions.map((session) => {
                  const isCurrent = session.id === currentUser.session_id;
                  return (
                    <div
                      key={session.id}
                      className="flex flex-col gap-2.5 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-bold text-slate-900">{session.name}</span>
                          <span className="font-mono-num text-slate-500">
                            @{session.username}
                          </span>
                          <span className="rounded-full bg-[#14532D]/10 px-2 py-0.5 text-[10px] font-bold text-[#14532D]">
                            {sessionModeLabel(session.mode)}
                          </span>
                          {isCurrent && (
                            <span className="rounded-full bg-[#F4C414]/30 px-2 py-0.5 text-[10px] font-bold text-[#7A5B00]">
                              Sesi Anda
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Cabang:{" "}
                          <span className="font-semibold text-slate-700">
                            {session.branch_id
                              ? session.branch_name || branchName(session.branch_id)
                              : "Tidak menempati cabang"}
                          </span>{" "}
                          · Mulai {formatDateTimeWib(session.started_at)}
                          {session.valid_for_date
                            ? ` · Berlaku ${formatDateShort(session.valid_for_date)}`
                            : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isCurrent}
                        onClick={() => void forceLogout(session)}
                        title={
                          isCurrent
                            ? "Gunakan tombol Keluar Akun untuk mengakhiri sesi ini."
                            : undefined
                        }
                        className="inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 text-[11px] font-bold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {isCurrent ? "Sesi Ini" : "Paksa Logout"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
            <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="mb-1 flex items-center gap-2 text-sm font-bold text-slate-900">
                  <CalendarOff className="h-4 w-4 text-[#14532D]" /> Absensi & Pengganti Kasir
                </h2>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Tandai kasir tidak hadir pada tanggal tertentu, lalu tugaskan kasir pengganti
                  untuk cabang yang menjadi izin kasir yang absen. Penandaan hari ini langsung
                  mengakhiri sesi kasir tersebut. Laporan kehadiran lengkap dan pengaturan jam
                  kerja ada di halaman Absensi.
                </p>
              </div>
              {onOpenAttendance && (
                <button
                  type="button"
                  onClick={onOpenAttendance}
                  className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 self-start rounded-xl border border-[#14532D]/25 bg-white px-3 text-[11px] font-bold text-[#14532D] hover:bg-emerald-50"
                >
                  <CalendarCheck className="h-3.5 w-3.5" />
                  Buka Halaman Absensi
                </button>
              )}
            </div>

            <form
              onSubmit={handleCreateAbsence}
              className="mb-4 grid gap-2.5 rounded-xl border border-slate-100 bg-slate-50 p-3.5 sm:grid-cols-2 lg:grid-cols-[1fr_150px_1fr_auto]"
            >
              <select
                required
                value={newAbsence.user_id}
                onChange={(e) => setNewAbsence({ ...newAbsence, user_id: e.target.value })}
                className="min-h-[40px] min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold"
              >
                <option value="">Pilih kasir yang absen</option>
                {activeKasirUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} (@{u.username})
                  </option>
                ))}
              </select>
              <input
                type="date"
                required
                value={newAbsence.date}
                onChange={(e) => setNewAbsence({ ...newAbsence, date: e.target.value })}
                className="min-h-[40px] min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold"
              />
              <input
                value={newAbsence.reason}
                onChange={(e) => setNewAbsence({ ...newAbsence, reason: e.target.value })}
                placeholder="Alasan (opsional, max 500)"
                maxLength={500}
                className="min-h-[40px] min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-xs"
              />
              <button
                type="submit"
                disabled={savingAbsence}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#14532D] px-3.5 text-xs font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" />
                {savingAbsence ? "Menyimpan..." : "Tandai Absen"}
              </button>
            </form>

            <div className="mb-3 flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs font-bold text-slate-700">Daftar Absensi Aktif</p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[11px] font-semibold text-slate-500">
                  Filter tanggal
                  <input
                    type="date"
                    value={absenceDateFilter}
                    onChange={(e) => handleAbsenceDateFilter(e.target.value)}
                    className="ml-2 min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700"
                  />
                </label>
                {absenceDateFilter && (
                  <button
                    type="button"
                    onClick={() => handleAbsenceDateFilter("")}
                    className="min-h-[34px] rounded-lg border border-slate-200 px-2.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
                  >
                    Semua Tanggal
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadAbsences()}
                  disabled={absencesLoading}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${absencesLoading ? "animate-spin" : ""}`}
                  />
                  Muat Ulang
                </button>
              </div>
            </div>

            {absencesLoading && absences.length === 0 ? (
              <p className="text-xs text-slate-500">Memuat data absensi...</p>
            ) : absences.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-500">
                Tidak ada penandaan absensi aktif
                {absenceDateFilter ? ` pada ${formatDateShort(absenceDateFilter)}` : ""}.
              </p>
            ) : (
              <div className="space-y-3">
                {absences.map((absence) => {
                  const assignmentOpen = assigningAbsenceId === absence.id;
                  const branchOptions = absenceBranchOptions[absence.id] ?? [];
                  const replacementCandidates = activeKasirUsers.filter(
                    (u) => u.id !== absence.user_id
                  );
                  return (
                    <div
                      key={absence.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs"
                    >
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="font-bold text-slate-900">
                              {absence.cashier_name}
                            </span>
                            <span className="font-mono-num text-slate-500">
                              @{absence.cashier_username}
                            </span>
                            <span className="rounded-full bg-[#E65C1C]/10 px-2 py-0.5 text-[10px] font-bold text-[#E65C1C]">
                              {formatDateShort(absence.absence_date)}
                            </span>
                            {absence.absence_date === getJakartaDateKey() && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                Absen hari ini
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-slate-600">
                            Alasan:{" "}
                            <span className="font-medium text-slate-800">
                              {absence.reason || "Tidak diisi"}
                            </span>
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Ditandai {formatDateTimeWib(absence.marked_at)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void cancelAbsence(absence)}
                          className="inline-flex min-h-[32px] shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Batalkan Absen
                        </button>
                      </div>

                      {absence.substitution_id ? (
                        <div className="mt-3 flex flex-col gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0 text-[11px] text-emerald-900">
                            <p className="font-bold">
                              Pengganti: {absence.replacement_name || "Akun tidak tersedia"}{" "}
                              {absence.replacement_username && (
                                <span className="font-mono-num font-medium">
                                  @{absence.replacement_username}
                                </span>
                              )}
                            </p>
                            <p className="mt-0.5">
                              Cabang:{" "}
                              <span className="font-semibold">
                                {absence.branch_name || branchName(absence.branch_id) || "-"}
                              </span>
                              {absence.assigned_at
                                ? ` · Ditugaskan ${formatDateTimeWib(absence.assigned_at)}`
                                : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void cancelSubstitution(absence)}
                            className="inline-flex min-h-[32px] shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-emerald-300 bg-white px-2.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                          >
                            <X className="h-3.5 w-3.5" />
                            Batalkan Pengganti
                          </button>
                        </div>
                      ) : assignmentOpen ? (
                        <div className="mt-3 rounded-xl border border-[#14532D]/20 bg-white p-3">
                          {loadingAssignmentFor === absence.id ? (
                            <p className="text-[11px] text-slate-500">
                              Memuat pilihan cabang kasir yang absen...
                            </p>
                          ) : (
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
                              <select
                                value={assignmentDraft.replacement_user_id}
                                onChange={(e) =>
                                  setAssignmentDraft((prev) => ({
                                    ...prev,
                                    replacement_user_id: e.target.value,
                                  }))
                                }
                                className="min-h-[38px] min-w-0 rounded-lg border border-slate-200 px-2.5 text-[11px] font-semibold"
                              >
                                <option value="">Pilih kasir pengganti</option>
                                {replacementCandidates.map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.name} (@{u.username})
                                  </option>
                                ))}
                              </select>
                              <select
                                value={assignmentDraft.branch_id}
                                onChange={(e) =>
                                  setAssignmentDraft((prev) => ({
                                    ...prev,
                                    branch_id: e.target.value,
                                  }))
                                }
                                className="min-h-[38px] min-w-0 rounded-lg border border-slate-200 px-2.5 text-[11px] font-semibold"
                              >
                                <option value="">Pilih cabang</option>
                                {branchOptions.map((branch) => (
                                  <option key={branch.id} value={branch.id}>
                                    {branch.name}
                                    {branch.is_primary === 1 ? " (utama)" : ""}
                                  </option>
                                ))}
                              </select>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={savingAssignment}
                                  onClick={() => void saveAssignment(absence)}
                                  className="min-h-[38px] flex-1 rounded-lg bg-[#14532D] px-3 text-[11px] font-bold text-white hover:bg-[#0D3B1E] disabled:opacity-60"
                                >
                                  {savingAssignment ? "Menyimpan..." : "Tugaskan"}
                                </button>
                                <button
                                  type="button"
                                  onClick={closeAssignment}
                                  className="min-h-[38px] rounded-lg border border-slate-200 px-3 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
                                >
                                  Batal
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void openAssignment(absence)}
                          className="mt-3 inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#14532D]/25 bg-white px-3 text-[11px] font-bold text-[#14532D] hover:bg-emerald-50"
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          Tugaskan Pengganti
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ---------------- Tab: Audit Log ---------------- */}
      {tab === "audit" && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs sm:p-5">
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <History className="h-4 w-4 text-[#14532D]" /> Audit Log
              </h2>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Catatan aktivitas login, sesi, izin, absensi, dan pengganti. Hanya baca — tidak ada
                aksi edit atau hapus.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadAudit(true)}
              disabled={auditLoading}
              className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 text-[11px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${auditLoading ? "animate-spin" : ""}`} />
              Muat Ulang
            </button>
          </div>

          <div className="mb-4 flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void loadAudit(true);
              }}
              placeholder="Cari username, aksi, atau detail..."
              className="min-h-[36px] flex-1 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-800"
            />
            <select
              value={auditActionFilter}
              onChange={(e) => {
                const next = e.target.value;
                setAuditActionFilter(next);
                void loadAudit(true, { action: next });
              }}
              className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
            >
              <option value="all">Semua Aksi</option>
              {Object.entries(AUDIT_ACTION_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadAudit(true)}
              className="min-h-[36px] rounded-xl bg-[#14532D] px-3.5 text-xs font-bold text-white hover:bg-[#0D3B1E]"
            >
              Filter
            </button>
          </div>

          {auditLoading && auditLogs.length === 0 ? (
            <p className="text-xs text-slate-500">Memuat audit log...</p>
          ) : auditLogs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-500">
              Belum ada catatan audit.
            </p>
          ) : (
            <>
              <div className="space-y-2.5">
                {auditLogs.map((log) => {
                  const actionLabel = AUDIT_ACTION_LABELS[log.action] || log.action;
                  const actionStyle =
                    AUDIT_ACTION_STYLES[log.action] || "bg-slate-200 text-slate-700";
                  return (
                    <div
                      key={log.id}
                      className="rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-3 text-xs"
                    >
                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${actionStyle}`}
                            >
                              {actionLabel}
                            </span>
                            <span className="font-bold text-slate-900">
                              {log.actor_username}
                            </span>
                            <span className="text-[10px] font-bold uppercase text-slate-400">
                              {log.actor_role}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-600">
                            {log.target_username && (
                              <>
                                Target:{" "}
                                <span className="font-semibold text-slate-800">
                                  @{log.target_username}
                                </span>
                                {" · "}
                              </>
                            )}
                            {log.branch_id !== null && (
                              <>
                                Cabang:{" "}
                                <span className="font-semibold text-slate-800">
                                  {branchName(log.branch_id)}
                                </span>
                                {" · "}
                              </>
                            )}
                            {log.session_id && (
                              <>
                                Sesi:{" "}
                                <span className="font-mono-num">{log.session_id.slice(0, 8)}</span>
                                {" · "}
                              </>
                            )}
                            {formatDateTimeWib(log.created_at)}
                          </p>
                        </div>
                        <span className="font-mono-num shrink-0 text-[10px] text-slate-400">
                          #{log.id}
                        </span>
                      </div>
                      <p className="mt-1.5 break-words rounded-lg bg-white px-2.5 py-1.5 text-[11px] text-slate-600">
                        {formatAuditDetails(log.details_json)}
                      </p>
                    </div>
                  );
                })}
              </div>

              {auditHasMore && (
                <div className="mt-4 text-center">
                  <button
                    type="button"
                    onClick={() => void loadAudit(false)}
                    disabled={auditLoadingMore}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    {auditLoadingMore ? "Memuat..." : "Muat Lebih Banyak"}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
