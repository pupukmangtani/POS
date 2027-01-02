# Mangtani POS - Spesifikasi Fitur

## Prinsip umum
- Produk dan kategori bersifat global, harga jual sama di semua cabang.
- Stok dipisah per cabang.
- Cabang pertama ditandai sebagai pusat dan menjadi patokan harga jual.
- Kasir diprioritaskan memakai HP.
- Owner diprioritaskan memakai tablet dan laptop, tetapi tetap bisa memakai HP.
- Semua halaman responsif tanpa overflow horizontal dan tanpa merusak layout.
- Izin akses wajib diperiksa di backend, bukan hanya disembunyikan di UI.
- Migration database harus baru dan bersifat menambah.
- Migration lama yang sudah dijalankan di production tidak boleh diubah.
- Transaksi lama tidak berubah karena perubahan harga atau HPP berikutnya.

## Role owner
- Owner hanya melihat POS kasir, pelanggan dan kasbon, produk dan stok,
  serta pengeluaran.
- Owner tidak bisa membuat transaksi operasional dalam mode normal.
- Owner bisa approve atau menolak pengajuan, mengatur pengguna dan izin cabang,
  mengatur absensi dan gaji, mengoreksi pengeluaran lama, memaksa logout,
  backup, dan reset.
- Endpoint owner-only hanya dapat dipakai owner normal.
- Owner normal dapat meninjau pembelian, mengisi harga pembelian pending,
  menyetujui/menolak pengajuan, serta mengelola supplier dan informasi utangnya.
  Owner Mode Pengganti tidak mendapat akses fungsi atau nilai moneter tersebut.
- Owner mempunyai Mode Pengganti untuk menggantikan kasir di satu cabang.
- Dalam Mode Pengganti owner bisa bertransaksi, sesi cabang terkunci untuk
  akun lain, transaksi tercatat atas nama owner pengganti, dan kehadiran owner
  tidak dihitung untuk gaji.
- Owner Mode Pengganti tidak boleh melewati endpoint owner-only;
  requireOwner berarti role owner dan mode normal.
- Owner Mode Pengganti diperlakukan seperti kasir untuk cakupan transaksi:
  daftar hanya hari ini WIB dan cabang sesi, detail kemarin ditolak,
  serta detail tidak menerima unit_cost/HPP/profit.
- Approval owner pengganti memakai cakupan miliknya seperti kasir dan payload
  tersanitasi; decide/approve/reject hanya owner normal.

## Role kasir
- Kasir bertransaksi hanya di cabang tempat sesinya aktif.
- Kasir bisa mengelola pelanggan dan kasbon sesuai fitur yang sudah ada.
- GET pelanggan tetap mengirim credit_limit dan total_debt untuk POS/kasbon.
  Kasir dan owner pengganti tidak boleh menetapkan atau mengubah
  credit_limit; hanya owner normal yang dapat melakukannya.
- Kasir bisa mengajukan pembelian terstruktur tanpa harga beli atau penyesuaian stok, perubahan harga
  dari pusat, produk baru, dan kategori baru.
- Kasir bisa mencatat pengeluaran operasional.
- Kasir bisa membuat dan menerima mutasi antar cabang.
- Kasir tidak boleh melihat HPP yang tersimpan.

## Login, sesi cabang, dan pengganti
- Setiap kasir mempunyai cabang utama dan daftar izin tetap cabang lain
  yang diatur owner.
- Kasir hanya bisa login ke cabang yang diizinkan.
- Satu akun hanya boleh mempunyai satu sesi aktif.
- Satu cabang hanya boleh mempunyai satu sesi aktif.
- Owner dalam mode normal tidak menempati sesi cabang.
- Owner Mode Pengganti menempati sesi cabang yang dipilih.
- Owner bisa menandai kasir tidak hadir dan menugaskan pengganti.
- Akun kasir yang ditandai tidak hadir terkunci pada tanggal tersebut.
- Pengganti mendapat izin sementara untuk cabang dan tanggal penugasan.
- Owner bisa memaksa logout sesi yang bermasalah atau lupa logout.
- Login, logout, force logout, penandaan absen, dan penugasan pengganti
  wajib masuk audit log.

## Notifikasi, approval, dan audit
- Owner mempunyai ikon notifikasi, badge belum dibaca, daftar notifikasi,
  dan suara yang bisa dimatikan.
- Tahap awal notifikasi bekerja saat aplikasi terbuka.
- Push notification saat aplikasi tertutup dibuat pada tahap lanjutan.
- Notifikasi dibuat untuk pengajuan baru, keputusan approval, mutasi,
  stok menipis, kasbon jatuh tempo, dan force logout.
- Pengajuan yang perlu approval owner: pembelian stok, penyesuaian stok,
  perubahan harga, produk baru, dan kategori baru.
- Pengaju bisa membatalkan pengajuan yang masih menunggu.
- Penolakan wajib memakai alasan.
- Semua approval, penolakan, koreksi, dan perubahan penting masuk audit log.
- Audit log tidak bisa diedit atau dihapus dari UI.

## Stok, HPP, harga, produk, dan kategori
- Semua cabang boleh membeli dan menambah stok sendiri setelah approval owner.
- Pembelian stok dan pengeluaran pembelian dibuat dalam satu pengajuan.
- Setelah approval, stok cabang pembeli bertambah dan pengeluaran tercatat.
- Penyesuaian stok nonpembelian wajib memakai alasan dan approval owner.
- HPP memakai rata-rata tertimbang per produk per cabang.
- Rumus HPP baru:
  (stok lama x HPP lama + stok masuk x harga beli) / total stok baru.
- Perhitungan stok memakai satuan dasar yang sudah ada.
- Penyesuaian stok tanpa harga beli memakai HPP rata-rata berjalan.
- Perubahan harga jual hanya diajukan dari pusat.
- Harga baru berlaku di semua cabang setelah approval owner.
- Produk baru dan kategori baru perlu approval owner.
- Nama kategori tidak boleh dobel.
- Kategori produk bersifat global.
- HPP hanya boleh dikirim ke akun owner dan tidak boleh dikirim ke kasir.
- HPP hanya boleh dikirim kepada owner normal. Owner Mode Pengganti
  diperlakukan seperti kasir untuk produk, transaksi, dan approval.
- HPP produk, detail transaksi, dan payload approval hanya boleh dikirim
  kepada owner normal. Kasir dan owner Mode Pengganti tidak menerima
  cost_price_per_base, unit_cost, avg_cost, purchase_price, profit,
  margin, atau field HPP/profit sensitif lainnya.
- UI pembelian kasir dan owner Mode Pengganti hanya memakai item, satuan,
  kuantitas, status, dan catatan; UI/API tidak boleh menampilkan nilai moneter,
  harga beli, HPP, atau saldo utang pada mode tersebut.

### Keputusan implementasi Tahap 3
- Baseline awal HPP per cabang disalin dari `products.cost_price_per_base`
  lama dan ditandai sebagai nilai pembukaan perkiraan; nilai NULL atau negatif
  diperlakukan sebagai 0. Stok lama tidak berubah dan stok global tidak disalin
  ke cabang lain.
- Stok negatif diblokir pada substage transaksi atomik 3B.
- HPP pembelian memakai harga beli bersih per barang setelah diskon.
  Ongkir tidak dialokasikan ke HPP dan dicatat terpisah sebagai pengeluaran
  operasional.
- Pembelian yang sudah disetujui tidak diedit atau dihapus; koreksi memakai
  transaksi pembalik. Retur pemasok/pelanggan berada di luar scope Tahap 3.
- Tahap 3A production menambahkan migration `0010_branch_inventory_cost.sql` dan
  helper murni `src/worker/lib/inventory.ts`; baseline HPP adalah perkiraan dari
  HPP global lama dan pasangan inventori yang hilang dibuat dengan stok 0.
- Tahap 3B backend sudah production: commit `987874e`, migration
  `0011_inventory_atomic_guards.sql` applied online, Version ID
  `afe5a416-0411-43b1-9396-245adb4054ca`. Checkout memakai HPP per cabang dan
  menyimpan snapshot per satuan jual; pengurangan stok/void memakai batch
  atomik, stok negatif diblokir, void idempoten, serta detail transaksi kasir
  dibatasi ke hari dan cabang sesi. `products.cost_price_per_base` dipertahankan
  untuk kompatibilitas, tetapi tidak lagi menjadi sumber HPP checkout.
- Backend pembelian terstruktur Tahap 3C1 sudah production: commit kode
  `f8a1214`, migration `0012_structured_purchases.sql` applied online, Version
  ID `c3c1bf52-8e13-492c-b0d7-85161b8ccd98`. Supplier, pembelian, dan item
  pembelian masih kosong pada verifikasi rilis.
  Pengajuan kasir/pengganti tidak
  menerima harga beli, dan hanya owner normal yang dapat mengisi harga,
  menyetujui, atau menolak. Approval memperbarui stok dan HPP weighted-average
  cabang secara atomik; ongkir menjadi pengeluaran terpisah dan saldo utang
  supplier ikut diperbarui dalam batch yang sama. Movement pembelian memakai
  tipe stok masuk `in` dan ditautkan melalui `purchase_id`; stok masuk manual
  tetap tidak memiliki `purchase_id`. UI Tahap 3C2 dirilis pada commit rilis
  Tahap 3C2 tanpa backend/migration baru: pengajuan, review harga,
  approval/reject/cancel, daftar/detail pembelian, supplier owner, serta
  tautan notifikasi. Verifikasi lokal dengan fixture telah dilakukan. PUT pending hanya
  owner normal; kasir/pengganti mengoreksi dengan membatalkan lalu membuat
  pengajuan baru. API produk hanya mengirim HPP kepada owner normal; kasir
  dan owner Mode Pengganti tidak menerima key HPP.
  Produk mengarahkan stok masuk ke pembelian terstruktur; penyesuaian/opname
  owner tetap terpisah, beralasan, dan tidak mengubah HPP. Endpoint stok langsung
  backend masih ada dan tidak boleh dianggap sudah dihapus. Pengeluaran kasir/koreksi
  sudah dirilis pada Tahap 3E; approval harga/katalog sedang diimplementasikan
  pada Tahap 3F dan seluruhnya dirilis ke production (backend 3F1 + UI 3F2).
- Tahap 3F2 UI approval harga/katalog dirilis ke production bersama Tahap 3F: empat tab pengajuan (Ubah Harga/Produk Baru/Kategori Baru/Umum) untuk kasir dan owner pengganti, tanpa opsi stok; form harga 1-produk-banyak-unit dengan format ribuan dan ringkasan diff, form produk unit dinamis, form kategori; form harga terkunci dengan penjelasan untuk cabang non-pusat (atau error `PRICE_CENTRAL_ONLY` bila `is_primary` tak tersedia); owner normal hanya review dengan detail diff, modal konfirmasi efek, penolakan beralasan, dan penanganan konflik 409 (tetap pending, bisa ditolak); owner pengganti setara kasir tanpa kontrol keputusan.
- Tahap 3F1 backend approval harga/katalog dirilis ke production pada Tahap 3F (tanpa migration baru): cakupan hanya `price_change`, `new_product`, dan `new_category`; edit produk existing dan barcode terpisah ditunda (pakai SKU). Kasir/owner Mode Pengganti dapat mengajukan; owner normal tidak mengajukan approval katalog (mengelola langsung). `price_change` hanya dari cabang pusat `is_primary=1` dan harga berlaku global; `new_product`/`new_category` dari cabang mana pun. Payload tervalidasi + snapshot harga lama; field HPP/harga beli/pembayaran/stok awal ditolak keras (`SENSITIVE_FIELD_FORBIDDEN`). Approval ganda pending untuk unit/SKU/nama yang sama ditolak. Saat approve, konflik harga/nama/SKU membuat decide **409**, approval tetap pending, tanpa perubahan domain; applier atomik bersyarat pada approval yang dimenangkan (mencegah decide konkurren ganda). Produk baru dibuat tanpa stok/HPP/stock_movements, dengan `branch_inventory` semua cabang bernilai 0. `stock_purchase`/`stock_adjustment` lewat `/api/approvals` ditolak (`UNSUPPORTED_APPROVAL_TYPE`); approval `general` tetap bekerja. `price_change` hanya dari cabang pusat dan harga berlaku global; produk/kategori hasil approval aktif dengan stok/HPP 0 di semua cabang; konflik approval menghasilkan 409 dan approval tetap pending. Dengan rilis ini, seluruh approval harga/katalog Tahap 3 selesai; edit produk existing dan barcode terpisah tetap ditunda.
- Tahap 3E pengeluaran kasir dan koreksi berjejak dirilis ke production (backend 3E1 + UI 3E2) dengan migration `0013_expense_governance.sql` applied online; migration menambah `expense_date`, `receipt_url`, `status` active/corrected/deleted, `created_by`/`edited_by`, `replaces_id`, jejak koreksi/hapus, dan tabel `expense_revisions`. Kasir dan owner Mode Pengganti dapat mencatat pengeluaran manual (hanya kategori Operasional/Transport/Lain-lain; pembelian stok dan gaji/upah ditolak; nominal bilangan bulat positif; tanggal dipaksa hari WIB ini), hanya melihat/mengubah/menghapus catatan manual miliknya di cabang sesi pada hari yang sama; expense sistem bertaut `purchase_id`/`payroll_id` tersembunyi dan terkunci dari jalur manual. Lewat tengah malam WIB catatan terkunci untuk kasir; owner normal mengoreksi dengan alasan melalui baris pengganti (`replaces_id`) tanpa menghapus riwayat. Semua aksi menulis revisi dan audit. Dashboard/export hanya menghitung expense active berdasarkan `expense_date`. UI Tahap 3E2 dirilis bersama Tahap 3E: menu Pengeluaran tersedia untuk owner normal, kasir, dan owner Mode Pengganti; halaman kasir/pengganti hanya menampilkan dan mengelola catatan manual miliknya (form, edit/hapus same-day, badge Terkunci/Hasil koreksi, tautan bukti), sedangkan owner normal mendapat filter tanggal, toggle riwayat, badge sumber Manual/Ongkir/Gaji, serta modal koreksi beralasan. Upload foto nota tetap ditunda; `receipt_url` opsional berupa tautan http/https. Seluruh Tahap 3E (3E1 backend + 3E2 UI) dan migration 0013 dirilis bersama ke production.
- Tahap 2C2 UI gaji sudah production dan smoke test manual dinyatakan aman.
  Tahap 3A sudah production: commit `f7ea935`, migration `0010` applied online,
  Version ID `18ead71d-1de0-4f7e-bdae-e02b1326da7a`. Baseline HPP merupakan
  perkiraan dari HPP global lama; pasangan inventori yang hilang dilengkapi
  dengan stok 0 tanpa mengubah total stok. Pada rilis Tahap 3B, total stok
  production terverifikasi tetap 1 dan tabel guard kosong.

## Pengeluaran
- Kategori pengeluaran minimal: pembelian stok, operasional, transport,
  gaji, dan lain-lain.
- Pengeluaran operasional bisa langsung dicatat kasir.
- Pembelian stok hanya tercatat melalui pengajuan yang disetujui owner.
- Bukti foto nota bersifat opsional.
- Kasir hanya bisa mengedit atau menghapus pengeluaran pada hari yang sama.
- Setelah lewat tengah malam WIB, pengeluaran terkunci untuk kasir.
- Koreksi setelah hari berganti dilakukan owner dengan alasan.
- Koreksi tidak menghapus riwayat asli dan wajib masuk audit log.
- Pembelian stok ditampilkan sebagai arus kas keluar dan tidak dihitung
  sebagai beban operasional, karena biayanya masuk laba melalui HPP penjualan.

## Mutasi antar cabang
- Mutasi tidak memerlukan approval owner.
- Kasir asal membuat mutasi dan stok asal langsung berkurang.
- Status barang selama pengiriman adalah dalam perjalanan.
- Kasir tujuan memeriksa barang lalu approve atau menolak.
- Setelah approve, stok tujuan bertambah.
- Jika ditolak, stok kembali ke cabang asal.
- Pengirim tidak boleh approve mutasinya sendiri.
- HPP rata-rata cabang asal ikut terbawa dan bercampur dengan
  HPP rata-rata cabang tujuan.
- Owner menerima notifikasi dan bisa melihat laporan mutasi.
- Setelah approve, tersedia struk mutasi yang bisa dibagikan manual ke WA.
- Struk berisi nomor mutasi, tanggal, cabang asal, cabang tujuan, produk,
  jumlah, satuan, pengirim, dan penerima, tanpa HPP.

## Absensi dan gaji
- Login pertama pada satu tanggal menjadi jam masuk.
- Logout terakhir menjadi jam pulang.
- Pindah cabang pada hari yang sama tetap dihitung satu hari hadir.
- Detail laporan tetap memperlihatkan semua sesi dan cabang.
- Status kehadiran: hadir, terlambat, izin, sakit, libur,
  setengah hari, dan tidak hadir.
- Owner bisa menandai dan mengoreksi status dengan alasan.
- Owner mengatur jam mulai dan toleransi keterlambatan per cabang.
- Laporan absensi memperlihatkan tanggal, karyawan, cabang, jam masuk,
  jam pulang, durasi, status, keterangan, dan total kehadiran.
- Periode payroll bawaan adalah satu bulan kalender WIB (`YYYY-MM`).
- Profil gaji per kasir menyimpan `salary_type` (`monthly`, `daily`,
  atau `per_shift`), tarif yang sesuai dengan jenisnya, tunjangan makan
  dan transport per hari (default Rp0), `effective_from`, dan `is_active`.
  Tarif jenis gaji lain boleh kosong. Tidak ada tunjangan tetap bulanan;
  bonus khusus dicatat sebagai penyesuaian manual payroll.
- Profil bulanan wajib menyimpan `denominator_branch_id` yang aktif.
  Nilai awal mengikuti `users.branch_id`, tetapi owner boleh memilih cabang
  denominator lain sesuai kontrak/jadwal utama kasir. Profil harian dan
  per shift boleh tidak memiliki cabang denominator.
- Untuk profil harian/per shift tanpa `denominator_branch_id`, penentuan
  hari kerja/libur memakai jadwal `users.branch_id`; jadwal ini tidak menjadi
  denominator perhitungan.
- Denominator bulanan adalah jumlah tanggal sejak `effective_from` sampai
  akhir periode yang termasuk `work_days_mask` cabang denominator.
  Izin cabang kasir dan cabang aktual kehadiran tidak mengubah denominator.
  Kehadiran di cabang mana pun dihitung maksimal satu kali per tanggal.
  Jika `effective_from` berada di tengah periode, tanggal sebelum itu tidak
  dihitung untuk profil tersebut.
- Gaji bulanan proporsional = `monthly_salary * total_bobot_dasar /
  denominator_hari_kerja`. Gaji harian = `daily_rate * total_bobot_dasar`.
  Gaji per shift = `shift_rate * total_shift_diakui`; satu hari hadir penuh
  adalah satu shift, dan bobot setengah hari adalah setengah shift.
- Bobot dasar: `hadir` dan `terlambat` = 1; `setengah_hari` = 0,5;
  `izin`, `sakit`, dan `tidak_hadir` = 0. Sesi Owner Pengganti tidak
  menambah bobot atau tunjangan kasir.
- Jadwal dan status libur dibedakan memakai `work_days_mask` cabang
  denominator:
  - Libur mingguan terjadwal berada di luar mask, tidak masuk denominator,
    berbobot 0, dan tidak mendapat tunjangan.
  - Jika kasir bekerja pada hari nonkerja, itu adalah hari kerja tambahan:
    `hadir`/`terlambat` berbobot 1 dan `setengah_hari` berbobot 0,5;
    tunjangan harian berhak satu kali.
  - Status `libur` pada tanggal wajib kerja tetap masuk denominator.
    Bobotnya 1 untuk bulanan, 0 untuk harian/per shift, dan tidak mendapat
    tunjangan.
  - Status `libur` pada tanggal nonkerja berbobot 0 untuk semua jenis,
    tidak mengubah denominator, dan tidak mendapat tunjangan. Jika kasir
    kemudian bekerja, gunakan status akhir `hadir`, `terlambat`, atau
    `setengah_hari`, bukan menjumlahkan status `libur`.
  - Permintaan libur pribadi memakai status `izin`; sakit dan tidak hadir
    tetap memakai status masing-masing, semuanya berbobot 0.
- Uang makan dan transport masing-masing dihitung dari tarif per hari
  dikali jumlah tanggal berstatus `hadir`, `terlambat`, atau
  `setengah_hari`. Maksimal satu tunjangan per tanggal lintas cabang.
  `izin`, `sakit`, `tidak_hadir`, `libur`, dan Owner Pengganti tidak
  mendapat tunjangan.
- Hari wajib kerja yang sudah lewat tanpa `attendance_day` berbobot 0 dan
  ditampilkan sebagai belum tercatat/tidak hadir. Hari wajib kerja yang
  belum tiba tidak dianggap tidak hadir; preview periode berjalan ditandai
  sementara/provisional.
- Hari wajib menurut cabang denominator yang diliburkan owner/toko dicatat
  sebagai status `libur`: tetap masuk denominator dan berbobot 1 untuk
  bulanan. Pembayaran hari tersebut untuk gaji harian/per shift dilakukan
  sebagai penyesuaian bonus manual beralasan bila diperlukan.
- Lembur, bonus khusus, dan potongan dimasukkan owner sebagai penyesuaian
  payroll manual dengan nominal rupiah integer dan alasan wajib. Tidak ada
  tarif lembur otomatis; lembur dan bonus menambah total, potongan mengurangi.
- Komponen dihitung tanpa floating point untuk total uang. Snapshot
  pembayaran menyimpan komponen rupiah integer dan selisih pembulatan.
  Total akhir dibulatkan ke Rp100 terdekat.
- Saat dibayar, payroll menyimpan snapshot beku berisi profil/tarif,
  tunjangan, cabang denominator dan namanya, work-days mask, denominator,
  `effective_from`, ringkasan status/bobot, hari tunjangan, komponen,
  penyesuaian, pembulatan, dan total. Payroll dibayar tidak dapat diubah,
  dihitung ulang, atau dihapus; koreksi absensi, profil, atau jadwal sesudah
  pembayaran tidak mengubah snapshot.
- Pembayaran payroll dicatat sebagai pengeluaran kategori `gaji`; owner
  memilih cabang pencatatan saat membayar. Kasir hanya dapat melihat slip
  payroll miliknya yang sudah dibayar; seluruh akses payroll lain khusus owner.
- Klik nama karyawan membuka pengaturan gaji dan riwayat kehadiran.

## Dashboard owner
- Halaman depan owner menampilkan laporan global semua cabang.
- Prioritas kartu: omzet, laba kotor, jumlah transaksi, grafik,
  dan pengeluaran operasional.
- Periode bawaan kartu adalah hari ini.
- Grafik bisa melihat tren harian dan perbandingan cabang.
- Pembelian stok ditampilkan terpisah dari pengeluaran operasional.
- Laba kotor adalah penjualan dikurangi HPP barang yang terjual.
- Kartu cabang bisa diklik untuk melihat detail laporan cabang tersebut.
- Laporan stok, kasbon, absensi, gaji, mutasi, dan pengeluaran
  dibuka dari menu atau kartu detail.

## Export laporan
- Export tersedia dalam XLSX untuk detail dan PDF untuk ringkasan.
- Filter export meliputi periode dan cabang atau semua cabang.
- Laporan prioritas: penjualan, laba kotor, pengeluaran, stok,
  kasbon, absensi, gaji, dan mutasi.
- XLSX memakai judul, periode, nama cabang, header tabel yang jelas,
  format rupiah, format tanggal Indonesia, total, dan freeze header.
- PDF memakai kop Mangtani, ringkasan, tabel rapi, total,
  dan nomor halaman.
- Export tidak boleh memuat HPP pada laporan untuk kasir.

## Pengguna, backup, reset, dan pengaturan
- Ikon sampah pada pengguna berfungsi menonaktifkan dan mengarsipkan akun.
- Pengguna nonaktif tidak bisa login.
- Riwayat transaksi, absensi, gaji, mutasi, dan approval tetap tersimpan.
- Username pengguna nonaktif tidak dipakai ulang.
- Backup data lengkap terpisah dari export laporan.
- Backup harus bisa dipakai untuk restore.
- Sebelum reset, sistem wajib membuat backup otomatis.
- Reset memerlukan password owner dan pengetikan kata konfirmasi.
- Reset bawaan mempertahankan cabang, pengguna, produk, dan kategori.
- Pengaturan tampilan disimpan per akun.
- Pilihan tema adalah preset terang, gelap, dan hijau lembut.
- Pilihan ukuran font adalah kecil, normal, dan besar.
- Pengaturan juga mencakup suara notifikasi aktif atau mati.

## Urutan tahap
0. Audit proyek dan AI_CONTEXT.
1A. Backend sesi cabang, izin tetap, akun absen terkunci,
    Mode Pengganti, dan audit log.
1B. UI login cabang, pengelolaan sesi, izin pengguna, dan penugasan pengganti.
1C. Notifikasi, kotak approval, dan tampilan audit log.
2. Absensi, laporan kehadiran, dan gaji.
3. Pembelian stok, HPP rata-rata, harga, produk, kategori, dan pengeluaran.
4. Mutasi antar kasir dan struk WA.
5. Dashboard global owner dan detail cabang.
6. Export XLSX dan PDF.
7. Nonaktifkan pengguna, backup dan reset, serta pengaturan tampilan.

## Kriteria selesai setiap tahap
- Build berhasil.
- Role owner dan kasir diuji terpisah.
- Data cabang lain tidak ikut berubah.
- Tampilan kasir diuji pada ukuran HP.
- Tampilan owner diuji pada ukuran tablet dan laptop.
- Tidak ada HPP yang bocor ke kasir.
- Perubahan penting tercatat di audit log.
