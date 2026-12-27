import { useEffect, useState } from "react";
import {
  TrendingUp,
  Coins,
  ShoppingBag,
  Clock,
  AlertTriangle,
  Award,
  ArrowDownUp,
  FileSpreadsheet,
} from "lucide-react";
import { apiFetch, formatDateShort, formatQty, formatRp, getStoredToken } from "../lib/api";
import {
  buildReportDelimited,
  buildReportWorkbook,
  downloadTextFile,
  XLSX,
  type ReportExportData,
} from "../lib/spreadsheet";
import type { DashboardData } from "../types";

export function DashboardPage() {
  const [range, setRange] = useState<"today" | "7d" | "30d">("7d");
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<DashboardData>(`/api/reports/dashboard?range=${range}`)
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [range]);

  async function handleExport(format: "xlsx" | "csv" | "tsv") {
    setExporting(true);
    try {
      const token = getStoredToken();
      const res = await fetch(`/api/reports/export-data?range=${range}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Data laporan tidak dapat diambil.");
      const exportData = (await res.json()) as ReportExportData;
      const filename = `laporan-mangtani-${range}`;
      if (format === "xlsx") {
        const workbook = buildReportWorkbook(exportData);
        XLSX.writeFile(workbook, `${filename}.xlsx`, { bookType: "xlsx" });
      } else {
        downloadTextFile(`${filename}.${format}`, buildReportDelimited(exportData, format === "tsv" ? "\t" : ","), format === "tsv" ? "text/tab-separated-values;charset=utf-8" : "text/csv;charset=utf-8");
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal mengekspor laporan.");
    } finally {
      setExporting(false);
    }
  }

  const maxOmzet = Math.max(1, ...(data?.trend.map((t) => t.omzet) ?? [1]));

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-[#0D3B1E]">Dashboard Owner</h1>
          <p className="text-xs text-slate-500">
            Ringkasan performa kios, laba kotor, arus kas & stok menipis
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            {[
              { id: "today", label: "Hari Ini" },
              { id: "7d", label: "7 Hari" },
              { id: "30d", label: "Bulan Ini" },
            ].map((r) => (
              <button
                key={r.id}
                onClick={() => setRange(r.id as typeof range)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  range === r.id
                    ? "bg-[#14532D] text-white"
                    : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
            <FileSpreadsheet className="ml-2 h-3.5 w-3.5 text-[#14532D]" />
            <button disabled={exporting} onClick={() => handleExport("xlsx")} className="rounded-lg px-2 py-1.5 text-xs font-bold text-slate-700 hover:bg-emerald-50 disabled:opacity-50">{exporting ? "..." : "Excel"}</button>
            <button disabled={exporting} onClick={() => handleExport("csv")} className="rounded-lg px-2 py-1.5 text-xs font-bold text-slate-700 hover:bg-emerald-50 disabled:opacity-50">CSV</button>
            <button disabled={exporting} onClick={() => handleExport("tsv")} className="rounded-lg px-2 py-1.5 text-xs font-bold text-slate-700 hover:bg-emerald-50 disabled:opacity-50">Spreadsheet</button>
          </div>
        </div>
      </div>

      {loading || !data ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-200/70" />
          ))}
        </div>
      ) : (
        <>
          {/* 4 Main KPI Cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Total Omzet</span>
                <TrendingUp className="h-4 w-4 text-[#14532D]" />
              </div>
              <div className="font-mono-num mt-2 text-2xl font-extrabold text-[#14532D]">
                {formatRp(data.summary.omzet)}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Laba Kotor (Omzet - HPP)</span>
                <Coins className="h-4 w-4 text-[#F4C414]" />
              </div>
              <div className="font-mono-num mt-2 text-2xl font-extrabold text-emerald-700">
                {formatRp(data.summary.laba_kotor)}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Jumlah Transaksi</span>
                <ShoppingBag className="h-4 w-4 text-slate-400" />
              </div>
              <div className="font-mono-num mt-2 text-2xl font-extrabold text-slate-900">
                {data.summary.jumlah_transaksi}
              </div>
            </div>

            <div className="rounded-2xl border border-amber-200/80 bg-amber-50/50 p-4 shadow-2xs">
              <div className="flex items-center justify-between text-xs font-semibold text-amber-900">
                <span>Piutang Kasbon Aktif</span>
                <Clock className="h-4 w-4 text-[#E65C1C]" />
              </div>
              <div className="font-mono-num mt-2 text-2xl font-extrabold text-[#E65C1C]">
                {formatRp(data.summary.total_piutang)}
              </div>
            </div>
          </div>

          {/* Trend Chart & Cashflow */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs lg:col-span-2">
              <h2 className="mb-4 text-sm font-bold text-slate-900">Tren Penjualan Harian</h2>
              {data.trend.length === 0 ? (
                <div className="flex h-44 items-center justify-center text-xs text-slate-400">
                  Belum ada data penjualan pada periode ini.
                </div>
              ) : (
                <div className="flex h-52 items-end gap-3 border-b border-slate-200 px-2 pt-6 pb-2">
                  {data.trend.map((t) => {
                    const pct = Math.max(10, Math.round((t.omzet / maxOmzet) * 100));
                    const shortAmt =
                      t.omzet >= 1_000_000
                        ? `${(t.omzet / 1_000_000).toFixed(1).replace(".0", "")}jt`
                        : `${Math.round(t.omzet / 1000)}rb`;
                    return (
                      <div key={t.date} className="group flex flex-1 flex-col items-center gap-1.5">
                        <span className="font-mono-num text-[10px] font-bold text-[#14532D]">
                          {shortAmt}
                        </span>
                        <div className="relative flex h-32 w-full items-end justify-center">
                          <div
                            style={{ height: `${pct}%` }}
                            className="w-full max-w-[44px] rounded-t-xl bg-[#14532D] transition-all group-hover:bg-[#F4C414]"
                            title={`${formatDateShort(t.date)}: ${formatRp(t.omzet)} (${t.count} trx)`}
                          />
                        </div>
                        <span className="font-mono-num text-[10px] font-medium text-slate-500">
                          {t.date.slice(5)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Cashflow */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs">
              <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900">
                <ArrowDownUp className="h-4 w-4 text-[#14532D]" /> Arus Kas Ringkas
              </h2>
              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Penjualan Tunai & DP</span>
                  <span className="font-mono-num font-bold text-slate-800">
                    {formatRp(data.cashflow.tunai)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">QRIS / Transfer</span>
                  <span className="font-mono-num font-bold text-slate-800">
                    {formatRp(data.cashflow.qris_transfer)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Pelunasan Kasbon</span>
                  <span className="font-mono-num font-bold text-emerald-700">
                    +{formatRp(data.cashflow.pelunasan_kasbon)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Pengeluaran Kios</span>
                  <span className="font-mono-num font-bold text-[#E65C1C]">
                    -{formatRp(data.cashflow.pengeluaran)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-100 pt-2.5 text-sm font-extrabold">
                  <span className="text-[#0D3B1E]">Arus Kas Bersih</span>
                  <span className="font-mono-num text-[#14532D]">
                    {formatRp(data.cashflow.arus_kas_bersih)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Top Products & Alerts */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Top 5 Products */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
                <Award className="h-4 w-4 text-[#F4C414]" /> Top 5 Produk Terlaris
              </h2>
              <div className="space-y-2.5">
                {data.top_products.length === 0 ? (
                  <p className="text-xs text-slate-400">Belum ada data.</p>
                ) : (
                  data.top_products.map((p, idx) => (
                    <div
                      key={p.product_id}
                      className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#14532D] text-[11px] font-bold text-white">
                          {idx + 1}
                        </span>
                        <div>
                          <span className="block font-bold text-slate-800">{p.product_name}</span>
                          <span className="font-mono-num text-[11px] text-slate-500">
                            Terjual: {formatQty(p.total_base_qty)} {p.base_unit}
                          </span>
                        </div>
                      </div>
                      <span className="font-mono-num font-bold text-[#14532D]">
                        {formatRp(p.total_revenue)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Low Stock & Overdue Kasbon */}
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#E65C1C]/25 bg-white p-5 shadow-2xs">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-[#E65C1C]">
                  <AlertTriangle className="h-4 w-4" /> Peringatan Stok Menipis ({data.low_stock.length})
                </h2>
                <div className="space-y-2">
                  {data.low_stock.length === 0 ? (
                    <p className="text-xs text-emerald-700">Semua stok barang masih aman.</p>
                  ) : (
                    data.low_stock.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between rounded-xl bg-[#E65C1C]/5 px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-bold text-slate-800">{item.name}</span>
                          <span className="block text-[11px] text-slate-500">
                            Min: {formatQty(item.min_stock_base)} {item.base_unit}
                          </span>
                        </div>
                        <span className="font-mono-num font-extrabold text-[#E65C1C]">
                          Sisa {formatQty(item.stock_base)} {item.base_unit}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {data.overdue_kasbon.length > 0 && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-5 shadow-2xs">
                  <h2 className="mb-3 text-sm font-bold text-amber-900">
                    Kasbon Jatuh Tempo ({data.overdue_kasbon.length})
                  </h2>
                  <div className="space-y-2">
                    {data.overdue_kasbon.map((k) => (
                      <div
                        key={k.id}
                        className="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-xs shadow-2xs"
                      >
                        <div>
                          <span className="font-bold text-slate-800">{k.customer_name}</span>
                          <span className="block text-[11px] text-slate-500">
                            {k.invoice_no} · Tempo {formatDateShort(k.due_date)}
                          </span>
                        </div>
                        <span className="font-mono-num font-bold text-[#E65C1C]">
                          {formatRp(k.remaining)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
