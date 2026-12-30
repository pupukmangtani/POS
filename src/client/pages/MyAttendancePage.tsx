import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, MapPin, RefreshCw } from "lucide-react";
import { apiFetch } from "../lib/api";
import {
  ATTENDANCE_STATUS_META,
  formatAttendanceDate,
  formatDurationMinutes,
  formatTimeWib,
  formatTimeWibOrLabel,
  monthRange,
  todayMonthValue,
} from "../lib/attendance";
import type { AttendanceMyDay } from "../types";

function MyDayBranches({ day }: { day: AttendanceMyDay }) {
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
  if (unique.length === 0) return <span className="text-slate-400">-</span>;
  if (unique.length === 1) return <span className="break-words">{unique[0]}</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
        {unique.length} cabang
      </span>
      <span className="break-words text-[11px] text-slate-600">{unique.join(" · ")}</span>
    </span>
  );
}

export function MyAttendancePage() {
  const [month, setMonth] = useState(todayMonthValue());
  const [days, setDays] = useState<AttendanceMyDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const range = monthRange(month);
    if (!range) {
      setDays([]);
      setError("Pilih bulan terlebih dahulu.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch<{ range: { from: string; to: string }; days: AttendanceMyDay[] }>(
        `/api/attendance/me?from=${range.from}&to=${range.to}`
      );
      setDays(res.days);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat riwayat kehadiran.");
      setDays([]);
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalDuration = useMemo(
    () => days.reduce((sum, day) => sum + (Number(day.total_minutes) || 0), 0),
    [days]
  );

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-lg font-extrabold text-[#0D3B1E] sm:text-xl">
            <CalendarDays className="h-5 w-5 shrink-0 text-[#14532D]" />
            Absensi Saya
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Riwayat kehadiran Anda sendiri. Halaman ini hanya bisa dibaca.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-600">
            Bulan
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 outline-none focus:border-[#14532D]"
            />
          </label>
          <button
            type="button"
            onClick={() => setMonth(todayMonthValue())}
            className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            Bulan Ini
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Muat Ulang
          </button>
        </div>
      </div>

      {!loading && !error && days.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 text-xs text-slate-600 shadow-2xs">
          <span>
            <strong className="font-mono-num text-slate-900">{days.length}</strong> hari tercatat
          </span>
          <span className="text-slate-300">·</span>
          <span>
            Total durasi kerja{" "}
            <strong className="font-mono-num text-slate-900">
              {formatDurationMinutes(totalDuration)}
            </strong>
          </span>
        </div>
      )}

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[34px] rounded-lg border border-red-200 bg-white px-3 text-[11px] font-bold text-red-700 hover:bg-red-100"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {loading && days.length === 0 ? (
        <div className="space-y-2.5">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-28 animate-pulse rounded-2xl bg-slate-200/70" />
          ))}
        </div>
      ) : !error && days.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center">
          <CalendarDays className="h-7 w-7 text-slate-300" />
          <p className="text-sm font-bold text-slate-600">Belum ada riwayat kehadiran</p>
          <p className="text-xs text-slate-400">
            Kehadiran tercatat otomatis saat Anda login pada tanggal tersebut.
          </p>
        </div>
      ) : days.length > 0 ? (
        <div className="space-y-2.5">
          {days.map((day) => {
            const meta = ATTENDANCE_STATUS_META[day.status];
            const estimated =
              day.checkout_source === "last_activity" ||
              day.checkout_source === "midnight";
            return (
              <article
                key={day.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono-num text-xs font-bold text-slate-900">
                      {formatAttendanceDate(day.work_date)}
                    </p>
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-slate-600">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#14532D]" />
                      <MyDayBranches day={day} />
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${meta.className}`}
                  >
                    {meta.label}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-[11px] sm:grid-cols-4">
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

                {(day.needs_review === 1 || estimated) && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {day.needs_review === 1 && (
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        Perlu koreksi owner
                      </span>
                    )}
                    {estimated && (
                      <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                        Perkiraan jam keluar
                      </span>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
