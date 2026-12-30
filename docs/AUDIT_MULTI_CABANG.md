# Audit Multi-Cabang

## Basis audit

Audit ini membandingkan kondisi kode dan skema yang ditemukan dengan `docs/FEATURE_SPEC.md`. Status deployment di bawah berasal dari keterangan pengguna: migration 0004 dan 0005 sudah diterapkan ke database online dan POS live sudah multi-cabang. Audit awal tidak mengakses D1 online dan tidak melakukan deploy; validasi lanjutan Tahap 1A/1B dilakukan read-only pada D1 production dan melalui pengujian alur production.

Migration `0004_temporary_pdf_catalog.sql` dan `0005_multi_branch.sql` sudah diterapkan. Jangan mengubah, menghapus, atau membuat ulang kedua migration tersebut; perubahan skema berikutnya harus memakai migration baru berurutan.

Migration `0006_branch_sessions_and_audit.sql` menambah skema Tahap 1A dan telah diterapkan ke D1 lokal untuk validasi serta ke database online untuk pengujian production.

Migration `0007_notifications_and_approvals.sql` sudah diterapkan ke D1 online bersama deploy Tahap 1C (commit `8393e60`, Version ID `a74736db-0961-4a31-b7f9-b0525a9424b9`) dan smoke test manual production telah lolos. Migration `0008_attendance_foundation.sql` sudah diterapkan ke D1 online sebagai bagian Tahap 2A production (commit `1779861`, Version ID `0aaa72ee-4051-4420-8997-fb473a4cb2bc`).

## Temuan khusus migration dan akses cabang

### Migration 0004 — katalog PDF sementara

- Migration ini tidak membuat tabel atau kolom baru; ia menambah kategori, produk, dan satuan ke tabel yang sudah ada: `categories`, `products`, dan `product_units`.
- Katalog berisi 102 SKU bertanda `TMP-PDF-*`; produk disisipkan nonaktif dengan stok, HPP, batas stok minimum, dan harga jual bernilai nol.
- Kode aplikasi tidak merujuk nama migration atau awalan SKU tersebut. Produk sementara tampil melalui dukungan umum untuk menampilkan produk nonaktif (`include_inactive`) pada halaman produk owner; dukungan ini memakai kolom `products.is_active` yang sudah ada, bukan skema khusus migration 0004.
- Jadi, kode tidak bergantung pada tabel/kolom baru dari migration 0004; data yang dimasukkan tetap menggunakan skema produk dan kategori dasar.

### Migration 0005 — multi-cabang

- Kode bergantung pada skema yang ditambahkan migration 0005: tabel `branches` dan `branch_inventory`, `users.branch_id`, serta `branch_id` pada `customers`, `transactions`, `debt_payments`, `stock_movements`, dan `expenses`.
- Migration membuat cabang utama, lalu mengisi `users.branch_id` kasir ke cabang utama. Data lama pada pelanggan, transaksi, pembayaran kasbon, pergerakan stok, dan pengeluaran juga ditautkan ke cabang utama.
- `branch_inventory` mempunyai kunci gabungan `(branch_id, product_id)` dan kolom `stock_base`. Migration menyalin stok lama dari `products.stock_base` ke inventori cabang utama untuk seluruh produk saat migration dijalankan.
- `users.branch_id` adalah penugasan cabang utama kasir saat ini; tidak ditemukan tabel izin banyak-cabang untuk pengguna.
- Pada skema awal migration 0005, HPP masih global di `products.cost_price_per_base`; migration 0010 menambahkan HPP per cabang dan checkout Tahap 3B memakai `branch_inventory.avg_cost_per_base`. Harga satuan jual tetap global di `product_units.sell_price`; `transaction_items.unit_cost` dan `unit_price` merupakan snapshot pada transaksi.

### Migration 0006 — sesi, izin, absensi, pengganti, audit

- `user_branch_permissions` menyimpan izin tetap per kasir dan memastikan maksimal satu cabang utama lewat unique partial index; backfill mengambil `users.branch_id` yang ada.
- `auth_sessions` menyimpan sesi owner normal, kasir, dan owner pengganti. Unique partial indexes menegakkan maksimal satu sesi aktif per akun dan satu per cabang; sesi owner normal memakai `branch_id = NULL`.
- `cashier_absences` menyimpan tanggal absen, dan `substitute_assignments` memberi akses kasir pengganti untuk cabang/tanggal tertentu. Tanggal akses memakai `Asia/Jakarta`.
- `audit_logs` menyimpan tindakan sesi, izin, absensi, dan pengganti. API hanya menyediakan GET; penulisan dilakukan oleh route backend, tanpa endpoint edit/hapus.

### Migration 0008 — fondasi absensi

- `auth_sessions.last_activity_at` ditambahkan dan di-backfill dari `started_at`; aktivitas API terautentikasi memperbaruinya maksimal sekali per 5 menit, dengan heartbeat terpisah untuk client Tahap 2B.
- `branch_work_settings` menyimpan pengaturan per cabang dengan default Senin-Sabtu `08:00-17:00` WIB, `work_days_mask` `63`, dan toleransi `30` menit. Owner dapat mengubahnya; perubahan tidak menghitung ulang absensi lama.
- `attendance_days` menyimpan satu hari kehadiran per kasir/tanggal WIB, `attendance_sessions` menyimpan setiap segmen cabang/sesi termasuk `owner_substitute` yang tidak dihitung, dan `attendance_edits` menyimpan riwayat koreksi owner.
- `cashier_absences` dipertahankan sebagai kunci login dan prasyarat pengganti. Status `izin`/`sakit`/`tidak_hadir` disinkronkan ke tabel lama; backfill migration menandai absensi aktif yang sudah ada sebagai `attendance_days` berstatus `tidak_hadir`. Endpoint absensi lama tetap bekerja.
- Timestamp kejadian memakai ISO UTC, sedangkan `work_date` dan filter laporan memakai tanggal eksplisit `YYYY-MM-DD` WIB.

### Validasi cabang oleh backend

- Kasir memakai `branch_id` dari sesi server yang valid dan middleware memeriksa izin tetap/pengganti serta status absen; header atau body client tidak mengganti konteks sesi.
- Owner mode normal membaca `X-Branch-Id`, memvalidasi bilangan bulat positif dan cabang aktif, lalu menggunakannya sebagai konteks request.
- Owner Mode Pengganti memakai cabang yang tertanam pada sesi server dan middleware memeriksa cabang tersebut masih aktif serta ada kasir aktif yang ditandai tidak hadir pada tanggal WIB itu.
- Route transaksi, pelanggan, stok, laporan, dan pengeluaran menggunakan konteks cabang backend dalam query atau penulisan data.
- Karena itu, kasir tidak dapat membuka cabang lain hanya dengan mengganti `branch_id` di request/header. Owner mode normal dapat memilih cabang aktif mana pun melalui header yang divalidasi.

## Perbandingan target Tahap 0 sampai Tahap 7

Status menunjukkan tingkat implementasi target, bukan status migration/deployment. File di kolom terkait adalah area kode yang ada atau kemungkinan terdampak berdasarkan struktur proyek; fitur baru dapat memerlukan file dan migration tambahan.

| Tahap | Target spesifikasi dan status | File terkait | Risiko utama |
| --- | --- | --- | --- |
| **0 — audit proyek dan AI_CONTEXT** | **Sudah ada.** Spesifikasi target, konteks proyek, dan perbandingan audit tersedia. | `docs/FEATURE_SPEC.md`, `docs/AI_CONTEXT.md`, `docs/AUDIT_MULTI_CABANG.md`. | Dokumen konteks dan audit perlu diperbarui jika spesifikasi berubah agar keputusan tahap berikutnya memakai target yang benar. |
| **1A — backend sesi, izin, pengganti, audit** | **Sudah ada.** Backend memakai sesi server dengan batas unik per akun/cabang, izin tetap kasir dengan cabang utama, kunci absen, penugasan pengganti tanggal WIB, Mode Pengganti, logout/force logout, serta audit log baca-saja. | `migrations/0006_branch_sessions_and_audit.sql`, `src/worker/lib/auth.ts`, `src/worker/middleware/auth.ts`, `src/worker/routes/auth.ts`, `src/worker/routes/branches.ts`, `src/worker/routes/transactions.ts`. Route baru dimount melalui `authRoutes` yang sudah terpasang di `src/worker/index.ts`. | Token lama tanpa sesi server ditolak sehingga pengguna perlu login ulang. Larangan transaksi owner normal juga diterapkan di backend. Migration 0006 telah diterapkan ke D1 lokal dan online; alur production telah diuji. |
| **1B — UI login cabang dan pengelolaan sesi/pengganti** | **Sudah ada.** Login menangani pemilihan cabang (`BRANCH_SELECTION_REQUIRED`/`BRANCH_NOT_ALLOWED`) dan Owner Mode Pengganti lewat `GET /api/auth/substitute-branches`; logout memanggil server; layout menampilkan cabang sesi terkunci; Pengaturan Owner memiliki tab Toko & Cabang, Pengguna & Izin (izin banyak cabang dan cabang utama), Sesi & Absensi (force logout, absen, pengganti), dan Audit Log baca-saja. Owner normal tidak dapat checkout POS, sedangkan owner Mode Pengganti dapat bertransaksi hanya setelah prasyarat ketidakhadiran kasir terpenuhi. | `src/client/App.tsx`, `src/client/components/Layout.tsx`, `src/client/lib/api.ts`, `src/client/pages/LoginPage.tsx`, `src/client/pages/SettingsPage.tsx`, `src/client/pages/PosPage.tsx`, `src/client/types.ts`, `src/worker/routes/auth.ts`, `src/worker/routes/transactions.ts`. | Verifikasi build, alur API lokal, dan alur production absensi serta Mode Pengganti sudah dilakukan. Validasi visual menyeluruh pada seluruh perangkat belum tercatat. |
| **1C — notifikasi, approval, audit UI** | **Sudah ada dan sudah production.** Tabel `notifications` dan `approval_requests` (migrasi `0007`), endpoint notifikasi & approval dengan guard atomik anti double-approve, penyaringan HPP untuk kasir, lonceng notifikasi dengan badge & suara yang bisa dimatikan, kotak approval (`ApprovalsPage`), notifikasi force logout, serta filter pencarian & aksi pada Audit Log baca-saja. | `migrations/0007_notifications_and_approvals.sql`, `src/worker/routes/approvals.ts`, `src/worker/routes/auth.ts`, `src/worker/index.ts`, `src/client/lib/notifications.ts`, `src/client/components/NotificationBell.tsx`, `src/client/components/Layout.tsx`, `src/client/pages/ApprovalsPage.tsx`, `src/client/pages/SettingsPage.tsx`, `src/client/App.tsx`, `src/client/types.ts`. | Commit `8393e60`; migration `0007` sudah diterapkan ke D1 online; deploy Version ID `a74736db-0961-4a31-b7f9-b0525a9424b9`; smoke test manual production lolos. |
| **2 — absensi dan gaji** | **Sebagian: 2A backend absensi, 2B UI absensi, 2C1 backend payroll, dan 2C2 UI payroll sudah production.** Backend absensi mencatat kehadiran harian, segmen cabang, status, koreksi owner, heartbeat, pengaturan jam, laporan, serta audit. Backend payroll menyediakan profil per kasir, preview, draft, penyesuaian, pembayaran, snapshot terkunci, dan endpoint slip kasir. UI menyediakan pengelolaan profil/periode owner dan slip baca-saja kasir. | `migrations/0008_attendance_foundation.sql`, `migrations/0009_payroll_foundation.sql`, `src/worker/lib/attendance.ts`, `src/worker/lib/payroll.ts`, `src/worker/routes/attendance.ts`, `src/worker/routes/payroll.ts`, `src/worker/index.ts`, `src/client/pages/AttendancePage.tsx`, `src/client/pages/MyAttendancePage.tsx`, `src/client/pages/PayrollPage.tsx`, `src/client/pages/MyPayrollPage.tsx`, `src/client/lib/payroll.ts`, `src/client/App.tsx`, `src/client/components/Layout.tsx`, `src/client/types.ts`. | Tahap 2A: commit `1779861`, migration `0008` applied, deploy Version ID `0aaa72ee-4051-4420-8997-fb473a4cb2bc`. Tahap 2B: commit `7417700`, deploy Version ID `b5829540-f8c9-4c03-b92f-f75e5e30f4ca`. Tahap 2C1: commit `61f5c60`, migration `0009` applied, deploy Version ID `cb78584b-5c8f-4eec-a9f7-0711fae4fc69`. Tahap 2C2: commit `d01b900`, deploy Version ID `a756404f-f08c-4ae4-ba30-8c682884ad21`; UI sudah production, tanpa migration baru dan tanpa membuat profil gaji/payroll production saat rilis. |
| **3 — pembelian stok, HPP rata-rata, harga, produk/kategori, pengeluaran** | **3A, 3B, dan backend 3C1 sudah production.** Migration `0010_branch_inventory_cost.sql` menambah HPP per cabang dengan baseline perkiraan dari HPP global lama dan melengkapi pasangan inventori yang hilang dengan stok 0. Tahap 3A commit `f7ea935`, Version ID `18ead71d-1de0-4f7e-bdae-e02b1326da7a`. Tahap 3B commit `987874e`, migration `0011_inventory_atomic_guards.sql` applied online, Version ID `afe5a416-0411-43b1-9396-245adb4054ca`. Checkout memakai HPP cabang; pengurangan stok atomik dan stok negatif diblokir; void idempoten; detail transaksi kasir dibatasi; produk baru/import menjaga inventori semua cabang dan stok awal cabang aktif saja. Backend 3C1 menyediakan supplier, pengajuan/approval pembelian, HPP weighted-average setelah diskon, ongkir sebagai pengeluaran, dan utang supplier; movement pembelian bertipe stok masuk `in` dan tertaut melalui `purchase_id`. Commit kode `f8a1214`, migration `0012_structured_purchases.sql` applied online, Version ID `c3c1bf52-8e13-492c-b0d7-85161b8ccd98`. Suppliers, purchases, dan purchase_items kosong saat rilis. UI 3C2, harga/katalog approval, serta pengeluaran kasir/koreksi belum dikerjakan. | `migrations/0010_branch_inventory_cost.sql`, `migrations/0011_inventory_atomic_guards.sql`, `migrations/0012_structured_purchases.sql`, `src/worker/lib/inventory.ts`, `src/worker/routes/products.ts`, `src/worker/routes/transactions.ts`, `src/worker/routes/suppliers.ts`, `src/worker/routes/purchases.ts`, `src/worker/index.ts`. | Production sebelum/sesudah migration: 2 cabang, 102 produk, 204 baris inventori, 0 pasangan hilang, 0 stok negatif, total stok 1, 0 expenses, 1 stock movement type `in` (ID sum 6, kuantitas 1), tabel supplier/pembelian/item kosong, purchase guard 0. Semua movement lama tetap `purchase_id IS NULL`; foreign_key_check bersih; empat trigger immutable terpasang. Checkout dan posting pembelian memakai UPDATE bersyarat dan D1 batch dengan guard rollback; audit/notifikasi pembelian tidak memuat nilai HPP, harga, atau utang bagi kasir. HPP pembelian memakai harga bersih setelah diskon tanpa alokasi ongkir; ongkir ditautkan sebagai pengeluaran; stok, HPP, utang, expense, audit, notifikasi, dan transisi approval dalam batch. Endpoint stok langsung owner masih sementara sampai UI 3C2 menggantikannya. Koreksi pembelian memakai transaksi pembalik; retur di luar Tahap 3. |
| **4 — mutasi antar-cabang** | **Belum ada.** Alur barang dalam perjalanan, penerimaan/penolakan cabang tujuan, pengembalian stok, laporan, notifikasi, dan struk mutasi tidak ditemukan. | Route dan halaman mutasi baru, `src/worker/index.ts`, area `src/worker/routes/products.ts`, komponen struk, serta migration baru. | Stok bisa hilang atau dihitung ganda selama perjalanan; HPP yang berpindah harus mengikuti aturan rata-rata tujuan dan pengirim tidak boleh menerima mutasinya sendiri. |
| **5 — dashboard owner global** | **Sebagian.** Dashboard dan laporan owner ada, tetapi dibatasi ke cabang aktif; ringkasan semua cabang, perbandingan tren/cabang, dan pembelian stok terpisah dari pengeluaran operasional tidak ditemukan. | `src/worker/routes/reports.ts`, `src/client/pages/DashboardPage.tsx`, `src/client/components/Layout.tsx`, `src/client/lib/api.ts`. | Agregasi lintas cabang dapat menggandakan transaksi atau mencampur saldo pelanggan; batas cabang harus dihapus hanya untuk query global yang memang diotorisasi owner. |
| **6 — export laporan XLSX/PDF** | **Sebagian.** XLSX, CSV, dan TSV untuk ekspor laporan tersedia di UI dashboard; endpoint juga menyediakan CSV dan data JSON. Export PDF, filter cabang/semua cabang, dan cakupan lengkap absensi, gaji, stok, kasbon, serta mutasi tidak ditemukan. | `src/client/pages/DashboardPage.tsx`, `src/client/lib/spreadsheet.ts`, `src/worker/routes/reports.ts`, utilitas PDF baru bila dibutuhkan. | Format dan total harus konsisten; ekspor tidak boleh membocorkan HPP kepada kasir dan perlu membedakan semua cabang dari satu cabang. |
| **7 — pengguna, backup/reset, pengaturan tampilan** | **Sebagian.** Kolom `users.is_active`, pengelolaan pengguna owner, dan pemeriksaan akun aktif sudah ada. Backup/restore, reset dengan backup otomatis dan konfirmasi, arsip akun tanpa menggunakan ulang username, serta tema/ukuran font/pengaturan suara per akun tidak ditemukan. | `src/worker/routes/auth.ts`, `src/worker/middleware/auth.ts`, `src/client/pages/SettingsPage.tsx`, `src/client/lib/api.ts`, serta migration, route, dan UI baru untuk backup/reset dan preferensi pengguna bila diperlukan. | Riwayat terkait pengguna nonaktif harus tetap utuh dan username tidak boleh dipakai ulang; reset berisiko menghapus data penting sehingga backup, restore, otorisasi, dan konfirmasi harus diuji. |

### Aturan lintas tahap yang sudah/sebagian ada

- Produk dan kategori global serta harga jual bersama antarcabang sudah sesuai dengan model spesifikasi saat ini; stok dan HPP operasional dipisah per cabang di `branch_inventory`. Migration 0010 production menambah `avg_cost_per_base`, `cost_source`, dan `cost_updated_at`; baseline HPP merupakan perkiraan dari HPP global lama dan tidak mengubah total stok. Checkout production Tahap 3B memakai HPP cabang; produk baru/import membuat inventori semua cabang dengan stok awal hanya di cabang aktif. Harga belum mempunyai proses perubahan dari pusat dengan approval.
- Role backend owner/kasir dan perlindungan HPP pada endpoint POS sudah ada. Owner mode normal kini ditolak membuat transaksi operasional di backend dan tombol checkout dinonaktifkan di UI; owner Mode Pengganti dapat bertransaksi dengan cabang sesi terkunci.
- `transaction_items.unit_price` dan `unit_cost` menyimpan snapshot; checkout Tahap 3B mengisi `unit_cost` dari HPP cabang dikalikan konversi satuan, tanpa mengubah transaksi lama. Kasir tidak menerima `unit_cost`; detail owner tetap dapat membacanya. Pengurangan stok dan void menggunakan batch atomik; void ulang ditolak.
- Sesi server menyimpan konteks cabang kasir/pengganti dan middleware menolak sesi berakhir, akun nonaktif, absen hari ini, izin tanggal yang sudah habis, sesi kasir dari tanggal WIB sebelumnya, serta token expired sambil menutup segmen kehadiran terkait.
- Backup/restore, reset, dan pengaturan tampilan per akun belum ditemukan; target tersebut tercakup pada Tahap 7.
- Prinsip mobile-first perlu divalidasi per halaman pada kriteria selesai; keberadaan layout responsif saja tidak membuktikan seluruh layar bebas overflow.

## Implementasi Tahap 1A dan 1B saat ini

- Migration `migrations/0006_branch_sessions_and_audit.sql` menambah izin cabang kasir, sesi aktif, absensi, penugasan pengganti, dan audit log; sudah diterapkan ke D1 lokal dan database online.
- Backend: `src/worker/lib/auth.ts`, `src/worker/middleware/auth.ts`, `src/worker/routes/auth.ts`, `src/worker/routes/branches.ts`, dan `src/worker/routes/transactions.ts`; endpoint auth baru dipasang lewat `authRoutes` yang sudah dimount di `src/worker/index.ts`. `GET /api/auth/substitute-branches` publik ditambahkan untuk pilihan cabang Owner Mode Pengganti.
- Frontend Tahap 1B: `src/client/pages/LoginPage.tsx`, `src/client/App.tsx`, `src/client/components/Layout.tsx`, `src/client/lib/api.ts`, `src/client/pages/SettingsPage.tsx`, `src/client/pages/PosPage.tsx`, dan `src/client/types.ts`.
- `docs/AI_CONTEXT.md` dan dokumen ini diperbarui mengikuti implementasi Tahap 1B.
- Validasi lokal: `npm run build` berhasil; alur API login cabang, izin banyak cabang, absen, pengganti, Mode Pengganti, logout/force logout, larangan transaksi owner normal, dan audit log diuji pada D1 lokal lalu data uji dibersihkan.

## Implementasi Tahap 1C, 2A, 2B, 2C1, dan 2C2 saat ini

- Tahap 1C sudah production: commit `8393e60`, migration `0007` diterapkan, deploy Version ID `a74736db-0961-4a31-b7f9-b0525a9424b9`, smoke test manual lolos.
- Tahap 2A production: commit `1779861`, migration `0008` sudah applied online, deploy Version ID `0aaa72ee-4051-4420-8997-fb473a4cb2bc`. Tahap 2A menambahkan `migrations/0008_attendance_foundation.sql`, `src/worker/lib/attendance.ts`, dan `src/worker/routes/attendance.ts`; route `/api/attendance` dimount di `src/worker/index.ts`. Hook siklus sesi/absensi dipasang di `src/worker/routes/auth.ts` dan `src/worker/middleware/auth.ts`; verifikasi JWT expired dengan signature valid ditambahkan di `src/worker/lib/auth.ts`.
- Endpoint baru: `GET /api/attendance/me`, `POST /api/attendance/heartbeat`, `GET /api/attendance/reports`, `GET/PATCH /api/attendance/days/:id`, `PUT /api/attendance/status`, `GET /api/attendance/settings`, dan `PUT /api/attendance/settings/:branchId`. Endpoint lama `/api/auth/absences` dan pengganti tetap berfungsi.
- Keputusan Tahap 2 yang diterapkan: jam kerja default Senin-Sabtu `08:00-17:00` WIB, mask `63`, toleransi `30` menit; pengaturan per cabang tidak menghitung ulang absensi lama; login hari libur jadwal tetap dicatat `hadir`; satu hari per kasir/tanggal WIB dengan semua segmen cabang; browser tertutup/lintas hari memakai `last_activity_at` atau batas `00:00` WIB dengan `checkout_source` dan `needs_review=1`; force logout memakai waktu force logout; Owner Mode Pengganti `counted_for_attendance=0` tanpa `attendance_days`; status pengunci dan pengganti disinkronkan; keterlambatan dari cabang login pertama; audit action `attendance_status_set`, `attendance_corrected`, `attendance_session_closed`, `attendance_settings_updated`.
- Aturan payroll mengikuti `docs/FEATURE_SPEC.md`: bobot hadir/terlambat 1, setengah hari 0.5, izin/sakit/tidak hadir 0; libur mingguan di luar denominator bulanan, sedangkan libur pada hari wajib kerja berbobot 1 untuk bulanan; denominator efektif mengikuti `effective_from`; uang makan/transport dihitung per hari kerja; penyesuaian manual memakai rupiah integer dan alasan; pembulatan akhir Rp100 terdekat.
- Verifikasi lokal Tahap 2A: `npm run db:migrate:local` berhasil; 89 pemeriksaan API lokal dengan akun/cabang/data uji `TEST_2A_` lolos (pengaturan, login/logout/pindah cabang, hari libur, koreksi owner, force logout, kunci status/pengganti, legacy absensi, Mode Pengganti owner, perubahan izin, penonaktifan akun, tutup lintas hari/midnight, audit, heartbeat/throttle); seluruh data uji dan cabang uji sudah dibersihkan dan akun asli lokal tidak diubah.
- Tahap 2B frontend diimplementasikan pada `AttendancePage`, `MyAttendancePage`, `App`, `Layout`, `SettingsPage`, dan `types`; heartbeat kasir dikirim saat aplikasi siap, tiap 5 menit, dan saat tab kembali terlihat setelah waktunya. Tahap 2B sudah production: commit `7417700`, Version ID `b5829540-f8c9-4c03-b92f-f75e5e30f4ca`.
- Detail `GET /api/attendance/days/:id` kini menyertakan sesi Owner Pengganti hanya bila cabangnya dipakai kasir pada hari itu atau terkait assignment absensi kasir/tanggal; hasil diurutkan waktu dan memakai `EXISTS` agar satu segmen tidak terduplikasi. Tidak ada perubahan skema.
- Verifikasi Tahap 2B lokal memakai fixture bernama `TEST_2B_VERIFY_20261231_*`: laporan/preset/filter/ringkasan, cabang filter tanpa duplikasi, detail Owner Pengganti cabang terkait dan tidak terkait, koreksi dengan alasan, status izin/sakit/tidak hadir beserta kunci login, pengaturan hari/jam/toleransi, Absensi Saya hanya milik sendiri, penolakan endpoint detail untuk kasir, dan heartbeat awal telah diuji. Fixture Tahap 2B ini dibersihkan setelah pengujian; akun lokal lain tidak diubah.
- Uji visual laporan/detail pada 390x844, 820x1180, dan 1440x900 tidak menemukan horizontal overflow; tabel penuh tampil di laptop. Uji login yang ditolak dan akses endpoint detail oleh kasir menghasilkan HTTP 403 yang diharapkan (tercatat sebagai error request browser); tidak ditemukan error JavaScript runtime. Interval heartbeat 5 menit tidak ditunggu selama uji manual.
- Tahap 2C1 backend menambah migration `0009_payroll_foundation.sql`, tabel `salary_profiles`, `payrolls`, `payroll_adjustments`, relasi `expenses.payroll_id`, helper kalkulasi `src/worker/lib/payroll.ts`, dan route `/api/payroll` yang dimount di `src/worker/index.ts`. Tahap 2C1 sudah production: commit `61f5c60`, migration `0009` applied, deploy Version ID `cb78584b-5c8f-4eec-a9f7-0711fae4fc69`.
- API 2C1 mencakup profil owner, preview bulanan, daftar/detail payroll, pembuatan dan hitung ulang draft, tambah/hapus penyesuaian, pembayaran dengan expense/audit/snapshot, serta slip hanya untuk payroll kasir yang sudah dibayar. Trigger D1 mencegah perubahan/penghapusan payroll dibayar dan penyesuaian payroll dibayar.
- Saat kasir benar-benar login pada hari yang sebelumnya ditandai `libur`, status hari diperbarui menjadi status kerja sistem; payroll memakai status akhir tersebut.
- Verifikasi lokal 2C1: 37 assertion API payroll lulus untuk bobot/status/libur, denominator, jenis gaji, tunjangan, pembulatan, penyesuaian, draft setelah koreksi, snapshot terkunci, serta batas akses kasir. Uji lanjutan mengonfirmasi default cabang denominator, denominator yang dimulai pada `effective_from`, penghapusan penyesuaian draft, dan transisi status `libur` saat login nyata. Fixture `TEST_2C_` sudah dibersihkan dan trigger payroll tetap tersedia.
- UI gaji Tahap 2C2 production pada `PayrollPage`, `MyPayrollPage`, `src/client/lib/payroll.ts`, `App`, `Layout`, dan `types`; commit `d01b900`, Version ID `a756404f-f08c-4ae4-ba30-8c682884ad21`. Rilis frontend-only, tidak ada migration baru, dan tidak ada profil gaji/payroll production yang dibuat; smoke test manual production dinyatakan aman. Tahap 3A kemudian dirilis production: commit `f7ea935`, migration `0010` applied online, Version ID `18ead71d-1de0-4f7e-bdae-e02b1326da7a`. Tahap 3B kini production: commit `987874e`, migration `0011` applied online, Version ID `afe5a416-0411-43b1-9396-245adb4054ca`. Backend 3C1 kini production: commit `f8a1214`, migration `0012` applied online, Version ID `c3c1bf52-8e13-492c-b0d7-85161b8ccd98`; supplier, pembelian, dan item pembelian masih kosong. UI pembelian 3C2 belum dikerjakan. Endpoint stok langsung owner masih sementara sampai UI 3C2 menggantikannya. Harga/katalog approval, pengeluaran kasir/koreksi, export absensi, dashboard, dan sinkronisasi stok ke website tetap belum dikerjakan.
- Verifikasi UI 2C2 memakai login owner dan kasir nyata fixture `TEST_2C2_`: penyimpanan profil tiga jenis, preview, pembuatan draft, tambah/hapus penyesuaian, hitung ulang, pembayaran, kunci snapshot, filter status, dan slip dibayar milik kasir sendiri lulus; draft kasir lain tidak tampil. Fixture tidak membuat payroll Dibayar untuk kasir kedua, sehingga perbandingan silang dua slip Dibayar belum diuji di UI. Halaman profil/periode, preview, detail payroll, konfirmasi bayar, dan slip diuji pada 390x844, 820x1180, serta 1440x900 tanpa horizontal overflow. Dua bug frontend—metadata penyesuaian payroll dibayar setelah reload dan hasil daftar stale saat filter berubah cepat—diperbaiki dan diuji ulang. Tidak ditemukan error JavaScript; ada peringatan Vite `stream` externalized. Semua fixture, sesi, audit, absensi, expense gaji, profil, payroll, dan cabang uji lokal dibersihkan; jumlah akun/cabang kembali ke baseline 6/3, profil/payroll kembali 0, dan lima trigger payroll diverifikasi dipulihkan. Chunk client lebih dari 500 kB masih menjadi perhatian.

### Hasil uji absensi dan Mode Pengganti production

- Owner mode normal menandai kasir tidak hadir terlebih dahulu melalui alur Pengaturan; penandaan absensi tercatat di audit log production.
- Setelah ketidakhadiran kasir tercatat pada tanggal WIB terkait, owner dapat login Mode Pengganti dan sesi owner Mode Pengganti aktif pada cabang tersebut.
- Owner Mode Pengganti tidak dapat aktif tanpa prasyarat ketidakhadiran kasir; login ditolak bila tidak ada kasir aktif yang ditandai tidak hadir pada cabang dan tanggal tersebut.
- Selama owner Mode Pengganti menempati cabang, login kasir pada cabang yang sama ditolak. Setelah owner logout dan absensi kasir dibatalkan, kasir dapat login kembali ke cabang tersebut.
- Alur absensi kasir lebih dahulu, lalu owner Mode Pengganti, berjalan aman dan sesuai persyaratan bisnis production.

## Snapshot perubahan lokal audit sebelumnya

Daftar berikut adalah snapshot audit sebelumnya dan tidak mewakili status worktree Tahap 1A saat ini. Detail perubahan login pada snapshot itu tidak dibuka karena batasan credential.

### 1. Multi cabang

- `src/client/App.tsx` — Memuat daftar cabang setelah autentikasi, menentukan cabang aktif, dan meneruskan konteks itu ke halaman serta pengaturan.
- `src/client/components/Layout.tsx` — Menampilkan pemilih cabang untuk owner dan nama cabang yang ditugaskan untuk kasir.
- `src/client/lib/api.ts` — Menyimpan pilihan cabang owner dan mengirim `X-Branch-Id` bersama request API.
- `src/client/pages/DashboardPage.tsx` — Menggunakan helper API bersama agar ekspor laporan membawa konteks cabang aktif.
- `src/client/pages/SettingsPage.tsx` — Menambahkan UI pembuatan cabang dan penugasan cabang tunggal kepada pengguna kasir.
- `src/client/types.ts` — Menambahkan tipe data cabang dan properti cabang pada pengguna.
- `src/worker/index.ts` — Memasang route API cabang pada Worker.
- `src/worker/middleware/auth.ts` — Membentuk konteks cabang kasir dari database dan memvalidasi cabang aktif yang diminta owner.
- `src/worker/routes/auth.ts` — Menyertakan serta mengelola penugasan `users.branch_id` melalui API admin pengguna.
- `src/worker/routes/branches.ts` — Menyediakan API daftar/tambah cabang dan membuat baris inventori awal bernilai nol untuk produk di cabang baru.
- `src/worker/routes/customers.ts` — Membatasi pelanggan, transaksi kasbon, pembayaran, dan perubahan utang ke cabang aktif.
- `src/worker/routes/products.ts` — Membaca dan mengubah stok cabang melalui `branch_inventory` serta mencatat pergerakan dengan `branch_id`.
- `src/worker/routes/reports.ts` — Membatasi laporan dan pengeluaran ke cabang aktif serta menyimpan alamat/telepon toko per cabang.
- `src/worker/routes/transactions.ts` — Membatasi transaksi, kasbon, void, dan perubahan stok ke cabang aktif.
- `migrations/0005_multi_branch.sql` — Menambahkan skema dan backfill cabang/inventori yang menurut pengguna sudah diterapkan online; jangan edit atau hapus.

### 2. Katalog PDF sementara

- `migrations/0004_temporary_pdf_catalog.sql` — Menyisipkan katalog sementara sebagai produk nonaktif dengan stok dan harga nol; menurut pengguna sudah diterapkan online dan tidak boleh diedit atau dihapus.
- `src/client/pages/ProductsPage.tsx` — Memungkinkan owner menampilkan/mengaktifkan draft produk nonaktif dan memperingatkan aktivasi produk dengan harga nol.

### 3. Dokumentasi

- `docs/FEATURE_SPEC.md` — Menyediakan target fitur dan urutan Tahap 1A sampai 8 sebagai sumber audit.
- `docs/AI_CONTEXT.md` — Merangkum struktur proyek serta merujuk spesifikasi dan audit tahapan yang berlaku.
- `docs/AUDIT_MULTI_CABANG.md` — Memuat perbandingan aktual terhadap spesifikasi, temuan migration/akses cabang, dan inventaris perubahan lokal.

### 4. Lainnya

- `src/client/pages/LoginPage.tsx` — Berubah pada area login; detail tujuan tidak diverifikasi karena bagian credential tidak dibaca.
- `src/client/vite-env.d.ts` — Menambahkan deklarasi tipe client Vite untuk TypeScript.
- `tsconfig.app.tsbuildinfo` — Berubah sebagai state incremental TypeScript saat perintah build dijalankan.
- `tsconfig.worker.tsbuildinfo` — Berubah sebagai state incremental TypeScript saat perintah build dijalankan.

## Rekomendasi pengelompokan commit dari audit sebelumnya

Rekomendasi berikut bersifat historis dan perlu disesuaikan dengan perubahan Tahap 1A di atas.
1. **Katalog sementara:** `migrations/0004_temporary_pdf_catalog.sql` dan `src/client/pages/ProductsPage.tsx`; pertahankan migration persis seperti yang sudah diterapkan online.
2. **Multi-cabang:** `migrations/0005_multi_branch.sql`, `src/client/App.tsx`, `src/client/components/Layout.tsx`, `src/client/lib/api.ts`, `src/client/pages/DashboardPage.tsx`, `src/client/pages/SettingsPage.tsx`, `src/client/types.ts`, `src/worker/index.ts`, `src/worker/middleware/auth.ts`, `src/worker/routes/auth.ts`, `src/worker/routes/branches.ts`, `src/worker/routes/customers.ts`, `src/worker/routes/products.ts`, `src/worker/routes/reports.ts`, dan `src/worker/routes/transactions.ts`; migration 0005 tetap persis dan setelah 0004 dalam riwayat.
3. **Dokumentasi:** `docs/FEATURE_SPEC.md`, `docs/AI_CONTEXT.md`, dan `docs/AUDIT_MULTI_CABANG.md`.
4. **Tipe/tooling:** `src/client/vite-env.d.ts` dapat menjadi commit kecil tersendiri jika build menunjukkan file ini memang diperlukan.

Sebaiknya **jangan commit dulu**:

- `src/client/pages/LoginPage.tsx` — perubahan login belum ditinjau karena dapat melibatkan credential; perlu review aman tanpa memasukkan nilai rahasia ke repository.
- `src/client/vite-env.d.ts` — tahan sampai hasil build memastikan apakah deklarasi ini diperlukan atau memang bagian dari perubahan yang ingin dipertahankan.
- `tsconfig.app.tsbuildinfo` dan `tsconfig.worker.tsbuildinfo` — state build yang berubah akibat verifikasi; jangan masukkan ke commit fitur.

Tidak ada commit atau deploy yang dilakukan dalam audit ini.
