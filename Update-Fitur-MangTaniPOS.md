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
  mengatur produk yang tampil di website, backup, dan reset.
- Owner mempunyai Mode Pengganti untuk menggantikan kasir di satu cabang.
- Dalam Mode Pengganti owner bisa bertransaksi, sesi cabang terkunci untuk
  akun lain, transaksi tercatat atas nama owner pengganti, dan kehadiran owner
  tidak dihitung untuk gaji.

## Role kasir
- Kasir bertransaksi hanya di cabang tempat sesinya aktif.
- Kasir bisa mengelola pelanggan dan kasbon sesuai fitur yang sudah ada.
- Kasir bisa mengajukan pembelian atau penyesuaian stok, perubahan harga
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
- HPP hanya boleh dikirim ke akun owner, tidak ke kasir dan tidak ke website.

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
- Jenis gaji: bulanan proporsional, harian, dan per shift.
- Gaji proporsional dihitung dari gaji bulanan dibagi hari kerja wajib
  pada bulan tersebut, lalu dikali hari hadir yang diakui.
- Periode gaji bawaan adalah satu bulan kalender.
- Klik nama karyawan membuka pengaturan gaji dan riwayat kehadiran.
- Pembayaran gaji dicatat sebagai pengeluaran kategori gaji.
- Owner memilih cabang pencatatan saat membayar gaji.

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

## API website katalog
- Website mengambil data melalui API khusus yang hanya bisa membaca.
- API mengirim nama produk, kategori, harga jual, dan status stok per cabang.
- Status stok adalah Tersedia, Menipis, atau Habis.
- API tidak mengirim angka stok persis, HPP, supplier, pelanggan, atau kasbon.
- Produk mempunyai tanda tampil di website yang diatur owner.
- Produk baru secara bawaan tidak tampil di website.
- Produk POS dan website disamakan memakai SKU atau kode produk.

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
7. API katalog dan status stok website.
8. Nonaktifkan pengguna, backup dan reset, serta pengaturan tampilan.

## Kriteria selesai setiap tahap
- Build berhasil.
- Role owner dan kasir diuji terpisah.
- Data cabang lain tidak ikut berubah.
- Tampilan kasir diuji pada ukuran HP.
- Tampilan owner diuji pada ukuran tablet dan laptop.
- Tidak ada HPP yang bocor ke kasir atau API website.
- Perubahan penting tercatat di audit log.