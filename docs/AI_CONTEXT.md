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

Migration `0001` sampai `0013` sudah diterapkan ke D1 production; `0013_expense_governance.sql` dirilis bersama Tahap 3E (pengeluaran kasir dan koreksi berjejak). Migration `0010_branch_inventory_cost.sql` dirilis pada Tahap 3A (commit `f7ea935`, Version ID `18ead71d-1de0-4f7e-bdae-e02b1326da7a`); migration `0011_inventory_atomic_guards.sql` applied online pada rilis Tahap 3B (commit `987874e`, Version ID `afe5a416-0411-43b1-9396-245adb4054ca`). Migration `0012_structured_purchases.sql` applied online pada rilis backend Tahap 3C1 (commit kode `f8a1214`, Version ID `c3c1bf52-8e13-492c-b0d7-85161b8ccd98`). Migration `0008` sudah diterapkan ke D1 online bersama Tahap 2A production (commit `1779861`, Version ID `0aaa72ee-4051-4420-8997-fb473a4cb2bc`). Tahap 2B sudah production (commit `7417700`, Version ID `b5829540-f8c9-4c03-b92f-f75e5e30f4ca`). Tahap 2C1 backend gaji sudah production (commit `61f5c60`, migration `0009` applied, Version ID `cb78584b-5c8f-4eec-a9f7-0711fae4fc69`). UI Tahap 2C2 sudah production (commit `d01b900`, Version ID `a756404f-f08c-4ae4-ba30-8c682884ad21`); rilis frontend-only tanpa migration baru. Tidak ada profil gaji/payroll production yang dibuat saat rilis; smoke test manual production dinyatakan aman. Ringkasan berikut menyorot kolom penting; detail skema tetap berada di file migrasi.

| Tabel | Kolom/fungsi penting |
| --- | --- |
| `users` | `name`, `username`, `password_hash`, `role` (`owner`/`kasir`), `is_active`, `branch_id` |
| `branches` | `name`, `address`, `phone`, `is_primary`, `is_active` |
| `user_branch_permissions` | Izin tetap kasir per `user_id`/`branch_id`, `is_primary`, `granted_by`; migrasi mengisi cabang utama dari `users.branch_id` yang ada |
| `auth_sessions` | `id`, `user_id`, `branch_id` nullable untuk owner normal, `mode`, `valid_for_date`, `started_at`, `last_activity_at`, `ended_at`, `ended_by`, `end_reason`; indeks unik membatasi satu sesi aktif per akun dan per cabang (`last_activity_at` dari migrasi `0008`, production) |
| `cashier_absences` | `user_id`, `absence_date` WIB, alasan, pemberi tanda, serta kolom pembatalan; tetap menjadi kunci login/prasyarat pengganti dan disinkronkan dengan status absensi baru |
| `substitute_assignments` | Absensi, `replacement_user_id`, `branch_id`, `work_date`, pemberi tugas, serta kolom pembatalan |
| `branch_work_settings` | `branch_id` PK, `work_start_time`, `work_end_time`, `late_tolerance_minutes` 0-180, `work_days_mask` 1-127 (bit Senin-Minggu), `updated_by`, `updated_at` (migrasi `0008`, production) |
| `attendance_days` | Satu baris per `user_id`/`work_date` WIB: `check_in_at`, `check_out_at`, `first_branch_id`, `last_branch_id`, `status`, `status_source`, `note`, `total_minutes`, `checkout_source`, `needs_review`, `updated_by` (migrasi `0008`, production) |
| `attendance_sessions` | Segmen kehadiran per sesi auth: `branch_id`, `work_date`, `mode` (`cashier`/`owner_substitute`), `started_at`, `ended_at`, `end_reason`, `counted_for_attendance` (migrasi `0008`, production) |
| `attendance_edits` | Riwayat koreksi: `attendance_day_id`, `user_id`, `field`, `old_value`, `new_value`, `reason`, `edited_by`, `edited_at` (migrasi `0008`, production) |
| `salary_profiles` | Profil tarif per kasir, jenis gaji, tunjangan harian, cabang denominator, tanggal berlaku, dan status aktif (migrasi `0009`, production) |
| `payrolls` | Satu payroll per kasir/periode; draft dapat dihitung ulang, sedangkan pembayaran mengunci snapshot profil, absensi, komponen, penyesuaian, pembulatan, dan total (migrasi `0009`, production) |
| `payroll_adjustments` | Penyesuaian draft berupa lembur, bonus, atau potongan dengan nominal rupiah integer dan alasan; trigger melindungi payroll yang sudah dibayar (migrasi `0009`, production) |
| `audit_logs` | Snapshot aktor/target, action, cabang/sesi, `details_json`, dan waktu; API hanya menyediakan baca (dengan filter `action`, `branch_id`, `q`) dan pencatatan internal |
| `notifications` | `recipient_user_id`, `recipient_role`, `branch_id`, `type`, `title`, `message`, `reference_type`, `reference_id`, `read_at`, `created_at` (migrasi `0007`, sudah online) |
| `approval_requests` | `request_type`, `status` (`pending`/`approved`/`rejected`/`cancelled`), `branch_id`, `requested_by`, `title`, `summary`, `payload_json`, `decided_by`, `decision_reason`, `decided_at` (migrasi `0007`, sudah online) |
| `categories` | `name` |
| `products` | `category_id`, `name`, `sku`, `base_unit`, `stock_base` (kolom lama), `min_stock_base`, `cost_price_per_base`, `is_active` |
| `product_units` | `product_id`, `unit_name`, `conversion_qty`, `sell_price` |
| `branch_inventory` | kunci gabungan `branch_id` dan `product_id`, `stock_base`, `avg_cost_per_base`, `cost_source`, `cost_updated_at` (kolom HPP cabang ditambahkan oleh migration `0010`, production) |
| `suppliers` | Katalog supplier dan saldo utang; migration `0012`, production |
| `purchases`, `purchase_items` | Pengajuan dan item pembelian terstruktur; migration `0012`, production |
| `purchase_atomic_guard` | Guard transisi approval/pembaruan stok pembelian atomik; migration `0012`, production |
| `customers` | `name`, `phone`, `credit_limit`, `total_debt`, `branch_id` |
| `transactions` | `invoice_no`, `user_id`, `customer_id`, nilai transaksi/pembayaran, `payment_method`, `status`, `due_date`, `branch_id`, `created_at` |
| `transaction_items` | snapshot produk/satuan/kuantitas, `unit_price`, `unit_cost`, dan `base_qty_deducted`; cabang diturunkan dari transaksi |
| `debt_payments` | pelanggan, transaksi, pengguna, jumlah, waktu, `branch_id` |
| `stock_movements` | produk, pengguna, tipe perubahan (`in`/`out`/`adjustment`), kuantitas dasar, waktu, `branch_id`; `purchase_id` nullable menautkan stok masuk pembelian (migration `0012`) |
| `expenses` | pengguna, judul, kategori, jumlah, waktu, `branch_id`; `payroll_id` menghubungkan pengeluaran pembayaran gaji (`0009`), `purchase_id` menghubungkan ongkir pembelian (`0012`). Migration `0013` (production pada rilis Tahap 3E) menambah `expense_date`, `receipt_url`, `status` (`active`/`corrected`/`deleted`), `created_by`, `edited_by`, `updated_at`, `replaces_id`, `correction_reason`, `corrected_by/at`, `deleted_by/at`, `delete_reason`; revisi lengkap di `expense_revisions` |
| `store_settings` | pasangan `key`/`value` |

`0005_multi_branch.sql` membuat cabang utama, menyalin stok awal ke `branch_inventory`, dan mengaitkan catatan operasional yang sudah ada ke cabang utama. `0006_branch_sessions_and_audit.sql` menambah izin cabang kasir, sesi, absensi, pengganti, dan audit log. `0007_notifications_and_approvals.sql` menambah notifikasi dan approval. `0008_attendance_foundation.sql` menambah fondasi absensi: `auth_sessions.last_activity_at` beserta backfill, pengaturan jam kerja per cabang, hari/sesi kehadiran, riwayat koreksi, serta backfill penandaan `cashier_absences` aktif menjadi `attendance_days` berstatus `tidak_hadir`. `0009_payroll_foundation.sql` menambah profil gaji, payroll, penyesuaian, pengaitan expense, dan trigger penguncian payroll dibayar; migration ini sudah diterapkan ke D1 production. Migration `0010_branch_inventory_cost.sql` menambahkan `branch_inventory.avg_cost_per_base`, `cost_source`, dan `cost_updated_at`, melakukan backfill baseline perkiraan dari `products.cost_price_per_base` lama (nilai NULL/negatif menjadi 0), serta membuat pasangan inventori cabang/produk yang hilang dengan stok 0; migration ini sudah applied online pada rilis Tahap 3A (commit `f7ea935`, Version ID `18ead71d-1de0-4f7e-bdae-e02b1326da7a`). Agregat production saat rilis: 2 cabang, 102 produk, 204 baris inventori, tanpa pasangan hilang; total stok tetap 0. `products.stock_base` masih ada, tetapi stok operasional per cabang disimpan di `branch_inventory`. Jangan menganggap harga atau katalog saat ini sudah dipisah per cabang.

## Endpoint API dan akses

Semua endpoint selain login, opsi pengganti, dan health berada di bawah autentikasi, kecuali disebutkan lain. Konteks cabang digunakan untuk operasi yang menyentuh data cabang. Owner normal memilih cabang aktif; konteks kasir dan owner Mode Pengganti berasal dari sesi server.

| Endpoint | Akses yang ditemukan |
| --- | --- |
| `GET /api/health` | Publik |
| `GET /api/auth/substitute-branches` | Publik; daftar cabang aktif yang memiliki kasir absen hari ini (WIB) untuk pilihan login Owner Mode Pengganti |
| `POST /api/auth/login` | Publik; kasir memakai izin tetap/pengganti dan cabang utama sebagai default, owner masuk mode normal kecuali meminta Mode Pengganti |
| `POST /api/auth/logout`, `GET /api/auth/me` | Pengguna dengan sesi server aktif |
| `GET /api/auth/users`, `POST /api/auth/users`, `PATCH /api/auth/users/:id` | Owner normal |
| `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id` | Owner normal; daftar sesi aktif dan force logout |
| `GET /api/auth/users/:id/branch-permissions`, `PUT /api/auth/users/:id/branch-permissions` | Owner normal; baca/ganti izin tetap kasir dan cabang utamanya |
| `GET /api/auth/absences`, `POST /api/auth/absences`, `DELETE /api/auth/absences/:id` | Owner normal; daftar, tandai, dan batalkan absen; endpoint lama tetap bekerja dan disinkronkan dengan `attendance_days` |
| `POST /api/auth/absences/:id/substitutions`, `DELETE /api/auth/absences/:id/substitutions/:assignmentId` | Owner normal; tugaskan atau batalkan pengganti |
| `GET /api/attendance/me`, `POST /api/attendance/heartbeat` | Pengguna terautentikasi; `me` hanya mengembalikan data kehadiran milik sendiri, `heartbeat` memperbarui `last_activity_at` sesi secara throttled |
| `GET /api/attendance/reports` | Owner normal; daftar dan ringkasan kehadiran dengan filter rentang maksimal 366 hari, `user_id`, `status`, `branch_id` |
| `GET /api/attendance/days/:id`, `PATCH /api/attendance/days/:id` | Owner normal; detail hari beserta segmen kasir dan sesi Owner Pengganti yang terkait melalui cabang hari itu atau penugasan absensi, riwayat edit, serta koreksi status/jam/catatan dengan alasan wajib |
| `PUT /api/attendance/status` | Owner normal; atur status kehadiran (`hadir`, `terlambat`, `izin`, `sakit`, `libur`, `setengah_hari`, `tidak_hadir`) dengan alasan wajib dan sinkronisasi kunci absen/pengganti |
| `GET /api/attendance/settings`, `PUT /api/attendance/settings/:branchId` | Owner normal; baca/ubah jam mulai, jam selesai, toleransi 0-180 menit, dan `work_days_mask` 1-127 per cabang |
| `GET /api/payroll/profiles`, `PUT /api/payroll/profiles/:userId` | Owner normal; baca dan simpan profil tarif/tunjangan per kasir |
| `GET /api/payroll/preview` | Owner normal; preview perhitungan periode `YYYY-MM`, denominator berdasarkan cabang dan tanggal efektif profil |
| `GET /api/payroll`, `GET /api/payroll/:id` | Owner normal; daftar dengan filter periode/kasir/status dan detail payroll |
| `POST /api/payroll`, `POST /api/payroll/:id/recalculate` | Owner normal; buat draft satu kali per kasir/periode dan hitung ulang draft |
| `POST /api/payroll/:id/adjustments`, `DELETE /api/payroll/:id/adjustments/:adjustmentId` | Owner normal; tambah/hapus penyesuaian draft dengan nominal dan alasan wajib |
| `POST /api/payroll/:id/pay` | Owner normal; bayar draft, catat expense, audit, dan bekukan snapshot |
| `GET /api/payroll/me`, `GET /api/payroll/me/:id` | Kasir; hanya slip payroll milik sendiri yang sudah dibayar |
| `GET /api/auth/audit-logs` | Owner normal; baca saja dengan filter opsional `action`, `branch_id`, `q`, `before_id`, `limit` |
| `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all` | Pengguna terautentikasi; notifikasi milik user/role |
| `GET /api/approvals`, `POST /api/approvals`, `POST /api/approvals/:id/cancel` | Pengguna terautentikasi; kasir dan owner Mode Pengganti hanya melihat/membatalkan miliknya, payload HPP/profit disanitasi |
| `POST /api/approvals/:id/decide` | Owner normal; setujui atau tolak (penolakan wajib alasan), guard atomik `status = 'pending'`; owner pengganti ditolak |
| `GET /api/branches` | Owner mode normal melihat semua cabang aktif; kasir dan owner pengganti hanya melihat cabang sesi |
| `POST /api/branches` | Owner |
| `GET /api/categories` | Pengguna terautentikasi |
| `POST /api/categories` | Owner |
| `GET /api/products` | Pengguna terautentikasi; owner normal menerima `cost_price_per_base`, kasir dan owner Mode Pengganti tidak |
| `GET /api/products/:id/movements` | Pengguna terautentikasi; riwayat movement tanpa field HPP |
| `POST /api/products`, `POST /api/products/bulk`, `PUT /api/products/:id`, `POST /api/products/:id/stock` | Owner |
| `GET /api/customers`, `GET /api/customers/:id`, `POST /api/customers`, `PUT /api/customers/:id`, `POST /api/customers/:id/pay-debt` | Pengguna terautentikasi |
| `GET /api/transactions`, `GET /api/transactions/:id`, `POST /api/transactions` | Pengguna terautentikasi; daftar kasir dan owner Mode Pengganti dibatasi ke transaksi hari ini (WIB) dan cabang sesi; detail kasir/pengganti tidak menerima `unit_cost` |
| `POST /api/transactions/:id/void` | Owner normal; owner pengganti ditolak |
| `GET /api/purchases`, `GET /api/purchases/:id` | Pengguna terautentikasi; kasir/pengganti hanya melihat pengajuan sendiri tanpa properti moneter, owner normal dapat meninjau pembelian |
| `POST /api/purchases` | Kasir/pengganti mengajukan item tanpa harga; owner normal dapat membuat pembelian lengkap |
| `PUT /api/purchases/:id` | Hanya owner normal dapat mengedit pembelian pending; kasir/pengganti membatalkan lalu membuat pengajuan baru |
| `POST /api/purchases/:id/approve`, `POST /api/purchases/:id/reject`, `POST /api/purchases/:id/cancel` | Approval/penolakan hanya owner normal; pembatalan dibatasi pada pengaju yang berhak |
| `GET /api/suppliers`, `POST /api/suppliers`, `PUT /api/suppliers/:id` | Supplier dan saldo utang hanya untuk owner normal; kasir/pengganti tidak menerima nilai moneter |
| `GET /api/reports/dashboard`, `GET /api/reports/export`, `GET /api/reports/export-data` | Owner normal |
| `GET /api/expenses`, `POST /api/expenses`, `PUT /api/expenses/:id`, `DELETE /api/expenses/:id`, `POST /api/expenses/:id/correct` | GET/POST/PUT/DELETE: owner normal, kasir, dan owner Mode Pengganti (kasir/pengganti hanya catatan manual miliknya di cabang sesi; sistem `purchase_id`/`payroll_id` disembunyikan). Correct: owner normal saja. Aturan same-day WIB, soft delete, dan koreksi baris pengganti dirilis pada Tahap 3E (lihat catatan Tahap 3). |
| `GET /api/settings` | Pengguna terautentikasi |
| `PUT /api/settings` | Owner normal |

Pengaturan UI dibatasi untuk owner, tetapi `GET /api/settings` pada API hanya memerlukan autentikasi dan konteks cabang. Perbedaan ini perlu dipertahankan atau ditinjau secara eksplisit jika kebijakan akses berubah.

## UI dan utilitas yang dapat digunakan kembali

- `src/client/components/Layout.tsx`: kerangka navigasi/layout dan konteks halaman; pemilih cabang hanya untuk owner normal, sedangkan sesi kasir/pengganti menampilkan cabang terkunci dan badge Mode Pengganti.
- `src/client/components/ReceiptModal.tsx`: tampilan struk.
- `src/client/lib/`: helper API (termasuk `ApiError`), format angka/mata uang, waktu, dan spreadsheet yang digunakan lintas halaman.
- Halaman yang ada mencakup `PosPage`, `ProductsPage`, `TransactionsPage`, `KasbonPage`, `ExpensesPage`, `DashboardPage`, `SettingsPage`, dan `LoginPage`.
- `LoginPage`: menangani respons `BRANCH_SELECTION_REQUIRED`/`BRANCH_NOT_ALLOWED` dengan pemilihan cabang, serta alur login Owner Mode Pengganti melalui `GET /api/auth/substitute-branches`.
- `SettingsPage`: tab Toko & Cabang, Pengguna & Izin (izin banyak cabang + cabang utama), Sesi & Absensi (force logout, tandai/batalkan absen, tugaskan/batalkan pengganti), dan Audit Log baca-saja.
- Tahap 2B sudah production (commit `7417700`, Version ID `b5829540-f8c9-4c03-b92f-f75e5e30f4ca`): `AttendancePage` menyediakan laporan, filter, koreksi, penandaan status, dan pengaturan jam per cabang; `MyAttendancePage` hanya menampilkan data kehadiran kasir yang login. `App` mengirim heartbeat kasir setelah aplikasi siap, tiap 5 menit, dan saat tab kembali terlihat setelah intervalnya lewat.
- Tahap 2C2 sudah production (commit `d01b900`, Version ID `a756404f-f08c-4ae4-ba30-8c682884ad21`): `PayrollPage` menyediakan tab Periode Gaji dan Profil Gaji untuk owner; `MyPayrollPage` menampilkan slip payroll dibayar milik kasir sendiri. `src/client/lib/payroll.ts` menyediakan API client/format gaji, sedangkan `App`, `Layout`, dan `types` menghubungkan routing, menu, dan tipe. Rilis tidak menambah migration dan tidak membuat profil gaji/payroll production.
- UI Tahap 3C2 dirilis pada commit rilis Tahap 3C2, frontend-only, tanpa migration baru: `PurchasesPage` menyediakan daftar/filter/detail pembelian, pengajuan kasir/pengganti tanpa nilai moneter, pengisian harga dan approval owner normal, reject/cancel, supplier owner, serta tautan notifikasi. Kasir/pengganti tidak mengedit pending; koreksi dilakukan dengan membatalkan lalu membuat pengajuan baru. `src/client/lib/purchases.ts` menghitung preview harga/diskon; `App`, `Layout`, dan `NotificationBell` menghubungkan navigasi, badge pending, dan deep-link. Produk mengarahkan stok masuk ke Pembelian; opname tetap terpisah dan beralasan. Verifikasi lokal mencakup owner, kasir, pengganti, notifikasi, supplier, visual tiga ukuran, API key check, dashboard/expenses, dan credit_limit. Tidak ada backend/migration yang berubah untuk UI 3C2 selain keamanan owner normal pada middleware requireOwner dan credit_limit customers.
- Verifikasi produk/transaksi/approval lokal setelah patch: `GET /api/products` hanya mengirim `cost_price_per_base` kepada owner normal; kasir/pengganti tidak menerima key HPP. `GET /api/transactions` owner pengganti setara kasir untuk hari ini/cabang sesi; detail kemarin ditolak; detail kasir/pengganti tidak menerima `unit_cost`. Approval owner pengganti memakai cakupan miliknya seperti kasir dan payload tersanitasi sama; owner normal tetap menerima payload penuh. Void/decide owner pengganti ditolak 403.
- Verifikasi UI 2C2 lokal memakai login nyata fixture `TEST_2C2_`: owner menyimpan profil bulanan/harian/per shift, melihat preview, membuat draft, mengelola penyesuaian, menghitung ulang, membayar payroll, dan memastikan snapshot terkunci serta filter Draft/Dibayar; kasir hanya melihat slip dibayar miliknya dan draft kasir lain tidak tampil. Fixture tidak membuat payroll Dibayar untuk kasir kedua, sehingga perbandingan silang dua slip Dibayar belum diuji di UI. Profil, preview, detail payroll, konfirmasi pembayaran, dan slip diuji pada 390x844, 820x1180, dan 1440x900 tanpa horizontal overflow. Dua bug UI diperbaiki dan diuji ulang: metadata pembuat/waktu penyesuaian pada detail yang sudah dibayar setelah reload, serta respons daftar usang yang dapat menimpa filter terbaru. Tidak ditemukan error JavaScript; console menampilkan peringatan Vite `stream` externalized. Fixture dan expense gaji dibersihkan, kelima trigger payroll dipulihkan, tidak ada profil/payroll tersisa, dan jumlah akun/cabang lokal kembali ke baseline (6/3). Chunk client tetap di atas 500 kB.
- `PosPage`: menerima `canCheckout`; owner mode normal melihat POS tanpa tombol bayar aktif, sedangkan owner Mode Pengganti dapat bertransaksi.

## Aturan bisnis yang ditemukan

- Role yang didukung adalah `owner` dan `kasir`; pengguna memiliki `is_active`.
- Izin tetap kasir dapat mencakup banyak cabang dengan tepat satu cabang utama; `users.branch_id` tetap diselaraskan sebagai cabang utama untuk kompatibilitas.
- Penugasan pengganti kasir berlaku hanya pada tanggal absensi di zona `Asia/Jakarta`; kasir yang sedang ditandai tidak hadir ditolak saat login dan saat memakai sesi.
- Jam kerja default Senin-Sabtu `08:00-17:00` WIB, `work_days_mask` default `63`, dan toleransi keterlambatan default `30` menit. Owner dapat mengubah per cabang; perubahan hanya berlaku untuk absensi berikutnya dan tidak menghitung ulang absensi lama.
- Login pertama kasir pada suatu tanggal WIB membuka hari kehadiran; login pertama pada hari libur jadwal cabang tetap dicatat sebagai hari kerja tambahan berstatus `hadir`. Logout terakhir menjadi check-out; pindah cabang pada hari yang sama tetap satu `attendance_days` dengan semua segmen cabang tercatat.
- Jika status `libur` ditetapkan sebelum kasir benar-benar masuk kerja, login kasir berikutnya mengubahnya menjadi status kerja sistem (`hadir` atau `terlambat`); status akhir ini yang dipakai untuk payroll.
- Browser ditutup tanpa logout atau sesi kasir melewati tengah malam WIB ditutup memakai `last_activity_at` (dibatasi akhir hari `work_date`; jika aktivitas melewati tengah malam memakai batas `00:00` WIB), ditandai perkiraan dengan `needs_review=1`, dan sesi lama diakhiri sehingga kasir perlu login ulang. Force logout memakai waktu force logout sebagai jam keluar.
- Tahap 2A sudah production (commit `1779861`, migration `0008` applied, deploy Version ID `0aaa72ee-4051-4420-8997-fb473a4cb2bc`). Tahap 2B sudah production (commit `7417700`, Version ID `b5829540-f8c9-4c03-b92f-f75e5e30f4ca`). Tahap 2C1 backend gaji sudah production (commit `61f5c60`, migration `0009` applied, Version ID `cb78584b-5c8f-4eec-a9f7-0711fae4fc69`). Tahap 2C2 UI gaji sudah production (commit `d01b900`, Version ID `a756404f-f08c-4ae4-ba30-8c682884ad21`); rilis tanpa migration dan tanpa membuat profil gaji/payroll production; smoke test manual production dinyatakan aman. Tahap 3A sudah production: commit `f7ea935`, migration `0010` applied online, Version ID `18ead71d-1de0-4f7e-bdae-e02b1326da7a`. Baseline HPP merupakan perkiraan dari HPP global lama; pasangan inventori yang hilang dilengkapi dengan stok 0 tanpa mengubah total stok. Tahap 3B sudah production: commit `987874e`, migration `0011` applied online, Version ID `afe5a416-0411-43b1-9396-245adb4054ca`. Checkout memakai HPP cabang; pengurangan stok atomik dan stok negatif diblokir; void idempoten. Verifikasi rilis menjaga agregat stok production (2 cabang, 102 produk, 204 inventori, tanpa pasangan hilang/stok negatif; total stok 1; guard kosong). Backend Tahap 3C1 sudah production: commit `f8a1214`, migration `0012_structured_purchases.sql` applied online, Version ID `c3c1bf52-8e13-492c-b0d7-85161b8ccd98`. Saat rilis, suppliers, purchases, dan purchase_items kosong; purchase_atomic_guard juga kosong. UI Tahap 3C2 dirilis pada commit rilis Tahap 3C2, frontend-only, tanpa migration baru; verifikasi lokal mencakup pembelian/supplier, owner/cashier/pengganti, dashboard/expenses, credit_limit, visual, dan API key check.
- Owner Mode Pengganti dicatat sebagai segmen `owner_substitute` dengan `counted_for_attendance=0`, tidak membuat `attendance_days`, dan tidak dihitung dalam gaji.
- Status `izin`, `sakit`, dan `tidak_hadir` mengunci login kasir pada tanggal tersebut dan disinkronkan ke `cashier_absences`; `setengah_hari` dan `libur` tidak mengunci login. Perubahan status/kunci membatalkan penugasan pengganti terkait dan menutup sesi yang tidak lagi berhak.
- Keterlambatan dihitung dari cabang login pertama pada hari itu memakai jam mulai dan toleransi cabang tersebut. Payroll menghitung bobot `hadir`/`terlambat` = 1, `setengah_hari` = 0.5, `izin`/`sakit`/`tidak_hadir` = 0; libur mingguan terjadwal tidak masuk denominator bulanan, sedangkan status `libur` pada hari wajib kerja berbobot 1 untuk bulanan dan 0 untuk harian/per shift. Denominator bulanan mengikuti cabang denominator dan `effective_from`; gaji harian/per shift tanpa cabang denominator memakai jadwal `users.branch_id`. Uang makan/transport dihitung per hari kerja berstatus kerja, penyesuaian manual wajib beralasan, dan total dibulatkan ke Rp100 terdekat.
- Semua timestamp kejadian disimpan ISO UTC; `work_date` dan filter tanggal eksplisit `YYYY-MM-DD` WIB. Jangan memfilter timestamp UTC dengan `substr(created_at, 1, 10)`.
- Audit login/logout, force logout, perubahan izin, absensi, pengganti, dan pembatalannya dicatat di `audit_logs`; route API tidak menyediakan edit atau hapus log. Action absensi baru mencakup `attendance_status_set`, `attendance_corrected`, `attendance_session_closed`, dan `attendance_settings_updated`.
- Katalog produk, kategori, `product_units.sell_price`, dan `min_stock_base` tetap global. `branch_inventory.avg_cost_per_base` adalah HPP cabang; produk baru/import menyiapkan inventori semua cabang dengan stok awal hanya di cabang aktif, dan perubahan HPP manual hanya mengubah cabang aktif. `products.cost_price_per_base` dipertahankan untuk kompatibilitas dan bukan sumber checkout.
- Stok cabang dicatat di `branch_inventory` dalam satuan dasar (`base_unit`). Kuantitas penjualan yang mengurangi stok adalah `qty * conversion_qty`; pergerakan dicatat di `stock_movements`.
- Keputusan Tahap 3: stok negatif diblokir dengan guard dan perubahan stok kondisional; HPP pembelian memakai harga bersih setelah diskon tanpa alokasi ongkir; pembelian disetujui tidak diedit/dihapus dan koreksi memakai transaksi pembalik; retur pemasok/pelanggan di luar scope Tahap 3. Backend pembelian terstruktur 3C1 sudah production: kasir/owner Mode Pengganti mengajukan item tanpa harga, owner normal mengisi harga dan menyetujui, stok dan HPP weighted-average diperbarui atomik, ongkir dicatat sebagai pengeluaran, serta saldo utang supplier diperbarui dalam batch yang sama. Movement pembelian memakai tipe stok masuk `in`, `purchase_id` sebagai relasi, dan catatan kode pembelian; stok masuk manual tetap tanpa relasi pembelian. Migration 0012 applied online (commit kode `f8a1214`, Version ID `c3c1bf52-8e13-492c-b0d7-85161b8ccd98`); tabel suppliers, purchases, dan purchase_items kosong saat rilis. UI 3C2 dirilis pada commit rilis Tahap 3C2: pengajuan, review harga, approval/reject/cancel, daftar/detail, supplier owner, tautan notifikasi, dan alur stok masuk. PUT pending hanya owner normal; kasir/pengganti membatalkan lalu membuat pengajuan baru. API produk hanya mengirim `cost_price_per_base` kepada owner normal; kasir dan owner pengganti tidak menerima key HPP. `requireOwner` berarti role owner dan mode normal; owner pengganti ditolak pada endpoint owner-only. Credit_limit hanya owner normal dapat menetapkan/mengubah; GET customers tetap mengirim credit_limit/total_debt untuk kasir/pengganti. Stok masuk manual dari Produk diarahkan ke Pembelian; opname tetap penyesuaian owner dengan alasan dan tidak mengubah HPP. Pengeluaran kasir/koreksi sudah dirilis Tahap 3E; approval harga/katalog Tahap 3F (backend 3F1 + UI 3F2) dirilis ke production tanpa migration baru; backend melalui `src/worker/lib/catalogApproval.ts` + perubahan `routes/approvals.ts`, dan UI 3F2 ikut dirilis (lihat paragraf khusus 3F2). Cakupan 3F1: `price_change` (hanya cabang pusat `is_primary=1`, snapshot old/new per unit, tolak ganda pending unit yang sama), `new_category` (normalisasi nama + cek duplikat case-insensitive existing/pending), `new_product` (SKU wajib unik case-insensitive, unit/konversi/harga/min-stock/image tervalidasi, tanpa stok/HPP/harga beli), penolakan field sensitif secara keras, penolakan `stock_purchase`/`stock_adjustment` via `/api/approvals` (`UNSUPPORTED_APPROVAL_TYPE`), owner normal tidak mengajukan approval katalog (`OWNER_DIRECT_CATALOG`). Decide approve memakai `detectDecisionConflict` (409 + tetap pending + tanpa perubahan domain) lalu satu `DB.batch` berisi klaim status + statement domain bersyarat `EXISTS(... status='approved' AND decided_by=?)`; produk baru membuat products/units/branch_inventory semua cabang stok+HPP 0 tanpa stock_movements; audit domain `catalog_price_approved`/`catalog_category_created`/`catalog_product_created` terbentuk. Edit produk existing dan barcode terpisah ditunda (pakai SKU). UI Tahap 3F2 dirilis production bersama Tahap 3F: `ApprovalsPage` ditulis ulang dengan empat tab pengajuan untuk kasir/owner pengganti (Ubah Harga, Produk Baru, Kategori Baru, Umum; tanpa opsi pembelian/penyesuaian stok), `components/approvals/ApprovalForms.tsx` (form harga 1-produk-banyak-unit dengan format ribuan + ringkasan lama→baru, kategori, produk dengan unit dinamis, general) dan `ApprovalDetails.tsx` (tabel diff harga, detail produk/kategori, fallback payload lama), serta helper `lib/approvalCatalog.ts`. Form harga nonaktif + penjelasan bila `is_primary=0`; bila data `is_primary` tak ada, form tetap tampil dan error `PRICE_CENTRAL_ONLY` ditampilkan. Owner normal hanya review (tanpa form pengajuan), dengan modal konfirmasi efek approve dan penolakan beralasan; konflik 409 ditampilkan inline, list dimuat ulang, approval tetap pending dan tetap bisa ditolak. Owner pengganti memakai UI kasir tanpa tombol keputusan. Verifikasi UI desktop/mobile lolos; screenshot sementara di luar repo dihapus. Dengan rilis Tahap 3F ini, seluruh approval harga/katalog Tahap 3 selesai; edit produk existing dan barcode terpisah tetap ditunda.
- Tahap 3E (3E1 backend + 3E2 UI pengeluaran kasir dan koreksi berjejak) **dirilis ke production** pada commit rilis Tahap 3E dengan migration `0013_expense_governance.sql` applied online. Backend: router `src/worker/routes/expenses.ts` yang di-mount di `src/worker/index.ts`, dan query dashboard/export `reports.ts` yang hanya menghitung expense `status='active'` memakai `expense_date`. Aturan: kasir/owner pengganti membuat expense manual (kategori kanonik `Operasional`/`Transport`/`Lain-lain`; kategori pembelian stok dan gaji/upah ditolak; amount integer >0; `expense_date` dipaksa hari WIB ini), hanya melihat/mengubah/menghapus catatan manual miliknya di cabang sesi pada hari WIB yang sama; expense sistem (`purchase_id`/`payroll_id`) tersembunyi dari kasir/pengganti dan tidak dapat diedit/dihapus/dikoreksi. Lewat hari → `403 EXPENSE_LOCKED`; DELETE same-day adalah soft delete idempoten; koreksi setelah hari berganti hanya owner normal dengan alasan wajib: baris lama `corrected`, baris baru `active` dengan `replaces_id`, `created_by`/tanggal/cabang asli dipertahankan. Setiap create/update/delete/correct/replacement menulis `expense_revisions` + audit `expense_created/updated/deleted/corrected`. UI Tahap 3E2 dirilis bersama Tahap 3E: `ExpensesPage` ditulis ulang dengan form tambah (nominal berformat ribuan), edit, hapus dengan alasan opsional, modal koreksi owner (alasan wajib), badge Terkunci/Hasil koreksi/sumber (Manual/Ongkir pembelian/Gaji-payroll), filter `date_from/date_to` + toggle `include_history` khusus owner normal, serta tampilan kasir/owner pengganti yang hanya memuat catatan manual miliknya tanpa kontrol owner. Navigasi `Pengeluaran` di `Layout.tsx` kini tampil untuk owner normal, kasir, dan owner Mode Pengganti; guard `App.tsx` diubah dari owner-only menjadi semua peran dan tab `expenses` dikeluarkan dari fallback owner-only 3C2.x; tipe `Expense` diperluas. Upload foto nota masih ditunda; `receipt_url` opsional (hanya http/https).
- Helper murni `src/worker/lib/inventory.ts` menyediakan perhitungan weighted-average tanpa membulatkan HPP pecahan. Checkout 3B dan posting pembelian 3C1 menjaga pembaruan inventori atomik melalui SQL kondisional di batch D1; helper belum dipakai untuk posting pembelian.
- `transaction_items.unit_cost` menyimpan snapshot HPP per satuan jual (`avg_cost_per_base * conversion_qty`). HPP tidak disertakan pada respons produk, checkout, maupun detail transaksi untuk kasir; owner dapat melihat snapshot pada detail. Void memakai batch atomik dan menolak void ulang tanpa mengubah stok atau utang lagi.
- Kasbon menggunakan `customers.total_debt` dan `debt_payments`; transaksi kasbon memerlukan pelanggan. Void oleh owner mengembalikan stok dan menyesuaikan utang pelanggan bila transaksi terkait kasbon.
- Pengeluaran dibatasi ke owner.
- Owner mode normal tidak dapat membuat transaksi operasional; `POST /api/transactions` menolaknya di backend dan UI menonaktifkan checkout. Owner Mode Pengganti dapat bertransaksi dengan konteks cabang sesi hanya setelah kasir pada cabang tersebut ditandai tidak hadir terlebih dahulu.
- Waktu bisnis menggunakan `Asia/Jakarta` untuk tanggal transaksi, invoice, dan filter harian.
- Owner dapat melihat laporan dan ekspor untuk cabang aktif; tidak ditemukan laporan gabungan lintas cabang.
- `public/sw.js` melewatkan permintaan `/api/*` tanpa cache. Jangan mengubah perilaku ini tanpa kebutuhan dan validasi khusus.

## Login dan sesi

- Login menggunakan JWT HMAC-SHA256 dan verifikasi hash kata sandi PBKDF2 melalui Web Crypto API.
- JWT membawa `session_id`, `branch_id`, `mode`, dan tanggal bila akses terbatas tanggal; server memvalidasi sesi aktif sebelum menerima token.
- `auth_sessions` membatasi satu sesi aktif per akun dan satu sesi aktif per cabang. Owner normal memiliki sesi dengan `branch_id` null sehingga tidak menempati cabang.
- Logout dan force logout mengakhiri sesi sehingga token terkait ditolak middleware; hook yang sama menutup segmen kehadiran terkait.
- `auth_sessions.last_activity_at` diperbarui dari aktivitas API terautentikasi maksimal sekali per 5 menit; endpoint `POST /api/attendance/heartbeat` disediakan untuk client Tahap 2B. Sesi kasir dari tanggal WIB sebelumnya, sesi `valid_for_date` kedaluwarsa, dan token expired dengan signature valid ditutup beserta segmen kehadirannya lalu request ditolak `401` agar login ulang.
- Client menyimpan token di penyimpanan browser, memanggil `POST /api/auth/logout` saat keluar, dan menampilkan pemberitahuan sesi berakhir setelah respons `401`.
- Kasir memakai izin tetap atau penugasan pengganti hari ini; tanpa cabang pilihan, cabang utama digunakan. Jika cabang tidak dapat ditentukan, login mengembalikan `409` dengan `code: BRANCH_SELECTION_REQUIRED` dan daftar cabang yang ditampilkan UI untuk dipilih.
- Owner mode normal memilih cabang aktif melalui `X-Branch-Id` yang divalidasi. Owner Mode Pengganti memakai cabang dari sesi dan tidak mempercayai header client; UI menampilkan cabang tersebut terkunci.
- Owner Mode Pengganti hanya dapat login setelah owner mode normal menandai kasir aktif tidak hadir pada cabang dan tanggal WIB terkait. Tanpa prasyarat ketidakhadiran kasir tersebut, login Mode Pengganti ditolak. Alur absensi lebih dahulu lalu Mode Pengganti ini telah diuji di production dan berjalan sesuai persyaratan bisnis. Sesi pengganti owner tidak dihitung sebagai kehadiran/gaji kasir dan tidak membuat `attendance_days`.
- Token lama yang tidak memiliki sesi server tidak berlaku setelah backend Tahap 1A digunakan; pengguna perlu login ulang.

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

- Jangan mengubah migrasi yang sudah diterapkan, khususnya `0004` dan `0005`; tambahkan migrasi baru dengan nomor berurutan.
- Jangan memakai `products.stock_base` sebagai pengganti inventori cabang; perubahan stok cabang harus konsisten dengan `branch_inventory` dan `stock_movements`.
- Perubahan pada route, middleware, atau helper autentikasi harus mempertahankan pembatasan role, sesi, cabang, dan penyaringan HPP.
- Perubahan pada transaksi perlu menjaga stok, kasbon, pembayaran utang, void, serta snapshot `unit_cost`.
- Jangan mengubah `wrangler.jsonc` atau binding D1 tanpa memeriksa dampak deployment.
- Jangan membuat service worker menyimpan respons API.
- README ditemukan belum mencerminkan seluruh kondisi cabang/migrasi terkini; verifikasi kode dan migrasi sebagai sumber aktual sebelum mengandalkannya.
