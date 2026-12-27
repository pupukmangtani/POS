import { MessageCircle, Printer, X, CheckCircle2, Clock, Ban } from "lucide-react";
import type { StoreSettings, Transaction, TransactionItem } from "../types";
import {
  buildWhatsAppReceiptUrl,
  formatDateShort,
  formatDateTimeWib,
  formatQty,
  formatRp,
} from "../lib/api";

interface ReceiptModalProps {
  transaction: Transaction;
  items: TransactionItem[];
  settings?: Partial<StoreSettings>;
  onClose: () => void;
}

export function ReceiptModal({ transaction, items, settings, onClose }: ReceiptModalProps) {
  const waUrl = buildWhatsAppReceiptUrl(transaction, items, settings);
  const remaining = Math.max(0, transaction.total - transaction.paid_amount);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Modal Header */}
        <div className="no-print flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            {transaction.status === "lunas" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" /> LUNAS
              </span>
            )}
            {transaction.status === "kasbon" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">
                <Clock className="h-3.5 w-3.5" /> KASBON
              </span>
            )}
            {transaction.status === "void" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700">
                <Ban className="h-3.5 w-3.5" /> VOID
              </span>
            )}
            <span className="text-sm font-semibold text-slate-700">Struk Digital</span>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label="Tutup struk"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Printable Receipt Body */}
        <div className="overflow-y-auto bg-slate-50/70 p-4 sm:p-5">
          <div
            id="printable-receipt"
            className="mx-auto rounded-xl border border-slate-200/80 bg-white p-5 shadow-xs"
          >
            {/* Store Header */}
            <div className="border-b border-dashed border-slate-300 pb-4 text-center">
              <img
                src="/mangtani_logo.png"
                alt="Mangtani"
                className="mx-auto mb-2 h-14 w-14 rounded-full object-contain"
              />
              <h3 className="text-base font-bold text-[#0D3B1E]">
                {settings?.store_name || "Mangtani — Supply Farming"}
              </h3>
              <p className="text-xs text-slate-500">
                {settings?.store_address || "Jl. Palasari, Cibiru, Kota Bandung"}
              </p>
              {settings?.store_phone && (
                <p className="text-xs text-slate-500">WA: {settings.store_phone}</p>
              )}
            </div>

            {/* Invoice Meta */}
            <div className="space-y-1 border-b border-dashed border-slate-300 py-3 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">No. Invoice</span>
                <span className="font-mono-num font-semibold text-slate-800">
                  {transaction.invoice_no}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Waktu</span>
                <span className="text-slate-700">{formatDateTimeWib(transaction.created_at)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Kasir</span>
                <span className="text-slate-700">{transaction.cashier_name}</span>
              </div>
              {transaction.customer_name && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Pelanggan</span>
                  <span className="font-medium text-slate-800">{transaction.customer_name}</span>
                </div>
              )}
            </div>

            {/* Items */}
            <div className="space-y-2.5 border-b border-dashed border-slate-300 py-3">
              {items.map((it) => (
                <div key={it.id} className="text-xs">
                  <div className="font-semibold text-slate-800">{it.product_name}</div>
                  <div className="mt-0.5 flex justify-between text-slate-600">
                    <span>
                      {formatQty(it.qty)} {it.unit_name} × {formatRp(it.unit_price)}
                    </span>
                    <span className="font-mono-num font-semibold text-slate-900">
                      {formatRp(it.subtotal)}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Totals */}
            <div className="space-y-1.5 py-3 text-xs">
              {transaction.discount > 0 && (
                <>
                  <div className="flex justify-between text-slate-500">
                    <span>Subtotal</span>
                    <span className="font-mono-num">{formatRp(transaction.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700">
                    <span>Diskon</span>
                    <span className="font-mono-num">-{formatRp(transaction.discount)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between border-t border-slate-100 pt-1.5 text-sm font-bold text-slate-900">
                <span>TOTAL</span>
                <span className="font-mono-num text-[#14532D]">{formatRp(transaction.total)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Dibayar ({transaction.payment_method.toUpperCase().replace("_", " ")})</span>
                <span className="font-mono-num font-medium">{formatRp(transaction.paid_amount)}</span>
              </div>
              {transaction.status === "kasbon" && remaining > 0 && (
                <div className="flex justify-between rounded-lg bg-[#E65C1C]/10 px-2.5 py-1.5 font-semibold text-[#E65C1C]">
                  <span>Sisa Kasbon</span>
                  <span className="font-mono-num">{formatRp(remaining)}</span>
                </div>
              )}
              {transaction.due_date && transaction.status === "kasbon" && (
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span>Jatuh Tempo</span>
                  <span className="font-medium text-slate-700">
                    {formatDateShort(transaction.due_date)}
                  </span>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="border-t border-dashed border-slate-300 pt-3 text-center text-[11px] text-slate-500">
              <p className="font-semibold text-[#14532D]">
                "{settings?.store_tagline || "Tumbuh Bersama Petani"}"
              </p>
              <p className="mt-0.5">Terima kasih atas kepercayaan Anda.</p>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="no-print flex flex-col gap-2 border-t border-slate-100 bg-white p-4 sm:flex-row">
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#14532D] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#0D3B1E]"
          >
            <MessageCircle className="h-4 w-4" />
            Kirim Struk ke WhatsApp
          </a>
          <button
            onClick={() => window.print()}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Printer className="h-4 w-4" />
            Cetak Struk
          </button>
        </div>
      </div>
    </div>
  );
}
