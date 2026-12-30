/* Dashboard Admin — Absensi Mbaki Carwash (vanilla JS, tanpa framework) */

(function () {
  'use strict';

  var KUNCI_SESI_ADMIN = 'absensi_mbaki_admin_sesi';
  // Cache profil admin — dipakai utk gambar dashboard (nama, role, tab yg
  // kelihatan) SEKETIKA saat app dibuka, sebelum validasiSesi() ke server
  // selesai (Phase 0: perceived-loading, sama filosofi dgn js/app.js).
  var KUNCI_CACHE_PROFIL = 'absensi_mbaki_admin_cache_profil';

  // Isi tab Hari Ini terakhir, digambar seketika lalu diperbarui dari server.
  var KUNCI_CACHE_BERANDA = 'absensi_mbaki_admin_cache_beranda';

  // ============ STATE ============
  var daftarAdmin = [];
  var daftarKaryawanAktif = [];
  var janjiKaryawan = null; // satu permintaan dipakai bersama semua tab
  // Data mentah terakhir tiap tab — filter divisi dijalankan di sisi browser
  // (tanpa fetch ulang), jadi disimpan di sini lalu digambar ulang.
  var dataPengajuan = [];
  var bisaPutuskanPengajuan = false;
  var dataKuota = [];
  var adminTerpilih = null; // saat proses login, sebelum PIN dikirim
  var sesiAdmin = null; // profil lengkap admin yang sedang login
  var dashboardSiap = false;
  var tabAktifSekarang = 'beranda';

  var LABEL_ROLE = { OWNER: 'Owner', HR: 'HR', REKAP: 'Rekap' };
  var LABEL_IZIN_TAMPIL = { CUTI: 'Cuti', SAKIT: 'Sakit', IZIN: 'Izin' };

  // ============ ELEMEN ============
  var $ = function (id) { return document.getElementById(id); };

  // ============ UTIL API (sama pola dgn js/app.js) ============

  function apiGet(params) {
    params._ = Date.now();
    var query = Object.keys(params)
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); })
      .join('&');
    return fetch(API_URL + '?' + query, { cache: 'no-store' }).then(function (res) { return res.json(); });
  }

  function apiPost(body) {
    return fetch(API_URL, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    }).then(function (res) { return res.json(); });
  }

  function pesanKoneksi() { return 'Tidak bisa terhubung. Cek internet lalu coba lagi.'; }

  // Pesan singkat di bawah layar, pengganti kotak alert() browser.
  var timerPesan = null;
  function kabari(teks, gagal) {
    var el = $('admin-pesan');
    el.textContent = teks;
    el.className = 'pesan-apung tampil' + (gagal ? ' gagal' : '');
    clearTimeout(timerPesan);
    timerPesan = setTimeout(function () { el.classList.remove('tampil'); }, gagal || teks.length > 60 ? 7000 : 3500);
  }

  var NAMA_BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  var NAMA_HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  function dua(n) { return (n < 10 ? '0' : '') + n; }
  function isoTanggal(d) { return d.getFullYear() + '-' + dua(d.getMonth() + 1) + '-' + dua(d.getDate()); }
  function dariISO(iso) { var b = String(iso).split('-'); return new Date(+b[0], b[1] - 1, +b[2]); }
  function tglTampil(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
    var d = dariISO(iso);
    return d.getDate() + ' ' + NAMA_BULAN[d.getMonth()].slice(0, 3) + ' ' + d.getFullYear();
  }
  function jamTampil(w) { return String(w).substring(0, 5).replace(':', '.'); }

  function getSesi() {
    try { return JSON.parse(localStorage.getItem(KUNCI_SESI_ADMIN)); } catch (e) { return null; }
  }
  function simpanSesi(s) { localStorage.setItem(KUNCI_SESI_ADMIN, JSON.stringify(s)); }
  function hapusSesi() { nomorBeranda++; [KUNCI_SESI_ADMIN, KUNCI_CACHE_PROFIL, KUNCI_CACHE_BERANDA].forEach(function (k) { localStorage.removeItem(k); }); }

  function getCacheProfil() {
    try { return JSON.parse(localStorage.getItem(KUNCI_CACHE_PROFIL)); } catch (e) { return null; }
  }
  function simpanCacheProfil(profil) {
    try { localStorage.setItem(KUNCI_CACHE_PROFIL, JSON.stringify(profil)); } catch (e) { /* abaikan */ }
  }

  function tampilkanAdminLayar(id) {
    document.querySelectorAll('.admin-layar').forEach(function (el) {
      el.classList.toggle('admin-layar-aktif', el.id === id);
    });
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ============ ALUR MULAI ============
  //
  // Phase 0 (perceived-loading, 2026-08-07): kalau ada sesi + cache profil
  // tersimpan dari sesi TERAKHIR admin ini, dashboard langsung digambar dari
  // cache (nama, role, visibilitas tab) tanpa nunggu getDaftarAdmin selesai.
  // validasiSesi() tetap jalan di belakang layar utk konfirmasi & koreksi
  // diam-diam kalau izin/status admin ini berubah sejak sesi terakhir.

  function mulai() {
    if (typeof API_URL === 'undefined' || API_URL.indexOf('PASTE_URL') !== -1) {
      $('admin-login-error').textContent = 'Aplikasi belum dikonfigurasi. (Developer: isi API_URL di js/config.js)';
      return;
    }
    var sesi = getSesi();
    if (sesi && sesi.id_admin) {
      var cache = getCacheProfil();
      if (cache && cache.id_admin === sesi.id_admin) {
        bukaDashboard(cache, true);
      }
      validasiSesi(sesi);
    } else {
      muatDaftarUntukLogin();
    }
  }

  // Sesi TIDAK otomatis dipercaya — selalu dicek ulang ke server (sama
  // filosofi dgn validasiSesi karyawan). Kalau Owner reset PIN atau ubah
  // izin/status admin ini, sesi lama otomatis mengikuti perubahan terbaru.
  // muatUlang = data tab yang terbuka ikut diambil lagi (tombol muat ulang).
  function validasiSesi(sesi, muatUlang) {
    var sudahTampilOptimis = $('admin-layar-dashboard').classList.contains('admin-layar-aktif');
    apiGet({ action: 'getDaftarAdmin' })
      .then(function (data) {
        if (!data.ok) { if (!sudahTampilOptimis) bukaDashboard(sesi, false); return; }
        daftarAdmin = data.admin;
        var a = daftarAdmin.filter(function (x) { return x.id_admin === sesi.id_admin; })[0];
        if (!a || a.perlu_pin_baru || a.status.toLowerCase() !== 'aktif') {
          hapusSesi();
          muatDaftarUntukLogin();
        } else {
          bukaDashboard(a, sudahTampilOptimis && !muatUlang);
        }
      })
      .catch(function () { if (!sudahTampilOptimis) bukaDashboard(sesi, false); });
  }

  // ============ LOGIN ============

  function muatDaftarUntukLogin() {
    $('admin-login-error').textContent = '';
    $('admin-login-pin').classList.add('tersembunyi');
    $('admin-login-pilih').classList.remove('tersembunyi');
    tampilkanAdminLayar('admin-layar-login');
    apiGet({ action: 'getDaftarAdmin' })
      .then(function (data) {
        if (!data.ok) throw new Error(data.error);
        daftarAdmin = data.admin.filter(function (a) { return a.status.toLowerCase() === 'aktif'; });
        var wadah = $('admin-daftar-akun');
        wadah.innerHTML = '';
        daftarAdmin.forEach(function (a) {
          var btn = document.createElement('button');
          btn.className = 'pilih-akun';
          btn.setAttribute('data-id', a.id_admin);
          btn.innerHTML = '<span><strong>' + escapeHtml(a.nama) + '</strong><small>' + escapeHtml(LABEL_ROLE[a.role] || a.role) + '</small></span><svg class="ikon"><use href="#i-kanan" /></svg>';
          wadah.appendChild(btn);
        });
      })
      .catch(function () { $('admin-login-error').textContent = pesanKoneksi() + ' Muat ulang halaman ini.'; });
  }

  $('admin-daftar-akun').addEventListener('click', function (e) {
    var btn = e.target.closest('.pilih-akun');
    if (!btn) return;
    adminTerpilih = daftarAdmin.filter(function (a) { return a.id_admin === btn.getAttribute('data-id'); })[0];
    if (!adminTerpilih) return;
    $('admin-pin-nama-terpilih').textContent = adminTerpilih.nama;
    $('admin-pin-instruksi').textContent = adminTerpilih.perlu_pin_baru ? 'Buat PIN baru (4 angka)' : 'Masukkan PIN Anda';
    $('admin-pin-input').value = '';
    $('admin-pin-error').textContent = '';
    $('admin-login-pilih').classList.add('tersembunyi');
    $('admin-login-pin').classList.remove('tersembunyi');
    $('admin-pin-input').focus();
  });

  $('admin-btn-batal-pin').addEventListener('click', function () {
    $('admin-login-pin').classList.add('tersembunyi');
    $('admin-login-pilih').classList.remove('tersembunyi');
  });

  function kirimLoginAdmin() {
    var pin = $('admin-pin-input').value.trim();
    if (!/^\d{4}$/.test(pin)) {
      $('admin-pin-error').textContent = 'PIN harus 4 angka.';
      return;
    }
    $('admin-btn-kirim-pin').disabled = true;
    apiPost({ action: 'adminLogin', id_admin: adminTerpilih.id_admin, pin: pin })
      .then(function (data) {
        $('admin-btn-kirim-pin').disabled = false;
        if (!data.ok) {
          $('admin-pin-error').textContent = data.error || 'Gagal. Coba lagi.';
          $('admin-pin-input').value = '';
          return;
        }
        simpanSesi(data);
        bukaDashboard(data, false);
      })
      .catch(function () {
        $('admin-btn-kirim-pin').disabled = false;
        $('admin-pin-error').textContent = pesanKoneksi();
      });
  }

  $('admin-btn-kirim-pin').addEventListener('click', kirimLoginAdmin);
  $('admin-pin-input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') kirimLoginAdmin();
  });

  $('admin-btn-keluar').addEventListener('click', function () {
    hapusSesi();
    $('admin-hari-ini').innerHTML = '';
    $('admin-papan').innerHTML = '';
    sesiAdmin = null;
    dashboardSiap = false;
    muatDaftarUntukLogin();
  });

  $('admin-btn-refresh').addEventListener('click', function () {
    this.classList.add('berputar');
    var btn = this;
    janjiKaryawan = null;
    var sesi = getSesi();
    if (sesi) validasiSesi(sesi, true); // sekaligus memuat ulang tab yang sedang dibuka
    setTimeout(function () { btn.classList.remove('berputar'); }, 500);
  });

  // ============ DASHBOARD ============

  function bolehAkses(izinKey) {
    return sesiAdmin.role === 'OWNER' || !!sesiAdmin[izinKey];
  }

  function bukaDashboard(profil, optimis) {
    sesiAdmin = profil;
    simpanCacheProfil(profil);
    $('admin-nama-aktif').textContent = sesiAdmin.nama;
    $('admin-role-aktif').textContent = LABEL_ROLE[sesiAdmin.role] || sesiAdmin.role;

    var perluMuat = !optimis || !dashboardSiap; // sudah dimuat saat tampil dari cache

    // Sembunyikan tab yang bukan wewenang admin ini. "pin" (ganti PIN
    // sendiri) selalu tampil untuk siapa pun yg login.
    aturVisibilitasTab('beranda', bolehAkses('izin_lihat_rekap_gaji'));
    aturVisibilitasTab('pengajuan', bolehAkses('izin_lihat_pengajuan'));
    aturVisibilitasTab('rekap', bolehAkses('izin_lihat_rekap_gaji'));
    aturVisibilitasTab('kuota', sesiAdmin.role === 'OWNER');
    aturVisibilitasTab('akun', sesiAdmin.role === 'OWNER');

    // Tab yang sedang dibuka dipertahankan, kecuali izinnya sudah dicabut.
    if (!document.querySelector('.admin-tab-item.aktif:not(.admin-tab-tersembunyi)')) {
      pindahTab(document.querySelector('.admin-tab-item:not(.admin-tab-tersembunyi)').getAttribute('data-tab'));
    } else if (perluMuat) {
      muatDataTab(tabAktifSekarang);
    }
    dashboardSiap = true;
    if (perluMuat && tabAktifSekarang !== 'pengajuan') muatAntreanPengajuan(); // angka di menu
    tampilkanAdminLayar('admin-layar-dashboard');
  }

  function aturVisibilitasTab(nama, tampil) {
    var tombol = document.querySelector('.admin-tab-item[data-tab="' + nama + '"]');
    tombol.classList.toggle('admin-tab-tersembunyi', !tampil);
  }

  function pindahTab(nama) {
    tabAktifSekarang = nama;
    document.querySelectorAll('.admin-tab-item').forEach(function (el) {
      var ini = el.getAttribute('data-tab') === nama;
      el.classList.toggle('aktif', ini);
      if (ini && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'center' }); // menu HP bisa digeser
    });
    document.querySelectorAll('.admin-tab-konten').forEach(function (el) {
      el.classList.toggle('aktif', el.id === 'admin-tab-' + nama);
    });
    window.scrollTo(0, 0);
    muatDataTab(nama);
  }

  // Muat data KHUSUS tab yang sedang aktif (bukan semua tab sekaligus) —
  // lebih ringan & lebih cepat terasa drpd nge-fetch 4-5 tab tiap kali
  // dashboard dibuka, terutama saat baru login/reload.
  function muatDataTab(nama) {
    if (!sesiAdmin) return;
    muatDaftarKaryawanUntukFilter(); // isi pilihan Divisi di semua tab (sekali per sesi)
    if (nama === 'beranda') muatBeranda();
    else if (nama === 'pengajuan') muatAntreanPengajuan();
    else if (nama === 'rekap') muatRekapGaji();
    else if (nama === 'kuota') muatKuotaCuti();
    else if (nama === 'akun') muatDaftarAkun();
  }

  $('admin-nav-tab').addEventListener('click', function (e) {
    var btn = e.target.closest('.admin-tab-item');
    if (!btn || btn.classList.contains('admin-tab-tersembunyi')) return;
    pindahTab(btn.getAttribute('data-tab'));
  });

  // ============ TAB: HARI INI + PAPAN BULAN ============
  // Dirangkai dari endpoint 'riwayat' per karyawan, jadi backend tidak berubah.

  var bulanPapan = null; // Date tanggal 1 bulan yang ditampilkan di papan
  var nomorBeranda = 0;  // respons lama diabaikan kalau bulan keburu diganti

  function getCacheBeranda() {
    try { return JSON.parse(localStorage.getItem(KUNCI_CACHE_BERANDA)); } catch (e) { return null; }
  }

  function riwayatSemua(bulan) {
    // Id karyawan dari kunjungan terakhir: riwayatnya diminta sekarang juga,
    // tidak menunggu daftar karyawan selesai diambil.
    var awal = {};
    if (!daftarKaryawanAktif.length) {
      ((getCacheBeranda() || {}).orang || []).forEach(function (o) {
        awal[o.id] = apiGet({ action: 'riwayat', id_karyawan: o.id, bulan: bulan });
        awal[o.id].catch(function () { });
      });
    }
    return muatDaftarKaryawanUntukFilter().then(function () {
      return Promise.all(daftarKaryawanAktif.map(function (k) {
        return (awal[k.id_karyawan] || apiGet({ action: 'riwayat', id_karyawan: k.id_karyawan, bulan: bulan })).then(function (data) {
          if (!data.ok) throw new Error(data.error);
          var perTanggal = {};
          data.records.forEach(function (r) {
            var hari = perTanggal[r.tanggal] || (perTanggal[r.tanggal] = {});
            hari[r.tipe_absen] = r.waktu;
            if (r.status_lokasi === 'DILUAR_RADIUS') hari.luar = true;
          });
          return { id: k.id_karyawan, nama: k.nama, hari: perTanggal };
        });
      }));
    });
  }

  function muatBeranda() {
    if (!bolehAkses('izin_lihat_rekap_gaji')) return;
    var kini = new Date();
    if (!bulanPapan) bulanPapan = new Date(kini.getFullYear(), kini.getMonth(), 1);
    var bulanIni = isoTanggal(kini).substring(0, 7);
    var bulan = isoTanggal(bulanPapan).substring(0, 7);
    var nomor = ++nomorBeranda;
    var teksTanggal = NAMA_HARI[kini.getDay()] + ', ' + kini.getDate() + ' ' + NAMA_BULAN[kini.getMonth()] + ' ' + kini.getFullYear();
    $('admin-beranda-tanggal').textContent = teksTanggal + ' · memperbarui...';
    $('admin-papan-bulan').textContent = NAMA_BULAN[bulanPapan.getMonth()] + ' ' + bulanPapan.getFullYear();
    $('admin-beranda-pesan').textContent = '';
    var cache = getCacheBeranda();
    if (!$('admin-hari-ini').children.length && cache && cache.tanggal === isoTanggal(kini) && bulan === bulanIni) {
      gambarHariIni(cache.orang, cache.tanggal);
      gambarPapan(cache.orang, bulan, cache.tanggal);
    }
    if (!$('admin-hari-ini').children.length) $('admin-hari-ini').innerHTML = '<p class="sub">Memuat absensi...</p>';

    var untukHariIni = riwayatSemua(bulanIni);
    Promise.all([untukHariIni, bulan === bulanIni ? untukHariIni : riwayatSemua(bulan)])
      .then(function (hasil) {
        if (nomor !== nomorBeranda) return;
        $('admin-beranda-tanggal').textContent = teksTanggal;
        try { localStorage.setItem(KUNCI_CACHE_BERANDA, JSON.stringify({ tanggal: isoTanggal(kini), orang: hasil[0] })); } catch (e) { /* abaikan */ }
        gambarHariIni(hasil[0], isoTanggal(kini));
        gambarPapan(hasil[1], bulan, isoTanggal(kini));
      })
      .catch(function () {
        if (nomor !== nomorBeranda) return;
        $('admin-beranda-tanggal').textContent = teksTanggal;
        if (!$('admin-hari-ini').querySelector('.orang')) $('admin-hari-ini').innerHTML = '';
        $('admin-beranda-pesan').textContent = pesanKoneksi();
      });
  }

  function gambarHariIni(orang, tanggal) {
    $('admin-hari-ini').innerHTML = orang.map(function (o) {
      var h = o.hari[tanggal] || {};
      var izin = ['CUTI', 'SAKIT', 'IZIN'].filter(function (t) { return h[t]; })[0];
      var kelas = izin ? 'libur' : h.PULANG ? 'pulang' : h.MASUK ? 'bekerja' : 'belum';
      var teks = izin ? LABEL_IZIN_TAMPIL[izin] + ', sudah disetujui'
        : { pulang: 'Sudah pulang', bekerja: 'Sedang bekerja', belum: 'Belum absen' }[kelas];
      function jam(label, w) { return '<span>' + label + '<b' + (w ? ' class="ada"' : '') + '>' + (w ? jamTampil(w) : 'Belum') + '</b></span>'; }
      return '<article class="orang ' + kelas + '"><h3>' + escapeHtml(o.nama) + '</h3><p class="orang-keadaan">' + teks + '</p>' +
        (izin ? '' : '<div class="orang-jam">' + jam('Masuk', h.MASUK) + jam('Pulang', h.PULANG) + '</div>') +
        (h.luar ? '<p class="orang-luar">Absen dari luar lokasi carwash</p>' : '') + '</article>';
    }).join('') || '<p class="sub">Belum ada karyawan aktif di Sheet.</p>';
  }

  function gambarPapan(orang, bulan, tanggalIni) {
    var awal = dariISO(bulan + '-01');
    var jumlah = new Date(awal.getFullYear(), awal.getMonth() + 1, 0).getDate();
    var kepala = '<tr><td style="background:none"></td>';
    for (var t = 1; t <= jumlah; t++) {
      var iso = bulan + '-' + dua(t);
      kepala += '<th scope="col" class="' + (dariISO(iso).getDay() === 0 ? 'minggu ' : '') + (iso === tanggalIni ? 'kini' : '') + '">' + t + '</th>';
    }
    var baris = orang.map(function (o) {
      var isi = '<tr><th scope="row">' + escapeHtml(o.nama) + '</th>';
      for (var t = 1; t <= jumlah; t++) {
        var tgl = bulan + '-' + dua(t);
        var h = o.hari[tgl];
        if (!h) { isi += '<td></td>'; continue; }
        var izin = ['CUTI', 'SAKIT', 'IZIN'].filter(function (x) { return h[x]; })[0];
        var kelas = izin ? 'k-' + izin.toLowerCase() : h.PULANG ? 'k-lengkap' : 'k-masuk';
        var ket = izin ? LABEL_IZIN_TAMPIL[izin]
          : (h.MASUK ? 'Masuk ' + jamTampil(h.MASUK) : '') + (h.PULANG ? ', pulang ' + jamTampil(h.PULANG) : ', belum absen pulang') + (h.luar ? ', di luar lokasi' : '');
        ket = tglTampil(tgl) + ': ' + ket;
        isi += '<td class="' + kelas + (h.luar ? ' k-luar' : '') + '" title="' + escapeHtml(ket) + '" aria-label="' + escapeHtml(ket) + '">' + (izin ? izin.charAt(0) : '') + '</td>';
      }
      return isi + '</tr>';
    }).join('');
    $('admin-papan').innerHTML = '<thead>' + kepala + '</tr></thead><tbody>' + baris + '</tbody>';
  }

  function geserPapan(n) {
    bulanPapan = new Date(bulanPapan.getFullYear(), bulanPapan.getMonth() + n, 1);
    muatBeranda();
  }
  $('admin-papan-prev').addEventListener('click', function () { geserPapan(-1); });
  $('admin-papan-next').addEventListener('click', function () { geserPapan(1); });

  // ============ TAB: PENGAJUAN CUTI/IZIN ============

  function muatAntreanPengajuan() {
    if (!bolehAkses('izin_lihat_pengajuan')) return;
    apiGet({ action: 'getAntreanPengajuan', actor_id_admin: sesiAdmin.id_admin })
      .then(function (data) {
        if (!data.ok) { dataPengajuan = []; gambarAntreanPengajuan(); return; }
        dataPengajuan = data.antrean;
        bisaPutuskanPengajuan = !!data.bisa_putuskan;
        gambarAntreanPengajuan();
      })
      .catch(function () { if (tabAktifSekarang === 'pengajuan') kabari(pesanKoneksi(), true); });
  }

  function gambarAntreanPengajuan() {
    var wadah = $('admin-daftar-pengajuan');
    wadah.innerHTML = '';
    $('admin-jumlah-pengajuan').textContent = dataPengajuan.length;
    $('admin-jumlah-pengajuan').classList.toggle('tersembunyi', dataPengajuan.length === 0);
    var tampil = dataPengajuan.filter(function (p) { return cocokDivisi('admin-filter-divisi-pengajuan', p.divisi); });
    var kosong = $('admin-pengajuan-kosong');
    kosong.textContent = dataPengajuan.length > 0 && tampil.length === 0
      ? 'Tidak ada pengajuan untuk divisi ini.'
      : 'Semua beres. Tidak ada pengajuan yang menunggu.';
    kosong.classList.toggle('tersembunyi', tampil.length > 0);
    $('admin-pengajuan-readonly-note').classList.toggle('tersembunyi', bisaPutuskanPengajuan);

    tampil.forEach(function (p) {
      var rentang = p.tanggal_mulai === p.tanggal_selesai
        ? tglTampil(p.tanggal_mulai)
        : tglTampil(p.tanggal_mulai).replace(' ' + p.tanggal_selesai.slice(0, 4), '') + ' sampai ' + tglTampil(p.tanggal_selesai);
      var info = '<span>Diajukan ' + escapeHtml(tglTampil(String(p.diajukan_pada).substring(0, 10))) + '</span>';
      if (p.tipe_izin === 'CUTI' && typeof p.sisa_kuota_cuti === 'number') info += '<span class="ajuan-kuota">Sisa jatah cuti ' + p.sisa_kuota_cuti + ' hari</span>';
      if (p.lampiran_url) info += '<a href="' + escapeHtml(p.lampiran_url) + '" target="_blank" rel="noopener">Lihat foto</a>';
      var id = escapeHtml(p.id_pengajuan);
      var kartu = document.createElement('article');
      kartu.className = 'kartu-ajuan';
      kartu.innerHTML =
        '<div class="ajuan-atas"><div><h3>' + escapeHtml(p.nama) + '</h3><small class="khusus-divisi">' + tampilDivisi(p.divisi) + '</small></div>' +
        '<span class="jenis jenis-' + escapeHtml(p.tipe_izin.toLowerCase()) + '">' + escapeHtml(LABEL_IZIN_TAMPIL[p.tipe_izin] || p.tipe_izin) + '</span></div>' +
        '<div><p class="ajuan-tanggal">' + escapeHtml(rentang) + ' (' + p.jumlah_hari + ' hari)</p>' +
        '<p class="ajuan-alasan">' + escapeHtml(p.alasan) + '</p></div>' +
        '<div class="ajuan-info">' + info + '</div>' +
        (bisaPutuskanPengajuan
          ? '<div class="ajuan-aksi"><button class="tbl tbl-tolak admin-btn-tolak" data-id="' + id + '">Tolak</button>' +
            '<button class="tbl tbl-utama admin-btn-setujui" data-id="' + id + '">Setujui</button></div>'
          : '');
      wadah.appendChild(kartu);
    });
  }

  $('admin-filter-divisi-pengajuan').addEventListener('change', gambarAntreanPengajuan);

  // TANPA prompt catatan (Fase 3, 2026-08-07) — klik Setujui/Tolak langsung
  // eksekusi, tidak ada dialog isi catatan lagi.
  $('admin-daftar-pengajuan').addEventListener('click', function (e) {
    var btnSetuju = e.target.closest('.admin-btn-setujui');
    var btnTolak = e.target.closest('.admin-btn-tolak');
    var btn = btnSetuju || btnTolak;
    if (!btn) return;
    var keputusan = btnSetuju ? 'DISETUJUI' : 'DITOLAK';
    var tombolKartu = btn.parentNode.querySelectorAll('button');
    function kunci(ya) { tombolKartu.forEach(function (b) { b.disabled = ya; }); }
    kunci(true);
    apiPost({
      action: 'putuskanPengajuan',
      actor_id_admin: sesiAdmin.id_admin,
      id_pengajuan: btn.getAttribute('data-id'),
      keputusan: keputusan
    }).then(function (data) {
      if (!data.ok) {
        kabari(data.error || 'Gagal menyimpan keputusan.', true);
        kunci(false);
        return;
      }
      if (data.tanggal_dilewati && data.tanggal_dilewati.length > 0) {
        kabari('Disetujui, tapi tanggal ini dilewati karena sudah ada catatan lain:\n' + data.tanggal_dilewati.join('\n'));
      } else {
        kabari(btnSetuju ? 'Pengajuan disetujui.' : 'Pengajuan ditolak.');
      }
      muatAntreanPengajuan();
    }).catch(function () { kunci(false); kabari(pesanKoneksi(), true); });
  });

  // ============ TAB: REKAP ============

  function bulanIniISO() {
    var d = new Date();
    var m = d.getMonth() + 1;
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m;
  }
  $('admin-rekap-bulan').value = bulanIniISO();

  var rekapDataTerakhir = [];
  var nomorRekap = 0;

  // Daftar karyawan aktif (cukup sekali per sesi) dipakai untuk dua hal: pilihan
  // Divisi di semua tab, dan dropdown Karyawan di tab Rekap.
  function muatDaftarKaryawanUntukFilter() {
    if (!janjiKaryawan) {
      janjiKaryawan = apiGet({ action: 'getKaryawan' }).then(function (data) {
        if (!data.ok) throw new Error(data.error);
        daftarKaryawanAktif = data.karyawan;
        isiPilihanDivisi();
        isiPilihanKaryawanRekap();
      });
      janjiKaryawan.catch(function () { janjiKaryawan = null; });
    }
    return janjiKaryawan;
  }

  // ---- Filter divisi (dipakai bersama 3 tab) ----

  var SELECT_DIVISI_IDS = [
    'admin-filter-divisi-pengajuan',
    'admin-rekap-divisi', 'admin-filter-divisi-kuota'
  ];

  // Pilihan divisi diambil dari data karyawan (bukan ditulis manual di kode),
  // jadi divisi baru di Sheet otomatis muncul. Ejaan/huruf besar-kecil
  // dianggap sama supaya "Cuci" dan "CUCI" tidak jadi dua pilihan.
  function daftarNamaDivisi() {
    var terlihat = {};
    var hasil = [];
    daftarKaryawanAktif.forEach(function (k) {
      var d = String(k.divisi || '').trim();
      if (d && !terlihat[d.toLowerCase()]) {
        terlihat[d.toLowerCase()] = true;
        hasil.push(d);
      }
    });
    hasil.sort();
    return hasil;
  }

  function isiPilihanDivisi() {
    var divisi = daftarNamaDivisi();
    // Tanpa divisi di Sheet, kolom & filter divisi tidak perlu tampil sama sekali.
    document.body.classList.toggle('tanpa-divisi', divisi.length === 0);
    SELECT_DIVISI_IDS.forEach(function (id) {
      var select = $(id);
      var nilaiLama = select.value;
      select.innerHTML = '<option value="">Semua divisi</option>';
      divisi.forEach(function (d) {
        var opt = document.createElement('option');
        opt.value = d;
        opt.textContent = d;
        select.appendChild(opt);
      });
      select.value = nilaiLama;
      if (select.selectedIndex < 0) select.selectedIndex = 0;
    });
  }

  function cocokDivisi(selectId, divisiBaris) {
    var pilihan = $(selectId).value;
    return !pilihan || String(divisiBaris || '').trim().toLowerCase() === pilihan.toLowerCase();
  }

  function tampilDivisi(d) {
    return d ? escapeHtml(d) : '—';
  }

  // Dropdown Karyawan di Rekap menyempit mengikuti divisi yang dipilih.
  function isiPilihanKaryawanRekap() {
    var select = $('admin-rekap-karyawan');
    var nilaiLama = select.value;
    select.innerHTML = '<option value="">Semua karyawan</option>';
    daftarKaryawanAktif
      .filter(function (k) { return cocokDivisi('admin-rekap-divisi', k.divisi); })
      .sort(function (a, b) { return a.nama < b.nama ? -1 : a.nama > b.nama ? 1 : 0; })
      .forEach(function (k) {
        var opt = document.createElement('option');
        opt.value = k.id_karyawan;
        opt.textContent = k.nama;
        select.appendChild(opt);
      });
    select.value = nilaiLama;
    if (select.selectedIndex < 0) select.selectedIndex = 0; // pilihan lama sudah tidak ada → kembali ke "Semua"
  }

  $('admin-rekap-divisi').addEventListener('change', isiPilihanKaryawanRekap);

  function muatRekapGaji() {
    if (!bolehAkses('izin_lihat_rekap_gaji')) return;
    var params = { actor_id_admin: sesiAdmin.id_admin };
    var dari = $('admin-rekap-dari').value;
    var sampai = $('admin-rekap-sampai').value;
    if (dari && sampai) {
      params.tanggal_mulai = dari;
      params.tanggal_selesai = sampai;
    } else {
      var bulan = $('admin-rekap-bulan').value;
      if (!bulan) return;
      params.bulan = bulan;
    }
    var idKaryawan = $('admin-rekap-karyawan').value;
    if (idKaryawan) params.id_karyawan = idKaryawan;
    var divisi = $('admin-rekap-divisi').value;
    if (divisi) params.divisi = divisi;

    var nomor = ++nomorRekap; // hasil lama diabaikan kalau filter keburu diganti
    $('admin-rekap-pesan').textContent = '';
    apiGet(Object.assign({ action: 'getRekapGaji' }, params))
      .then(function (data) {
        if (nomor !== nomorRekap) return;
        var tbody = $('admin-rekap-tbody');
        tbody.innerHTML = '';
        if (!data.ok) {
          rekapDataTerakhir = [];
          $('admin-rekap-pesan').textContent = data.error || 'Gagal memuat rekap.';
          return;
        }
        rekapDataTerakhir = data.rekap;
        $('admin-rekap-periode').textContent = params.bulan
          ? NAMA_BULAN[params.bulan.split('-')[1] - 1] + ' ' + params.bulan.split('-')[0]
          : tglTampil(dari) + ' sampai ' + tglTampil(sampai);
        data.rekap.forEach(function (r) {
          var tr = document.createElement('tr');
          tr.innerHTML =
            '<td data-label="Nama">' + escapeHtml(r.nama) + '</td>' +
            '<td class="khusus-divisi" data-label="Divisi">' + tampilDivisi(r.divisi) + '</td>' +
            '<td data-label="Hari Kerja">' + r.hari_kerja + '</td>' +
            '<td data-label="Terlambat"' + (r.terlambat ? ' class="terlambat"' : '') + '>' + (r.terlambat || 0) + '</td>' +
            '<td data-label="Izin">' + r.hari_izin + '</td>' +
            '<td data-label="Cuti">' + r.hari_cuti + '</td>';
          tbody.appendChild(tr);
        });
      })
      .catch(function () { if (nomor === nomorRekap) $('admin-rekap-pesan').textContent = pesanKoneksi(); });
  }

  $('admin-btn-muat-rekap').addEventListener('click', muatRekapGaji);
  // Ganti bulan = pakai bulan itu, rentang tanggal dikosongkan.
  $('admin-rekap-bulan').addEventListener('change', function () {
    $('admin-rekap-dari').value = '';
    $('admin-rekap-sampai').value = '';
    muatRekapGaji();
  });
  $('admin-rekap-karyawan').addEventListener('change', muatRekapGaji);

  // Export CSV — native (tanpa library), cukup buat kebutuhan sederhana ini.
  $('admin-btn-export-csv').addEventListener('click', function () {
    if (rekapDataTerakhir.length === 0) { kabari('Belum ada data rekap untuk diunduh.', true); return; }
    var header = ['Nama', 'Divisi', 'Hari Kerja', 'Terlambat', 'Izin', 'Cuti'];
    var baris = rekapDataTerakhir.map(function (r) {
      return [r.nama, r.divisi || '', r.hari_kerja, r.terlambat || 0, r.hari_izin, r.hari_cuti]
        .map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; })
        .join(',');
    });
    var csv = header.join(',') + '\n' + baris.join('\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'rekap-mbaki-' + ($('admin-rekap-periode').textContent || 'rekap').toLowerCase().replace(/\s+/g, '-') + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  // Cetak / simpan PDF lewat dialog browser; bagian yang ikut tercetak diatur
  // @media print di admin.css. window.print() WAJIB dipanggil langsung di dalam
  // handler klik (bukan di setTimeout/promise): Safari iOS diam-diam
  // menolaknya kalau tidak.
  $('admin-btn-export-pdf').addEventListener('click', function () {
    if (rekapDataTerakhir.length === 0) { kabari('Belum ada data rekap untuk dicetak.', true); return; }
    window.print();
  });

  // ============ TAB: KUOTA CUTI KARYAWAN (khusus Owner) ============

  function muatKuotaCuti() {
    if (sesiAdmin.role !== 'OWNER') return;
    apiGet({ action: 'getKuotaCuti', actor_id_admin: sesiAdmin.id_admin })
      .then(function (data) {
        dataKuota = data.ok ? data.kuota : [];
        gambarKuotaCuti();
      })
      .catch(function () { kabari(pesanKoneksi(), true); });
  }

  function gambarKuotaCuti() {
    var tbody = $('admin-kuota-tbody');
    tbody.innerHTML = '';
    dataKuota
      .filter(function (k) { return cocokDivisi('admin-filter-divisi-kuota', k.divisi); })
      .forEach(function (k) {
        var tr = document.createElement('tr');
        tr.innerHTML =
          '<td data-label="Nama">' + escapeHtml(k.nama) + '</td>' +
          '<td class="khusus-divisi" data-label="Divisi">' + tampilDivisi(k.divisi) + '</td>' +
          '<td data-label="Mulai kerja">' + escapeHtml(tglTampil(k.tanggal_daftar)) + '</td>' +
          '<td data-label="Otomatis">' + k.kuota_otomatis + ' hari</td>' +
          '<td data-label="Terpakai">' + k.terpakai + ' hari</td>' +
          '<td data-label="Sisa"><strong>' + k.sisa + ' hari</strong></td>' +
          '<td data-label="Atur sendiri"><div class="atur-kuota"><input type="number" min="0" class="input admin-input-kuota" aria-label="Jatah cuti ' + escapeHtml(k.nama) + '" data-id="' + escapeHtml(k.id_karyawan) + '" value="' + escapeHtml(k.override) + '" placeholder="otomatis" />' +
          '<button class="tbl admin-btn-simpan-kuota" data-id="' + escapeHtml(k.id_karyawan) + '">Simpan</button></div></td>';
        tbody.appendChild(tr);
      });
  }

  $('admin-filter-divisi-kuota').addEventListener('change', gambarKuotaCuti);

  $('admin-kuota-tbody').addEventListener('click', function (e) {
    var btn = e.target.closest('.admin-btn-simpan-kuota');
    if (!btn) return;
    var id = btn.getAttribute('data-id');
    var input = document.querySelector('.admin-input-kuota[data-id="' + id + '"]');
    btn.disabled = true;
    apiPost({ action: 'setKuotaCutiOverride', actor_id_admin: sesiAdmin.id_admin, id_karyawan: id, override: input.value })
      .then(function (data) {
        btn.disabled = false;
        if (!data.ok) { kabari(data.error || 'Gagal menyimpan.', true); return; }
        kabari('Jatah cuti disimpan.');
        muatKuotaCuti();
      })
      .catch(function () { btn.disabled = false; kabari(pesanKoneksi(), true); });
  });

  // ============ TAB: KELOLA AKUN ADMIN (khusus Owner) ============

  // Sakelar on/off (checkbox yang digambar sebagai sakelar di admin.css)
  function sakelar(kelas, idAdmin, izin, nyala, terkunci, label) {
    return '<label class="sakelar"><input type="checkbox" role="switch" class="' + kelas + '" data-id="' + escapeHtml(idAdmin) + '"' +
      (izin ? ' data-izin="' + izin + '"' : '') + ' aria-label="' + escapeHtml(label) + '"' +
      (nyala ? ' checked' : '') + (terkunci ? ' disabled' : '') + ' /><span aria-hidden="true"></span></label>';
  }

  function muatDaftarAkun() {
    apiGet({ action: 'getDaftarAdmin' }).then(function (data) {
      if (!data.ok) return;
      daftarAdmin = data.admin;
      var tbody = $('admin-akun-tbody');
      tbody.innerHTML = '';
      daftarAdmin.forEach(function (a) {
        var tr = document.createElement('tr');
        var aktif = a.status.toLowerCase() === 'aktif';
        tr.innerHTML =
          '<td data-label="Nama">' + escapeHtml(a.nama) + '</td>' +
          '<td data-label="Peran">' + escapeHtml(LABEL_ROLE[a.role] || a.role) + '</td>' +
          '<td data-label="Akun aktif">' + sakelar('admin-cek-aktif', a.id_admin, '', aktif, a.id_admin === sesiAdmin.id_admin, 'Akun aktif: ' + a.nama) + '</td>' +
          [['izin_lihat_pengajuan', 'Lihat pengajuan'], ['izin_approve_pengajuan', 'Setujui pengajuan'], ['izin_lihat_rekap_gaji', 'Lihat rekap']].map(function (z) {
            return '<td data-label="' + z[1] + '">' + sakelar('admin-cek-izin', a.id_admin, z[0], a[z[0]], a.role === 'OWNER', z[1] + ': ' + a.nama) + '</td>';
          }).join('') +
          '<td><div class="aksi-akun"><button class="tbl admin-btn-reset-pin" data-id="' + escapeHtml(a.id_admin) + '">Reset PIN</button></div></td>';
        tbody.appendChild(tr);
      });
    });
  }

  $('admin-akun-tbody').addEventListener('change', function (e) {
    var cek = e.target.closest('.admin-cek-izin, .admin-cek-aktif');
    if (!cek) return;
    var izin = cek.getAttribute('data-izin');
    var body = { action: 'adminSimpanAkun', actor_id_admin: sesiAdmin.id_admin, target_id_admin: cek.getAttribute('data-id') };
    if (izin) {
      body.mode = 'edit_izin';
      body[izin] = cek.checked;
    } else {
      body.mode = cek.checked ? 'aktifkan' : 'nonaktifkan';
    }
    function batal(pesan) { cek.disabled = false; cek.checked = !cek.checked; kabari(pesan, true); }
    cek.disabled = true; // cegah ditekan dua kali selama menyimpan
    apiPost(body).then(function (data) {
      if (!data.ok) { batal(data.error || 'Gagal menyimpan.'); return; }
      cek.disabled = false;
      kabari(izin ? 'Akses akun disimpan.' : cek.checked ? 'Akun diaktifkan.' : 'Akun dinonaktifkan.');
    }).catch(function () { batal(pesanKoneksi()); });
  });

  $('admin-akun-tbody').addEventListener('click', function (e) {
    var resetBtn = e.target.closest('.admin-btn-reset-pin');
    if (resetBtn) {
      if (!confirm('Reset PIN akun ini? Admin itu akan diminta buat PIN baru saat login berikutnya.')) return;
      apiPost({ action: 'adminSimpanAkun', actor_id_admin: sesiAdmin.id_admin, mode: 'reset_pin', target_id_admin: resetBtn.getAttribute('data-id') })
        .then(function (data) {
          if (!data.ok) { kabari(data.error || 'Gagal reset PIN.', true); return; }
          kabari('PIN direset.');
        });
      return;
    }
  });

  $('admin-btn-tambah-akun').addEventListener('click', function () {
    var nama = $('admin-akun-nama-baru').value.trim();
    var role = $('admin-akun-role-baru').value.trim();
    $('admin-akun-pesan').textContent = '';
    if (!nama) {
      $('admin-akun-pesan').textContent = 'Nama wajib diisi.';
      return;
    }
    if (!role) {
      $('admin-akun-pesan').textContent = 'Peran wajib diisi.';
      return;
    }
    apiPost({ action: 'adminSimpanAkun', actor_id_admin: sesiAdmin.id_admin, mode: 'tambah', nama: nama, role: role })
      .then(function (data) {
        if (!data.ok) {
          $('admin-akun-pesan').textContent = data.error || 'Gagal menambah akun.';
          return;
        }
        $('admin-akun-nama-baru').value = '';
        $('admin-akun-role-baru').value = '';
        muatDaftarAkun();
      });
  });

  // ============ TAB: GANTI PIN SAYA ============

  $('admin-btn-ganti-pin').addEventListener('click', function () {
    var pinLama = $('admin-pin-lama').value.trim();
    var pinBaru = $('admin-pin-baru').value.trim();
    $('admin-ganti-pin-pesan').textContent = '';
    if (!/^\d{4}$/.test(pinBaru)) {
      $('admin-ganti-pin-pesan').textContent = 'PIN baru harus 4 angka.';
      return;
    }
    apiPost({ action: 'adminGantiPin', id_admin: sesiAdmin.id_admin, pin_lama: pinLama, pin_baru: pinBaru })
      .then(function (data) {
        if (!data.ok) {
          $('admin-ganti-pin-pesan').textContent = data.error || 'Gagal mengganti PIN.';
          return;
        }
        $('admin-pin-lama').value = '';
        $('admin-pin-baru').value = '';
        $('admin-ganti-pin-pesan').textContent = '';
        kabari('PIN berhasil diganti.');
      });
  });

  // Cubit-zoom di Safari iPhone (touch-action di dasar.css menangani sisanya).
  document.addEventListener('gesturestart', function (e) { e.preventDefault(); });

  mulai();
})();
