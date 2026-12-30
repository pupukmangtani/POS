# Audit Multi-Cabang

## Basis audit

Audit ini membandingkan kondisi kode dan skema yang ditemukan dengan `docs/FEATURE_SPEC.md`. Status deployment di bawah berasal dari keterangan pengguna: migration 0004 dan 0005 sudah diterapkan ke database online dan POS live sudah multi-cabang. Audit awal tidak mengakses D1 online dan tidak melakukan deploy; validasi lanjutan Tahap 1A/1B dilakukan read-only pada D1 production dan melalui pengujian alur production.

Migration `0004_temporary_pdf_catalog.sql` dan `0005_multi_branch.sql` sudah diterapkan. Jangan mengubah, menghapus, atau membuat ulang kedua migration tersebut; perubahan skema berikutnya harus memakai migration baru berurutan.

Migration `0006_branch_sessions_and_audit.sql` menambah skema Tahap 1A dan telah diterapkan ke D1 lokal untuk validasi serta ke database online untuk pengujian production.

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
- HPP disimpan global di `products.cost_price_per_base`, bukan di `branch_inventory`. Harga satuan jual juga global di `product_units.sell_price`; `transaction_items.unit_cost` dan `unit_price` merupakan snapshot pada transaksi.

### Migration 0006 — sesi, izin, absensi, pengganti, audit

- `user_branch_permissions` menyimpan izin tetap per kasir dan memastikan maksimal satu cabang utama lewat unique partial index; backfill mengambil `users.branch_id` yang ada.
- `auth_sessions` menyimpan sesi owner normal, kasir, dan owner pengganti. Unique partial indexes menegakkan maksimal satu sesi aktif per akun dan satu per cabang; sesi owner normal memakai `branch_id = NULL`.
- `cashier_absences` menyimpan tanggal absen, dan `substitute_assignments` memberi akses kasir pengganti untuk cabang/tanggal tertentu. Tanggal akses memakai `Asia/Jakarta`.
- `audit_logs` menyimpan tindakan sesi, izin, absensi, dan pengganti. API hanya menyediakan GET; penulisan dilakukan oleh route backend, tanpa endpoint edit/hapus.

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
| **1C — notifikasi, approval, audit UI** | **Sudah ada di lokal (belum deploy/migrasi online).** Tabel `notifications` dan `approval_requests` (migrasi `0007`), endpoint notifikasi & approval dengan guard atomik anti double-approve, penyaringan HPP untuk kasir, lonceng notifikasi dengan badge & suara yang bisa dimatikan, kotak approval (`ApprovalsPage`), notifikasi force logout, serta filter pencarian & aksi pada Audit Log baca-saja. | `migrations/0007_notifications_and_approvals.sql`, `src/worker/routes/approvals.ts`, `src/worker/routes/auth.ts`, `src/worker/index.ts`, `src/client/lib/notifications.ts`, `src/client/components/NotificationBell.tsx`, `src/client/components/Layout.tsx`, `src/client/pages/ApprovalsPage.tsx`, `src/client/pages/SettingsPage.tsx`, `src/client/App.tsx`, `src/client/types.ts`. | Migrasi `0007` baru diterapkan di D1 lokal, belum di production. Uji end-to-end API login kasir/owner dan validasi visual HP/tablet/laptop masih perlu dilakukan bersama user sebelum commit/deploy. |
| **2 — absensi dan gaji** | **Sebagian.** Penandaan tidak hadir dan penugasan pengganti tersedia di backend dan UI Pengaturan; pencatatan kehadiran dari sesi, status kehadiran lainnya, laporan, aturan jam kerja, dan gaji belum ada. | `migrations/0006_branch_sessions_and_audit.sql`, `src/worker/routes/auth.ts`, `src/worker/lib/auth.ts`, `src/client/pages/SettingsPage.tsx`; migration/route/UI laporan dan gaji berikutnya. | Sesi server sudah menjadi sumber waktu login/logout dan UI sudah memanggil logout server, tetapi perhitungan kehadiran/gaji belum diimplementasikan. |
| **3 — pembelian stok, HPP rata-rata, harga, produk/kategori, pengeluaran** | **Sebagian.** Produk/kategori global, harga jual global, stok cabang, HPP global, input stok manual owner, dan pengeluaran owner sudah ada. Approval pembelian/penyesuaian, pengeluaran pembelian yang terhubung, HPP rata-rata tertimbang per cabang, pengajuan harga dari pusat, pengajuan produk/kategori, serta pengeluaran langsung oleh kasir tidak ditemukan. | `src/worker/routes/products.ts`, `src/worker/routes/reports.ts`, `src/client/pages/ProductsPage.tsx`, `src/client/pages/ExpensesPage.tsx`, `migrations` (migration baru). | HPP baru tidak boleh mengubah transaksi lama; `transaction_items.unit_cost` adalah snapshot. Pembelian stok harus dipisahkan dari beban operasional agar laba tidak dihitung ganda. |
| **4 — mutasi antar-cabang** | **Belum ada.** Alur barang dalam perjalanan, penerimaan/penolakan cabang tujuan, pengembalian stok, laporan, notifikasi, dan struk mutasi tidak ditemukan. | Route dan halaman mutasi baru, `src/worker/index.ts`, area `src/worker/routes/products.ts`, komponen struk, serta migration baru. | Stok bisa hilang atau dihitung ganda selama perjalanan; HPP yang berpindah harus mengikuti aturan rata-rata tujuan dan pengirim tidak boleh menerima mutasinya sendiri. |
| **5 — dashboard owner global** | **Sebagian.** Dashboard dan laporan owner ada, tetapi dibatasi ke cabang aktif; ringkasan semua cabang, perbandingan tren/cabang, dan pembelian stok terpisah dari pengeluaran operasional tidak ditemukan. | `src/worker/routes/reports.ts`, `src/client/pages/DashboardPage.tsx`, `src/client/components/Layout.tsx`, `src/client/lib/api.ts`. | Agregasi lintas cabang dapat menggandakan transaksi atau mencampur saldo pelanggan; batas cabang harus dihapus hanya untuk query global yang memang diotorisasi owner. |
| **6 — export laporan XLSX/PDF** | **Sebagian.** XLSX, CSV, dan TSV untuk ekspor laporan tersedia di UI dashboard; endpoint juga menyediakan CSV dan data JSON. Export PDF, filter cabang/semua cabang, dan cakupan lengkap absensi, gaji, stok, kasbon, serta mutasi tidak ditemukan. | `src/client/pages/DashboardPage.tsx`, `src/client/lib/spreadsheet.ts`, `src/worker/routes/reports.ts`, utilitas PDF baru bila dibutuhkan. | Format dan total harus konsisten; ekspor tidak boleh membocorkan HPP kepada kasir dan perlu membedakan semua cabang dari satu cabang. |
| **7 — pengguna, backup/reset, pengaturan tampilan** | **Sebagian.** Kolom `users.is_active`, pengelolaan pengguna owner, dan pemeriksaan akun aktif sudah ada. Backup/restore, reset dengan backup otomatis dan konfirmasi, arsip akun tanpa menggunakan ulang username, serta tema/ukuran font/pengaturan suara per akun tidak ditemukan. | `src/worker/routes/auth.ts`, `src/worker/middleware/auth.ts`, `src/client/pages/SettingsPage.tsx`, `src/client/lib/api.ts`, serta migration, route, dan UI baru untuk backup/reset dan preferensi pengguna bila diperlukan. | Riwayat terkait pengguna nonaktif harus tetap utuh dan username tidak boleh dipakai ulang; reset berisiko menghapus data penting sehingga backup, restore, otorisasi, dan konfirmasi harus diuji. |

### Aturan lintas tahap yang sudah/sebagian ada

- Produk dan kategori global serta harga jual bersama antarcabang sudah sesuai dengan model spesifikasi saat ini; stok sudah dipisah di `branch_inventory`. Harga belum mempunyai proses perubahan dari pusat dengan approval.
- Role backend owner/kasir dan perlindungan HPP pada endpoint POS sudah ada. Owner mode normal kini ditolak membuat transaksi operasional di backend dan tombol checkout dinonaktifkan di UI; owner Mode Pengganti dapat bertransaksi dengan cabang sesi terkunci.
- `transaction_items.unit_price` dan `unit_cost` menyimpan snapshot, tetapi perubahan HPP rata-rata per cabang belum ada.
- Sesi server sekarang menyimpan konteks cabang kasir/pengganti dan middleware menolak sesi berakhir, akun nonaktif, absen hari ini, atau izin tanggal yang sudah habis.
- Backup/restore, reset, dan pengaturan tampilan per akun belum ditemukan; target tersebut tercakup pada Tahap 7.
- Prinsip mobile-first perlu divalidasi per halaman pada kriteria selesai; keberadaan layout responsif saja tidak membuktikan seluruh layar bebas overflow.

## Implementasi Tahap 1A dan 1B saat ini

- Migration `migrations/0006_branch_sessions_and_audit.sql` menambah izin cabang kasir, sesi aktif, absensi, penugasan pengganti, dan audit log; sudah diterapkan ke D1 lokal dan database online.
- Backend: `src/worker/lib/auth.ts`, `src/worker/middleware/auth.ts`, `src/worker/routes/auth.ts`, `src/worker/routes/branches.ts`, dan `src/worker/routes/transactions.ts`; endpoint auth baru dipasang lewat `authRoutes` yang sudah dimount di `src/worker/index.ts`. `GET /api/auth/substitute-branches` publik ditambahkan untuk pilihan cabang Owner Mode Pengganti.
- Frontend Tahap 1B: `src/client/pages/LoginPage.tsx`, `src/client/App.tsx`, `src/client/components/Layout.tsx`, `src/client/lib/api.ts`, `src/client/pages/SettingsPage.tsx`, `src/client/pages/PosPage.tsx`, dan `src/client/types.ts`.
- `docs/AI_CONTEXT.md` dan dokumen ini diperbarui mengikuti implementasi Tahap 1B.
- Validasi lokal: `npm run build` berhasil; alur API login cabang, izin banyak cabang, absen, pengganti, Mode Pengganti, logout/force logout, larangan transaksi owner normal, dan audit log diuji pada D1 lokal lalu data uji dibersihkan.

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
