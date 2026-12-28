# Mangtani POS & Back Office

Aplikasi web **POS (Point of Sale) Kasir & Back Office** untuk **Mangtani (Kios Pupuk Mang Tani)** — toko sarana pertanian (*supply farming*) di Palasari, Cibiru, Kota Bandung (*"Tumbuh Bersama Petani"*).

Aplikasi ini dibangun sebagai **PWA (Progressive Web App)** yang responsif untuk HP, Tablet, dan Laptop/PC, berjalan di atas **Cloudflare Workers + Static Assets + D1 (SQLite)**.

---

## Fitur Utama

- **POS Kasir Cepat:** Filter kategori, pencarian produk, pilihan **multi-satuan** otomatis (misal: Karung 50kg / Ecer 1kg / Repack 0.5kg), diskon, catatan, pembayaran **Tunai**, **QRIS/Transfer**, **Kasbon**, dan **DP + Kasbon**.
- **Struk Digital & WhatsApp:** Format struk bersih dengan tombol **Kirim Struk ke WhatsApp** (`wa.me`) serta dukungan cetak thermal 58mm/80mm (`@media print`).
- **Master Produk & Konversi Stok Otomatis:** Manajemen stok berbasis satuan dasar (`kg`, `gram`, `pcs`, `botol`), kulakan masuk per karung/pack, peringatan stok menipis, HPP modal (khusus Owner), dan upload/URL gambar produk.
- **Pelanggan & Buku Kasbon:** Daftar petani langganan, limit kasbon, jatuh tempo, pelunasan/cicilan bertahap, serta kirim kwitansi via WhatsApp.
- **Back Office Owner:** Dashboard ringkas (Omzet, Laba Kotor, Jumlah Transaksi, Piutang Aktif), grafik tren harian, Top 5 produk terlaris, arus kas, pengeluaran operasional, export CSV, dan manajemen akun.
- **PWA Installable:** Dapat diinstal langsung di HP/Tablet Android melalui Chrome (`manifest.webmanifest` + `sw.js`).

---

## Stack Teknologi

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Backend API:** Hono di Cloudflare Workers (`src/worker/`)
- **Database:** Cloudflare D1 (SQLite) (`migrations/`)
- **Autentikasi:** PBKDF2 + HMAC-SHA256 JWT (Web Crypto API)
- **Timezone:** `Asia/Jakarta` (WIB)

---

## Struktur Proyek

```text
├── migrations/
│   ├── 0001_init.sql             # Skema tabel inti D1
│   ├── 0002_seed.sql             # Data contoh & akun demo (owner / kasir)
│   └── 0003_product_images.sql   # Kolom image_url untuk gambar produk
├── public/
│   ├── icon-192.png              # Ikon PWA Android
│   ├── icon-512.png              # Ikon PWA Android (any & maskable)
│   ├── mangtani_logo.png         # Logo Mangtani
│   ├── manifest.webmanifest      # Konfigurasi PWA
│   └── sw.js                     # Service Worker
├── src/
│   ├── client/                   # Frontend React + Tailwind
│   │   ├── components/           # Layout & ReceiptModal
│   │   ├── lib/                  # API client, formatter Rp/WIB, generator WA
│   │   └── pages/                # Login, Pos, Dashboard, Kasbon, Products, Transactions, Expenses, Settings
│   └── worker/                   # Backend Hono API
│       ├── lib/                  # Auth PBKDF2/JWT & WIB time helper
│       ├── middleware/           # requireAuth & requireOwner
│       └── routes/               # auth, products, customers, transactions, reports
├── wrangler.jsonc                # Konfigurasi Cloudflare Workers, Assets & D1
└── package.json
```

---

## Menjalankan di Lokal

1. Install dependensi:
   ```powershell
   npm install
   ```
2. Terapkan migrasi & seed data ke D1 lokal:
   ```powershell
   npm run db:migrate:local
   ```
3. Jalankan dev server:
   ```powershell
   npm run dev
   ```

Akun pengguna dibuat oleh owner melalui aplikasi; password tidak dicantumkan di repo.

---

## Deploy ke Cloudflare (Production)

1. Login ke Cloudflare:
   ```powershell
   npx wrangler login
   ```
2. Terapkan migrasi ke D1 remote:
   ```powershell
   npm run db:migrate:remote
   ```
3. Set secret JWT (cukup sekali saat setup awal):
   ```powershell
   npx wrangler secret put JWT_SECRET
   ```
4. Build & deploy:
   ```powershell
   npm run deploy
   ```
