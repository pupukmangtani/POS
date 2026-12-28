# AI Context — Mangtani POS

## Cakupan dan batasan

Dokumen ini merangkum kondisi repository yang ditemukan saat audit. Spesifikasi target tersedia di `docs/FEATURE_SPEC.md`; status target Tahap 0 sampai 7 dan perbandingan kondisi proyek tercatat di `docs/AUDIT_MULTI_CABANG.md`. Nilai kredensial, token, secret, dan isi file `.env` tidak dicantumkan.

## Stack dan struktur

- Frontend: React 19, TypeScript, Vite, Tailwind CSS v4; aplikasi PWA.
- Backend: Hono pada Cloudflare Workers.
- Database: Cloudflare D1/SQLite, binding `DB`.
- Deployment: Cloudflare Vite plugin dan Wrangler; konfigurasi ada di `wrangler.jsonc`.
- `src/client/`: aplikasi UI.
  - `components/`: komponen bersama, termasuk layout dan struk.
  - `pages/`: halaman POS, produk, transaksi, kasbon, pengeluaran, laporan/dashboard, pengaturan, dan login.
  - `lib/`: helper client dan integrasi API.
- `src/worker/`: Worker API.
  - `routes/`: endpoint API.
  - `middleware/`: autentikasi dan konteks cabang.
  - `lib/`: helper autentikasi, waktu, dan utilitas server.
- `migrations/`: migrasi D1 berurutan.
- `public/sw.js`: service worker; permintaan `/api/*` tidak di-cache.
- `docs/`: dokumentasi proyek.

## Skema database yang ditemukan

Migrasi saat ini bernomor `0001` sampai `0005`. Ringkasan berikut menyorot kolom penting; detail skema tetap berada di file migrasi.

| Tabel | Kolom/fungsi penting |
| --- | --- |
| `users` | `name`, `username`, `password_hash`, `role` (`owner`/`kasir`), `is_active`, `branch_id` |
| `branches` | `name`, `address`, `phone`, `is_primary`, `is_active` |
| `categories` | `name` |
| `products` | `category_id`, `name`, `sku`, `base_unit`, `stock_base` (kolom lama), `min_stock_base`, `cost_price_per_base`, `is_active` |
| `product_units` | `product_id`, `unit_name`, `conversion_qty`, `sell_price` |
| `branch_inventory` | kunci gabungan `branch_id` dan `product_id`, serta `stock_base` |
| `customers` | `name`, `phone`, `credit_limit`, `total_debt`, `branch_id` |
| `transactions` | `invoice_no`, `user_id`, `customer_id`, nilai transaksi/pembayaran, `payment_method`, `status`, `due_date`, `branch_id`, `created_at` |
| `transaction_items` | snapshot produk/satuan/kuantitas, `unit_price`, `unit_cost`, dan `base_qty_deducted`; cabang diturunkan dari transaksi |
| `debt_payments` | pelanggan, transaksi, pengguna, jumlah, waktu, `branch_id` |
| `stock_movements` | produk, pengguna, tipe perubahan, kuantitas dasar, waktu, `branch_id` |
| `expenses` | pengguna, judul, kategori, jumlah, waktu, `branch_id` |
| `store_settings` | pasangan `key`/`value` |

`0005_multi_branch.sql` membuat cabang utama, menyalin stok awal ke `branch_inventory`, dan mengaitkan catatan operasional yang sudah ada ke cabang utama. `products.stock_base` masih ada, tetapi stok operasional per cabang disimpan di `branch_inventory`. Jangan menganggap harga atau katalog saat ini sudah dipisah per cabang.

## Endpoint API dan akses

Semua endpoint selain login dan health berada di bawah autentikasi, kecuali disebutkan lain. Konteks cabang digunakan untuk operasi yang menyentuh data cabang. Owner memilih cabang aktif; konteks kasir berasal dari penugasan pengguna di database.

| Endpoint | Akses yang ditemukan |
| --- | --- |
| `GET /api/health` | Publik |
| `POST /api/auth/login` | Publik |
| `GET /api/auth/me` | Pengguna terautentikasi |
| `GET /api/auth/users`, `POST /api/auth/users`, `PATCH /api/auth/users/:id` | Owner |
| `GET /api/branches` | Pengguna terautentikasi; daftar dibatasi sesuai akses cabang |
| `POST /api/branches` | Owner |
| `GET /api/categories` | Pengguna terautentikasi |
| `POST /api/categories` | Owner |
| `GET /api/products`, `GET /api/products/:id/movements` | Pengguna terautentikasi |
| `POST /api/products`, `POST /api/products/bulk`, `PUT /api/products/:id`, `POST /api/products/:id/stock` | Owner |
| `GET /api/customers`, `GET /api/customers/:id`, `POST /api/customers`, `PUT /api/customers/:id`, `POST /api/customers/:id/pay-debt` | Pengguna terautentikasi |
| `GET /api/transactions`, `GET /api/transactions/:id`, `POST /api/transactions` | Pengguna terautentikasi; daftar kasir dibatasi ke transaksi hari ini (WIB) |
| `POST /api/transactions/:id/void` | Owner |
| `GET /api/reports/dashboard`, `GET /api/reports/export`, `GET /api/reports/export-data` | Owner |
| `GET /api/expenses`, `POST /api/expenses`, `DELETE /api/expenses/:id` | Owner |
| `GET /api/settings` | Pengguna terautentikasi |
| `PUT /api/settings` | Owner |

Pengaturan UI dibatasi untuk owner, tetapi `GET /api/settings` pada API hanya memerlukan autentikasi dan konteks cabang. Perbedaan ini perlu dipertahankan atau ditinjau secara eksplisit jika kebijakan akses berubah.

## UI dan utilitas yang dapat digunakan kembali

- `src/client/components/Layout.tsx`: kerangka navigasi/layout dan konteks halaman.
- `src/client/components/ReceiptModal.tsx`: tampilan struk.
- `src/client/lib/`: helper API, format angka/mata uang, waktu, dan spreadsheet yang digunakan lintas halaman.
- Halaman yang ada mencakup `PosPage`, `ProductsPage`, `TransactionsPage`, `KasbonPage`, `ExpensesPage`, `DashboardPage`, `SettingsPage`, dan `LoginPage`.

## Aturan bisnis yang ditemukan

- Role yang didukung adalah `owner` dan `kasir`; pengguna memiliki `is_active`.
- Katalog produk, kategori, `product_units.sell_price`, `products.cost_price_per_base`, dan `min_stock_base` berada di tingkat global pada skema saat ini.
- Stok cabang dicatat di `branch_inventory` dalam satuan dasar (`base_unit`). Kuantitas penjualan yang mengurangi stok adalah `qty * conversion_qty`; pergerakan dicatat di `stock_movements`.
- `transaction_items.unit_cost` menyimpan snapshot biaya per item. HPP dan biaya item tidak disertakan pada respons produk/detail transaksi untuk kasir.
- Kasbon menggunakan `customers.total_debt` dan `debt_payments`; transaksi kasbon memerlukan pelanggan. Void oleh owner mengembalikan stok dan menyesuaikan utang pelanggan bila transaksi terkait kasbon.
- Pengeluaran dibatasi ke owner.
- Waktu bisnis menggunakan `Asia/Jakarta` untuk tanggal transaksi, invoice, dan filter harian.
- Owner dapat melihat laporan dan ekspor untuk cabang aktif; tidak ditemukan laporan gabungan lintas cabang.
- `public/sw.js` melewatkan permintaan `/api/*` tanpa cache. Jangan mengubah perilaku ini tanpa kebutuhan dan validasi khusus.

## Login dan sesi

- Login menggunakan JWT HMAC-SHA256 dan verifikasi hash kata sandi PBKDF2 melalui Web Crypto API.
- Token bersifat stateless; tidak ditemukan tabel sesi server. Client menyimpan status login/token di penyimpanan browser.
- Pemilihan cabang aktif owner merupakan konteks client yang dikirim melalui header `X-Branch-Id`; cabang kasir ditentukan dari penugasan di database.
- Tidak ditemukan sesi server-side yang melekat pada cabang.

## Perintah lokal, build, migrasi, dan deploy

Perintah yang terdaftar di `package.json`:

| Tujuan | Perintah |
| --- | --- |
| Dev lokal | `npm run dev` |
| Build/typecheck produksi | `npm run build` |
| Preview Worker | `npm run preview` |
| Migrasi D1 lokal | `npm run db:migrate:local` |
| Migrasi D1 remote | `npm run db:migrate:remote` |
| Deploy Worker | `npm run deploy` |
| Regenerasi tipe Wrangler | `npm run cf-typegen` |

Tidak ditemukan script test di `package.json`. Deploy menjalankan build terlebih dahulu. Nilai secret tidak disimpan atau dicantumkan di dokumentasi ini.

## Area yang perlu dijaga

- Jangan mengubah migrasi yang sudah diterapkan; tambahkan migrasi baru dengan nomor berurutan.
- Jangan memakai `products.stock_base` sebagai pengganti inventori cabang; perubahan stok cabang harus konsisten dengan `branch_inventory` dan `stock_movements`.
- Perubahan pada route, middleware, atau helper autentikasi harus mempertahankan pembatasan role, cabang, dan penyaringan HPP.
- Perubahan pada transaksi perlu menjaga stok, kasbon, pembayaran utang, void, serta snapshot `unit_cost`.
- Jangan mengubah `wrangler.jsonc` atau binding D1 tanpa memeriksa dampak deployment.
- Jangan membuat service worker menyimpan respons API.
- README ditemukan belum mencerminkan seluruh kondisi cabang/migrasi terkini; verifikasi kode dan migrasi sebagai sumber aktual sebelum mengandalkannya.
