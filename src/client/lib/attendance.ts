import { getJakartaDateKey } from "./api";
import type { AttendanceStatus } from "../types";

export const ATTENDANCE_STATUS_VALUES: AttendanceStatus[] = [
  "hadir",
  "terlambat",
  "izin",
  "sakit",
  "libur",
  "setengah_hari",
  "tidak_hadir",
];

export const LOCKING_ATTENDANCE_STATUSES: AttendanceStatus[] = [
  "izin",
  "sakit",
  "tidak_hadir",
];

export const ATTENDANCE_STATUS_META: Record<
  AttendanceStatus,
  { label: string; className: string }
> = {
  hadir: {
    label: "Hadir",
    className: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  terlambat: {
    label: "Terlambat",
    className: "border-amber-200 bg-amber-50 text-amber-800",
  },
  izin: {
    label: "Izin",
    className: "border-sky-200 bg-sky-50 text-sky-700",
  },
  sakit: {
    label: "Sakit",
    className: "border-rose-200 bg-rose-50 text-rose-700",
  },
  libur: {
    label: "Libur",
    className: "border-slate-200 bg-slate-100 text-slate-700",
  },
  setengah_hari: {
    label: "Setengah Hari",
    className: "border-violet-200 bg-violet-50 text-violet-700",
  },
  tidak_hadir: {
    label: "Tidak Hadir",
    className: "border-red-200 bg-red-50 text-red-700",
  },
};

export const WORK_DAY_BITS: Array<{ bit: number; label: string }> = [
  { bit: 1, label: "Senin" },
  { bit: 2, label: "Selasa" },
  { bit: 4, label: "Rabu" },
  { bit: 8, label: "Kamis" },
  { bit: 16, label: "Jumat" },
  { bit: 32, label: "Sabtu" },
  { bit: 64, label: "Minggu" },
];

export function isLockingAttendanceStatus(status: AttendanceStatus): boolean {
  return LOCKING_ATTENDANCE_STATUSES.includes(status);
}

const TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const DATE_FORMATTER = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  weekday: "short",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

export function formatTimeWib(iso: string | null | undefined): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${TIME_FORMATTER.format(date)} WIB`;
}

export function formatTimeWibOrLabel(
  iso: string | null | undefined,
  emptyLabel: string
): string {
  if (!iso) return emptyLabel;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${TIME_FORMATTER.format(date)} WIB`;
}

export function formatAttendanceDate(dateKey: string): string {
  if (!dateKey) return "-";
  const date = new Date(`${dateKey}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return dateKey;
  return DATE_FORMATTER.format(date);
}

export function formatDurationMinutes(minutes: number | null | undefined): string {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours <= 0) return `${rest} mnt`;
  if (rest === 0) return `${hours} j`;
  return `${hours} j ${rest} mnt`;
}

export function isoToWibLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Map(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}T${parts.get(
    "hour"
  )}:${parts.get("minute")}`;
}

export function wibLocalInputToIso(value: string): string | null {
  if (!value) return null;
  const normalized = value.length >= 16 ? value.slice(0, 16) : value;
  const date = new Date(`${normalized}:00+07:00`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function sameInstant(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const aMs = new Date(a).getTime();
  const bMs = new Date(b).getTime();
  if (Number.isNaN(aMs) || Number.isNaN(bMs)) return a === b;
  return aMs === bMs;
}

export function formatDateKeyRange(days: number, todayKey = getJakartaDateKey()): {
  from: string;
  to: string;
} {
  const today = new Date(`${todayKey}T00:00:00+07:00`);
  const fromDate = new Date(today.getTime() - (Math.max(1, days) - 1) * 86400000);
  return { from: getJakartaDateKey(fromDate), to: todayKey };
}

export function monthRange(monthValue: string): { from: string; to: string } | null {
  if (!/^\d{4}-\d{2}$/.test(monthValue)) return null;
  const [year, month] = monthValue.split("-").map(Number);
  if (!year || !month || month < 1 || month > 12) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    from: `${monthValue}-01`,
    to: `${monthValue}-${String(lastDay).padStart(2, "0")}`,
  };
}

export function checkoutSourceLabel(source: string | null | undefined): string {
  switch (source) {
    case "logout":
      return "Logout kasir";
    case "force_logout":
      return "Paksa logout owner";
    case "last_activity":
      return "Perkiraan aktivitas terakhir";
    case "owner_correction":
      return "Koreksi owner";
    case "midnight":
      return "Batas tengah malam WIB";
    default:
      return source ? source.replace(/_/g, " ") : "-";
  }
}

export function endReasonLabel(reason: string | null | undefined): string {
  switch (reason) {
    case "logout":
      return "Logout";
    case "force_logout":
      return "Dipaksa logout owner";
    case "date_expired":
      return "Sesi melewati hari WIB";
    case "token_expired":
      return "Token kedaluwarsa";
    case "permission_revoked":
      return "Izin cabang dicabut";
    case "account_deactivated":
      return "Akun dinonaktifkan";
    case "substitution_cancelled":
      return "Pengganti dibatalkan";
    case "absence_cancelled":
      return "Absensi dibatalkan";
    case "cashier_absent":
      return "Kasir ditandai absen";
    case "session_access_revoked":
      return "Akses sesi dicabut";
    case "session_expired":
      return "Sesi kedaluwarsa";
    default:
      return reason ? reason.replace(/_/g, " ") : "Masih aktif";
  }
}

export function attendanceFieldLabel(field: string): string {
  switch (field) {
    case "status":
      return "Status";
    case "check_in_at":
      return "Jam masuk";
    case "check_out_at":
      return "Jam keluar";
    case "note":
      return "Catatan";
    default:
      return field.replace(/_/g, " ");
  }
}

export function formatAttendanceEditValue(
  field: string,
  value: string | null | undefined
): string {
  if (value === null || value === undefined || value === "") return "(kosong)";
  if (field === "status" && value in ATTENDANCE_STATUS_META) {
    return ATTENDANCE_STATUS_META[value as AttendanceStatus].label;
  }
  if (field === "check_in_at" || field === "check_out_at") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      return `${new Intl.DateTimeFormat("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(date)} WIB`;
    }
  }
  return value;
}

export function todayMonthValue(): string {
  return getJakartaDateKey().slice(0, 7);
}
