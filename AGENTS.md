# AGENTS.md - Mangtani POS & Back Office

Panduan konteks proyek untuk AI coding agent yang melanjutkan pengembangan repository ini.

## Dokumen wajib dibaca
- docs/FEATURE_SPEC.md sebagai sumber kebenaran fitur.
- docs/AI_CONTEXT.md untuk konteks teknis dan status implementasi.
- docs/AUDIT_MULTI_CABANG.md untuk risiko, keputusan, dan status tahap.
- Jika dokumen bertentangan, ikuti FEATURE_SPEC.md dan tanyakan ke user.
- Sinkronisasi stok ke website ditunda dan tidak boleh dikerjakan dulu.

## Arsitektur dan stack
- Fullstack single-worker: Vite + React 19 + Tailwind CSS v4 di src/client/, diserve melalui Cloudflare Workers Static Assets.
- API backend memakai Hono di src/worker/ dalam satu deployment dengan 【entity-wrangler¦canonical_name=Wrangler】.jsonc dan @cloudflare/vite-plugin.
- Database memakai Cloudflare D1 dengan binding DB dan nama mangtani-db.
- Semua perubahan skema wajib memakai migration baru berurutan di migrations/.
- Migration lama yang sudah diterapkan tidak boleh diubah.
- Autentikasi memakai JWT HMAC-SHA256, password hashing PBKDF2 dengan Web Crypto API, dan sesi server di auth_sessions.
- Secret produksi disimpan melalui 【entity-Wrangler¦canonical_name=Wrangler】 secret. Jangan menampilkan nilai secret.

## Cara kerja dan batas izin
- Kerjakan satu tahap kecil per sesi sesuai permintaan user.
- Jangan memindai seluruh repo bila tidak perlu.
- Mulai dari dokumen dan file yang terkait langsung dengan tahap aktif.
- Jangan refactor besar tanpa alasan kuat dan izin user.
- Jangan menambah fitur di luar spesifikasi.
- Tanpa izin eksplisit user, jangan commit, push, deploy, menjalankan migration online, menghapus data, atau mereset data.
- Jangan menampilkan secret, token, password, hash, atau link download bertanda tangan.
- Laporkan hasil secara ringkas: file diubah, test dijalankan, risiko tersisa, dan git status.

## Multi-cabang dan sesi
- Produk dan harga sama di semua cabang.
- Stok dipisah per cabang.
- Cabang pusat adalah Palasari Cibiru dan menjadi patokan harga.
- Izin cabang kasir diatur owner.
- Satu sesi aktif per akun dan satu sesi aktif per cabang.
- Kasir yang absen terkunci pada hari itu.
- Pengganti mendapat izin sementara hanya untuk cabang dan tanggal terkait.
- Owner punya Mode Pengganti untuk bertransaksi di cabang sesi.
- Konteks cabang kasir dan owner Mode Pengganti harus diambil dari sesi server, bukan dari input client.

## RBAC dan aturan bisnis
- Hanya ada dua role: owner dan kasir.
- HPP hanya untuk owner dan tidak boleh bocor ke kasir lewat UI, API, export, atau log.
- Field HPP seperti cost_price_per_base dan unit_cost tidak boleh dikirim ke kasir.
- GET /api/transactions untuk kasir hanya mengembalikan transaksi hari ini WIB, kecuali FEATURE_SPEC.md berubah.
- Kasir tidak boleh mengakses dashboard laba rugi, void transaksi, pengaturan toko, pengaturan akun, gaji, backup, atau reset.
- Kasir boleh menjalankan operasional sesuai izin cabangnya: POS, pelanggan dan kasbon, tambah stok, mutasi, usulan ubah harga, tambah kategori, pengeluaran harian, dan pengaturan tampilan pribadi seperti warna latar dan ukuran font.
- Ubah harga oleh kasir membutuhkan approval owner.
- Cabang lain boleh membeli stok dengan approval owner.
- Approval mutasi hanya antar-kasir cabang terkait.
- Setelah mutasi disetujui, muncul laporan berbentuk struk yang bisa dibagikan ke 【entity-WhatsApp¦canonical_name=WhatsApp】.
- Owner normal hanya melihat POS, pelanggan dan kasbon, produk dan stok, serta pengeluaran.
- Owner tetap boleh approve, mengatur pengguna, menghapus atau menonaktifkan pengguna, mengatur gaji, backup, dan reset.
- Backup dan reset harus memakai verifikasi ketat.

## Stok, HPP, dan transaksi
- Stok disimpan dalam satuan terkecil dan dipisah per cabang.
- Ikuti skema migration terbaru dan AI_CONTEXT.md. Jangan kembali memakai stok global.
- Konversi multi-satuan memakai qty * conversion_qty untuk memotong stok satuan terkecil.
- Setiap perubahan stok harus mencatat riwayat stok sesuai skema aktif.
- HPP memakai rata-rata per produk per cabang.
- Mutasi membawa HPP asal lalu bercampur dengan HPP tujuan.
- Void transaksi adalah kewenangan owner dan harus mengembalikan stok ke cabang asal.
- Jika transaksi void berstatus kasbon, kurangi customers.total_debt sesuai aturan FEATURE_SPEC.md.
- Selalu gunakan timezone Asia/Jakarta untuk tanggal transaksi, nomor invoice MT-YYYYMMDD-XXXX, jatuh tempo, absensi, dan filter laporan harian.
- Gunakan helper waktu yang sudah ada di src/worker/lib/time.ts bila relevan.

## Pengeluaran, absensi, dan gaji
- Pengeluaran harian mencakup stok, operasional, dan lain-lain.
- Bukti foto pengeluaran bersifat opsional bila ada nota.
- Kasir hanya boleh mengubah pengeluaran pada hari yang sama.
- Setelah tengah malam WIB, koreksi pengeluaran dilakukan owner dengan alasan dan riwayat, bukan hapus permanen.
- Absensi dihitung per akun kasir walau berpindah cabang.
- Laporan absensi harus punya keterangan dan detail.
- Gaji dapat dihitung proporsional, harian, atau per shift.
- Owner dapat melihat absensi dan mengedit gaji saat nama pengguna diklik bila tahapnya dikerjakan.

## Identitas visual dan UX
- Tema Modern Agrotech: #14532D Forest Green, #0D3B1E Deep Forest, #F4C414 Harvest Gold, #E65C1C Terracotta Earth, #FFFFFF dan #F8FAFC background.
- Tipografi UI memakai Plus Jakarta Sans.
- Angka harga, stok, dan laporan memakai class .font-mono-num dengan JetBrains Mono dan tabular-nums.
- Kasir utama memakai HP. Owner memakai tablet dan laptop.
- Semua halaman harus responsif tanpa merusak UI yang sudah ada.
- Jangan merusak public/manifest.webmanifest dan public/sw.js.
- API /api/* tidak boleh di-cache oleh Service Worker.
- Dashboard owner memprioritaskan omzet, laba kotor, transaksi, grafik, pengeluaran, dan detail per cabang yang bisa diklik.
- Notifikasi owner memakai ikon dan suara bila tahapnya dikerjakan.
- Export harus bersih, rapi, user-friendly, detail, dan profesional bila tahapnya dikerjakan.

## Verifikasi sebelum selesai
- Typecheck dan build produksi: npm run build
- Migration D1 lokal bila ada perubahan migrations/: npm run db:migrate:local
- Regenerasi tipe Wrangler bila wrangler.jsonc berubah: npm run cf-typegen
- Untuk sesi, izin, stok, HPP, approval, dan pengeluaran, uji skenario API lokal.
- Jalankan git diff --check.
- Jangan menyatakan selesai bila build atau test gagal.
- Laporkan error secara persis dan file penyebabnya.

## Git
- Periksa git status sebelum dan sesudah bekerja.
- Jangan masukkan file lokal seperti .continue/, backup SQL, reset SQL, secret, atau artefak build yang tidak terkait.
- Pisahkan perubahan yang tidak terkait dengan tahap aktif.
- Commit hanya setelah user memberi izin eksplisit.
