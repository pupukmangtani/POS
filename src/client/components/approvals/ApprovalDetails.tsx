import {
  asPricePayload,
  asProductPayload,
  fallbackEntries,
  formatRupiah,
  parseApprovalPayload,
} from "../../lib/approvalCatalog";

function Diff({ oldValue, newValue }: { oldValue: number; newValue: number }) {
  const delta = newValue - oldValue;
  return (
    <span className={`font-mono-num text-[10px] font-bold ${delta > 0 ? "text-emerald-700" : "text-red-600"}`}>
      {delta > 0 ? "▲" : "▼"} {formatRupiah(Math.abs(delta))}
    </span>
  );
}

// Detail aman: selalu fallback ke ringkasan/key-value lama jika payload
// bukan bentuk terstruktur yang diharapkan.
export function ApprovalDetails({ payloadJson, requestType }: { payloadJson: string; requestType: string }) {
  const payload = parseApprovalPayload(payloadJson);

  if (requestType === "price_change") {
    const p = asPricePayload(payload);
    const items = p?.items ?? [];
    if (items.length === 0) return <Fallback payload={payload} />;
    return (
      <div className="mt-2 space-y-1.5">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Perubahan harga global setelah disetujui</p>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[460px] text-left text-[11px]">
            <thead className="bg-slate-50 text-[9px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-2.5 py-2">Produk</th>
                <th className="px-2.5 py-2">Satuan</th>
                <th className="px-2.5 py-2 text-right">Lama</th>
                <th className="px-2.5 py-2 text-right">Baru</th>
                <th className="px-2.5 py-2 text-right">Selisih</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, idx) => {
                const oldP = Number(it.old_sell_price ?? 0);
                const newP = Number(it.new_sell_price ?? 0);
                return (
                  <tr key={`${it.unit_id}-${idx}`} className="border-t border-slate-100">
                    <td className="px-2.5 py-2 font-bold text-slate-700">{it.product_name ?? `#${it.product_id}`}</td>
                    <td className="px-2.5 py-2 text-slate-600">{it.unit_name ?? `#${it.unit_id}`}</td>
                    <td className="font-mono-num px-2.5 py-2 text-right text-slate-500">{formatRupiah(oldP)}</td>
                    <td className="font-mono-num px-2.5 py-2 text-right font-extrabold text-[#14532D]">{formatRupiah(newP)}</td>
                    <td className="px-2.5 py-2 text-right"><Diff oldValue={oldP} newValue={newP} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (requestType === "new_category") {
    const name = typeof payload.name === "string" ? payload.name : "";
    if (!name) return <Fallback payload={payload} />;
    return (
      <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Kategori diusulkan</span>
        <p className="text-sm font-extrabold text-[#14532D]">{name}</p>
      </div>
    );
  }

  if (requestType === "new_product") {
    const p = asProductPayload(payload);
    if (!p || !p.name || !p.sku) return <Fallback payload={payload} />;
    const units = Array.isArray(p.units) ? p.units : [];
    return (
      <div className="mt-2 space-y-2">
        <div className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-[11px] sm:grid-cols-2">
          <Info label="Nama" value={p.name} strong />
          <Info label="SKU" value={p.sku} mono />
          <Info label="Kategori ID" value={String(p.category_id ?? "-")} />
          <Info label="Satuan dasar" value={p.base_unit ?? "-"} />
          <Info label="Minimal stok" value={String(p.min_stock ?? 0)} mono />
          {p.image_url ? (
            <div className="min-w-0">
              <span className="text-[9px] font-bold uppercase text-slate-400">Gambar</span>
              <a href={String(p.image_url)} target="_blank" rel="noreferrer" className="block truncate font-bold text-sky-700 hover:underline">
                {String(p.image_url)}
              </a>
            </div>
          ) : null}
          {p.notes ? <Info label="Catatan" value={String(p.notes)} /> : null}
        </div>
        {units.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[380px] text-left text-[11px]">
              <thead className="bg-slate-50 text-[9px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-2.5 py-2">Satuan</th>
                  <th className="px-2.5 py-2 text-right">Konversi</th>
                  <th className="px-2.5 py-2 text-right">Harga jual</th>
                </tr>
              </thead>
              <tbody>
                {units.map((u, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="px-2.5 py-2 font-bold text-slate-700">{u.unit_name}</td>
                    <td className="font-mono-num px-2.5 py-2 text-right text-slate-600">{String(u.conversion_qty)}</td>
                    <td className="font-mono-num px-2.5 py-2 text-right font-extrabold text-[#14532D]">{formatRupiah(u.sell_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="rounded-lg bg-[#14532D]/5 px-2.5 py-1.5 text-[10px] font-semibold text-[#14532D]">
          Setelah disetujui: produk aktif dengan stok &amp; HPP 0 di seluruh cabang; tanpa stok awal, harga beli, atau stok masuk.
        </p>
      </div>
    );
  }

  return <Fallback payload={payload} />;
}

function Info({ label, value, strong, mono }: { label: string; value: string; strong?: boolean; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <span className="text-[9px] font-bold uppercase text-slate-400">{label}</span>
      <p className={`truncate text-slate-800 ${strong ? "text-xs font-extrabold" : "font-semibold"} ${mono ? "font-mono-num" : ""}`}>{value}</p>
    </div>
  );
}

function Fallback({ payload }: { payload: Record<string, unknown> }) {
  const entries = fallbackEntries(payload);
  if (entries.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {entries.map(([k, v]) => (
        <span key={k} className="rounded-lg bg-slate-50 px-2 py-1 text-[11px] text-slate-600 ring-1 ring-slate-200/70">
          <span className="font-semibold text-slate-700">{k}:</span> {v}
        </span>
      ))}
    </div>
  );
}
