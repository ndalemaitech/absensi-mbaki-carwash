# Absensi Mbaki Carwash

Aplikasi absensi karyawan: PWA untuk HP karyawan, dashboard admin (`/admin/`), Google Apps Script sebagai backend, dan Google Sheet sebagai database. Tanpa biaya operasional.

- Absen Masuk/Pulang mencatat lokasi. Di luar radius 150 m absen tetap diterima, hanya ditandai.
- Cuti/Sakit/Izin lewat form "Ajukan Izin" dan butuh persetujuan Owner.
- Terlambat = Masuk lebih dari 15 menit setelah jam kerja. Hanya terlihat di rekap admin.
- Kuota cuti 12 hari/tahun setelah 1 tahun kerja, bisa diubah Owner.

## Tampilan
- `css/dasar.css` = warna, huruf, dan aturan bersama (karyawan + admin). `css/style.css` = karyawan, `admin/css/admin.css` = admin.
- Latar semua halaman = dinding logo (biru gelap | merah bata). Warna status hanya dari logo: biru = lengkap, merah bata = sakit, emas = izin, biru gelap = cuti.
- Layar Absen hanya menampilkan tombol yang bisa dipakai saat itu. Tombol yang `disabled` disembunyikan.
- Judul memakai Newsreader bold tegak (jangan italic), selain itu Montserrat. Keduanya dimuat dari Google Fonts; tanpa internet memakai huruf bawaan HP.
- Tab "Hari ini" di dashboard dirangkai dari endpoint `riwayat` tiap karyawan.
- Kolom dan filter divisi hanya muncul kalau ada karyawan yang divisinya diisi di Sheet.

## Go-live
1. Titik lokasi sudah terisi di `DEFAULT_CONFIG` pada [`apps-script/Code.gs`](apps-script/Code.gs). Kalau berubah setelah live, ganti di tab `Config`.
2. Buat Google Sheet baru (File → Settings → Time zone: Jakarta). Jangan dibagikan.
3. Extensions → Apps Script → ganti isi `Code.gs` dengan file di repo ini → Simpan. Di Project Settings, pastikan time zone Jakarta.
4. Pilih fungsi `setupSheet` → Run → izinkan akses. Lima tab dibuat otomatis.
5. Deploy → New deployment → Web app → Execute as **Me**, Who has access **Anyone** → salin URL.
6. Isi URL itu di [`js/config.js`](js/config.js), commit, push. Di repo GitHub: Settings → Pages → Source: **GitHub Actions**.
7. **Segera** buka `/admin/` dan buat PIN Owner. Selama PIN kosong, siapa pun yang membuka dashboard bisa membuatnya.
8. Uji dengan `MBK999` (Masuk, Pulang, Ajukan Izin untuk tanggal besok, setujui, cek rekap), lalu hapus karyawan uji beserta barisnya di tab Absensi dan Pengajuan.
9. Isi karyawan di tab `Karyawan`, lalu minta masing-masing membuat PIN saat itu juga.

## Kelola karyawan (tab `Karyawan`)
| Kolom | Isi |
|---|---|
| id_karyawan | `MBK001`, `MBK002`, dst. Jangan dipakai ulang |
| nama | nama tampilan |
| pin_hash | kosongkan. Untuk reset PIN, hapus isinya |
| status | `Aktif` / `Nonaktif` |
| tanggal_daftar | tanggal mulai kerja, `yyyy-mm-dd` (dasar kuota cuti) |
| kuota_cuti_override | kosongkan (diatur dari dashboard) |
| divisi | boleh kosong |
| jam_kerja | `08.00 - 16.00` |

## Update kode
- Ubah frontend karyawan → naikkan `VERSI` di `sw.js`. Push ke `main` otomatis deploy.
- Ubah `Code.gs` → ubah juga `tests/mockBackend.js`, tempel ke editor Apps Script, lalu Deploy → Manage deployments → Edit → **New version** (URL tetap).
- Nama asli karyawan dan `pin_hash` tidak boleh masuk repo ini.

## Test
```
cd tests
npm install
node backend.test.js
node e2e-karyawan.test.js
node e2e-admin.test.js
node e2e-shift.test.js
```
Test tidak menyentuh backend asli.

### CATATAN-DATA-LABEL
Di layar HP, tabel admin berubah jadi kartu. Labelnya diambil dari atribut `data-label` pada tiap `<td>` di `admin/js/admin.js`; kolom baru wajib punya atribut ini.
