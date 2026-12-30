import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, ChevronRight, RefreshCw, Wallet, X } from "lucide-react";
import { formatDateTimeWib, formatRp } from "../lib/api";
import {
  fetchMyPayroll,
  fetchMyPayrolls,
  formatAdjustmentType,
  formatPayrollPeriod,
  formatSalaryType,
} from "../lib/payroll";
import type {
  Payroll,
  PayrollComponents,
  PayrollSummary,
  User,
} from "../types";

function SlipComponents({ components }: { components: PayrollComponents }) {
  const rows = [
    ["Gaji dasar", components.salary_base_rupiah],
    ["Uang makan", components.meal_allowance_rupiah],
    ["Transport", components.transport_allowance_rupiah],
    ["Lembur", components.overtime_rupiah],
    ["Bonus", components.bonus_rupiah],
    ["Potongan", -components.deductions_rupiah],
    [
      "Pembulatan Rp100",
      components.rounding_adjustment_rupiah,
    ],
  ] as const;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="text-xs font-extrabold text-slate-800">Rincian Komponen</h3>
      <div className="mt-2">
        {rows.map(([label, amount]) => (
          <div
            key={label}
            className="flex items-center justify-between gap-3 border-b border-slate-100 py-2 last:border-b-0"
          >
            <span className="text-xs text-slate-600">{label}</span>
            <span className="shrink-0 font-mono-num text-xs font-semibold text-slate-800">
              {amount < 0 ? "-" : amount > 0 && label === "Pembulatan Rp100" ? "+" : ""}
              {formatRp(Math.abs(amount))}
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-3">
          <span className="text-xs font-extrabold text-[#0D3B1E]">Total akhir</span>
          <span className="font-mono-num text-sm font-extrabold text-[#0D3B1E]">
            {formatRp(components.total_rupiah)}
          </span>
        </div>
      </div>
    </div>
  );
}

function SlipAttendance({ summary }: { summary: PayrollSummary }) {
  const rows = [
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
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="mb-3 text-xs font-extrabold text-slate-800">
        Ringkasan Absensi · {summary.total_weight} bobot/shift
      </h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {rows.map(([label, count]) => (
          <div key={label} className="rounded-xl bg-slate-50 px-3 py-2">
            <p className="text-[10px] text-slate-500">{label}</p>
            <p className="mt-0.5 font-mono-num text-sm font-bold text-slate-900">{count}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[10px] text-slate-500">
        Hari tunjangan: {summary.allowance_days}
        {summary.denominator_workdays !== null
          ? ` · Denominator: ${summary.denominator_workdays} hari kerja`
          : ""}
      </p>
    </div>
  );
}

export function MyPayrollPage({ user }: { user: User }) {
  const [payrolls, setPayrolls] = useState<Payroll[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Payroll | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  const loadPayrolls = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setPayrolls(await fetchMyPayrolls());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat slip gaji.");
      setPayrolls([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPayrolls();
  }, [loadPayrolls]);

  async function openDetail(payrollId: number) {
    setDetailId(payrollId);
    setDetail(null);
    setDetailError("");
    setDetailLoading(true);
    try {
      setDetail(await fetchMyPayroll(payrollId));
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Gagal memuat slip gaji.");
    } finally {
      setDetailLoading(false);
    }
  }

  function closeDetail() {
    setDetailId(null);
    setDetail(null);
    setDetailError("");
  }

  const snapshot = detail?.snapshot ?? null;
  const summary = snapshot?.summary ?? detail?.summary;
  const components = snapshot?.components ?? detail?.components;
  const adjustments = snapshot?.adjustments ?? detail?.adjustments ?? [];
  const total = snapshot?.total_rupiah ?? detail?.total_rupiah ?? 0;
  const profile = snapshot?.profile ?? detail?.profile;

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-lg font-extrabold text-[#0D3B1E] sm:text-xl">
            <Wallet className="h-5 w-5 shrink-0 text-[#14532D]" />
            Slip Gaji
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Slip payroll milik Anda yang sudah dibayar. Data hanya-baca.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadPayrolls()}
          disabled={loading}
          className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Muat Ulang
        </button>
      </header>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadPayrolls()}
            className="min-h-[36px] rounded-lg border border-red-200 bg-white px-3 text-[11px] font-bold"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {loading && payrolls.length === 0 ? (
        <div className="space-y-2.5">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="h-24 animate-pulse rounded-2xl bg-slate-200/70" />
          ))}
        </div>
      ) : error ? null : payrolls.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-12 text-center">
          <Wallet className="h-8 w-8 text-slate-300" />
          <p className="text-sm font-bold text-slate-600">Belum ada slip gaji dibayar</p>
          <p className="max-w-sm text-xs leading-relaxed text-slate-400">
            Slip akan muncul di sini setelah owner menyelesaikan dan membayar payroll Anda.
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-2.5 lg:hidden">
            {payrolls.map((payroll) => (
              <button
                key={payroll.id}
                type="button"
                onClick={() => void openDetail(payroll.id)}
                className="w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs hover:border-[#14532D]/40"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono-num text-xs font-bold text-slate-500">
                      {formatPayrollPeriod(payroll.period)}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-slate-600">
                      {formatSalaryType(payroll.profile.salary_type)}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700">
                    <BadgeCheck className="h-3 w-3" />
                    Dibayar
                  </span>
                </div>
                <div className="mt-3 flex items-end justify-between gap-2">
                  <div>
                    <p className="font-mono-num text-base font-extrabold text-[#0D3B1E]">
                      {formatRp(payroll.total_rupiah)}
                    </p>
                    <p className="mt-1 text-[10px] text-slate-500">
                      {payroll.paid_at ? `Dibayar ${formatDateTimeWib(payroll.paid_at)}` : "-"}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                </div>
              </button>
            ))}
          </div>
          <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs lg:block">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Periode</th>
                  <th className="px-3 py-3">Jenis gaji</th>
                  <th className="px-3 py-3">Tanggal dibayar</th>
                  <th className="px-3 py-3">Total</th>
                  <th className="px-4 py-3 text-right">Slip</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payrolls.map((payroll) => (
                  <tr key={payroll.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      {formatPayrollPeriod(payroll.period)}
                    </td>
                    <td className="px-3 py-3">{formatSalaryType(payroll.profile.salary_type)}</td>
                    <td className="px-3 py-3 text-slate-600">
                      {payroll.paid_at ? formatDateTimeWib(payroll.paid_at) : "-"}
                    </td>
                    <td className="px-3 py-3 font-mono-num font-extrabold text-[#0D3B1E]">
                      {formatRp(payroll.total_rupiah)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void openDetail(payroll.id)}
                        className="min-h-[36px] rounded-lg border border-[#14532D]/20 px-3 text-[11px] font-bold text-[#14532D] hover:bg-[#14532D]/5"
                      >
                        Lihat Slip
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {detailId !== null && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={closeDetail}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Detail slip gaji"
            className="flex max-h-[96dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#14532D]">
                  Slip Gaji · Pribadi
                </p>
                <h2 className="mt-0.5 break-words text-base font-extrabold text-slate-900">
                  {detail ? formatPayrollPeriod(detail.period) : "Memuat slip..."}
                </h2>
                <p className="mt-0.5 break-words text-xs text-slate-500">
                  {user.name} · @{user.username}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {detail && (
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700">
                    Terkunci · Dibayar
                  </span>
                )}
                <button
                  type="button"
                  onClick={closeDetail}
                  aria-label="Tutup slip gaji"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </header>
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
              ) : detail && summary && components && profile ? (
                <>
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-[10px] font-semibold text-emerald-800">
                          Total dibayarkan
                        </p>
                        <p className="mt-1 font-mono-num text-2xl font-extrabold text-emerald-950">
                          {formatRp(total)}
                        </p>
                      </div>
                      <div className="text-right text-[11px] text-emerald-900">
                        <p className="font-semibold">
                          Dibayar {detail.paid_at ? formatDateTimeWib(detail.paid_at) : "-"}
                        </p>
                        <p className="mt-1">{formatSalaryType(profile.salary_type)}</p>
                      </div>
                    </div>
                  </div>
                  <SlipAttendance summary={summary} />
                  <SlipComponents components={components} />
                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <h3 className="text-xs font-extrabold text-slate-800">Penyesuaian</h3>
                    {adjustments.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">Tidak ada penyesuaian manual.</p>
                    ) : (
                      <div className="mt-2 space-y-2">
                        {adjustments.map((adjustment) => (
                          <div
                            key={adjustment.id}
                            className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-800">
                                {formatAdjustmentType(adjustment.adjustment_type)}
                              </p>
                              <p className="mt-0.5 break-words text-[11px] text-slate-600">
                                {adjustment.reason}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 font-mono-num text-xs font-bold ${
                                adjustment.adjustment_type === "deduction"
                                  ? "text-rose-700"
                                  : "text-emerald-700"
                              }`}
                            >
                              {adjustment.adjustment_type === "deduction" ? "-" : "+"}
                              {formatRp(adjustment.amount_rupiah)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
            <footer className="flex justify-end border-t border-slate-200 px-4 py-3 sm:px-5">
              <button
                type="button"
                onClick={closeDetail}
                className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
              >
                Tutup
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
