# AGENTS.md — Mangtani POS & Back Office

Panduan konteks proyek untuk AI coding agents (Cursor, Claude Code, Codex, Copilot, Antigravity, dll.) yang melanjutkan pengembangan repository ini.

## 1. Arsitektur & Stack
- **Fullstack Single-Worker:** Vite + React 19 + Tailwind CSS v4 (`src/client/`) di-serve melalui Cloudflare Workers Static Assets, bersama API backend Hono (`src/worker/`) dalam satu deployment (`wrangler.jsonc` + `@cloudflare/vite-plugin`).
- **Database:** Cloudflare D1 (`DB` binding, `mangtani-db`). Semua perubahan skema wajib dibuat sebagai file migrasi baru berurutan di `migrations/` (misal `0004_...sql`).
- **Autentikasi:** Stateless JWT (HMAC-SHA256) dan password hashing PBKDF2 menggunakan Web Crypto API di `src/worker/lib/auth.ts`. Secret produksi disimpan via `wrangler secret put JWT_SECRET`.

## 2. Aturan Bisnis & RBAC yang Wajib Dijaga
- **Hanya 2 Role:** `owner` dan `kasir`.
- **Pembatasan `kasir`:**
  - **TIDAK BOLEH** menerima/melihat `cost_price_per_base` (HPP) atau `unit_cost` pada response API maupun UI (`GET /api/products`, `GET /api/transactions/:id`).
  - `GET /api/transactions` untuk `kasir` hanya mengembalikan transaksi hari ini (WIB).
  - Tidak boleh mengakses dashboard laporan laba/rugi, void transaksi, pengeluaran kios, atau pengaturan toko/akun.
- **Konversi Multi-Satuan:**
  - Stok disimpan dalam satuan terkecil (`products.stock_base` dengan label `base_unit`).
  - Setiap transaksi penjualan memotong `stock_base` sebesar `qty * conversion_qty` dan mencatat log di `stock_movements`.
  - Void transaksi (khusus `owner`) mengembalikan `stock_base` dan mengurangi `customers.total_debt` jika statusnya kasbon.
- **Timezone:** Selalu gunakan `Asia/Jakarta` (WIB, helper di `src/worker/lib/time.ts`) untuk tanggal transaksi, nomor invoice (`MT-YYYYMMDD-XXXX`), jatuh tempo, dan filter laporan harian.

## 3. Identitas Visual & UX
- **Tema:** Modern Agrotech (`#14532D` Forest Green, `#0D3B1E` Deep Forest, `#F4C414` Harvest Gold, `#E65C1C` Terracotta Earth, `#FFFFFF` / `#F8FAFC` background).
- **Tipografi:** `Plus Jakarta Sans` untuk teks UI, class `.font-mono-num` (`JetBrains Mono` + `tabular-nums`) untuk seluruh angka harga, stok, dan laporan.
- **Mobile-first & PWA:** Pastikan seluruh halaman responsif untuk HP/Tablet/Desktop dan tidak merusak `public/manifest.webmanifest` serta `public/sw.js` (API `/api/*` tidak boleh di-cache oleh Service Worker).

## 4. Perintah Verifikasi Sebelum Selesai
- Typecheck & build produksi: `npm run build`
- Migrasi D1 lokal (jika ada perubahan di `migrations/`): `npm run db:migrate:local`
- Regenerasi tipe Wrangler (jika `wrangler.jsonc` berubah): `npm run cf-typegen`
