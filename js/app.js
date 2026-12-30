/* Absensi Mbaki Carwash — logika aplikasi (vanilla JS, tanpa framework) */

(function () {
  'use strict';

  var KUNCI_SESI = 'absensi_mbaki_sesi';
  // Cache status absen hari ini per device — dipakai utk render layar Absen
  // SEKETIKA saat app dibuka (Phase 0: perceived-loading), tanpa nunggu
  // round-trip ke Apps Script. Data server tetap diambil di belakang layar
  // (lihat cekAbsenHariIni) utk sinkronisasi & koreksi diam-diam kalau beda.
  var KUNCI_CACHE_STATUS = 'absensi_mbaki_cache_status';

  // ============ STATE ============
  var daftarKaryawan = [];
  var karyawanTerpilih = null; // saat proses setup
  var pinBuffer = '';
  var pinPertama = ''; // untuk konfirmasi saat buat PIN baru
  var modeBuatPin = false;
  var bulanKalender = new Date(); // bulan yang sedang ditampilkan
  var riwayatCache = {}; // { 'YYYY-MM': [records] } — supaya kalender tampil instan, tanpa nunggu network
  // waktu (string) atau null per tipe absen hari ini. tidak_hadir menyimpan
  // TIPE (CUTI/SAKIT/IZIN) kalau hari ini ada izin yang disetujui.
  var statusHariIni = statusKosong();
  var statusUntuk = ''; // "id|tanggal" pemilik statusHariIni, supaya status lama tidak terbawa ke hari/orang lain
  var nomorStatus = 0; // naik tiap ambil status & tiap absen tercatat; jawaban lama diabaikan
  var nomorAbsen = 0; // naik tiap absen tercatat, supaya riwayat yang diambil sebelumnya tidak menimpa
  var daftarPengajuan = null; // null = belum pernah diambil
  var nomorPengajuan = 0;
  var tipeAbsenAktif = 'MASUK'; // tipe yang terakhir ditekan, dikunci saat konfirmasi/kirim berlangsung

  // ---- Peta terpusat tipe absen tap-langsung (Masuk & Pulang). Cuti/Sakit/
  // Izin lewat form "Ajukan Izin" (lihat bagian PENGAJUAN IZIN di bawah),
  // butuh approval Owner sebelum tercatat resmi. ----
  var ID_TOMBOL = {
    MASUK: 'btn-absen-masuk',
    PULANG: 'btn-absen-pulang'
  };
  var KUNCI_STATUS = {
    MASUK: 'masuk', PULANG: 'pulang'
  };
  var JUDUL_KONFIRMASI = { MASUK: 'Absen masuk sekarang?', PULANG: 'Absen pulang sekarang?' };
  var JUDUL_SUKSES = { MASUK: 'Absen Masuk Berhasil', PULANG: 'Absen Pulang Berhasil' };
  var SALAM_SUKSES = { MASUK: 'Selamat bekerja!', PULANG: 'Terima kasih, hati-hati di jalan.' };

  // Tipe izin (Pengajuan) — dipetakan warna/label sendiri, terpisah dari
  // tipe absen tap-langsung di atas. Tipe OFF sudah dihapus (2026-08-07) —
  // cukup terwakili lewat IZIN.
  var LABEL_IZIN_TAMPIL = { CUTI: 'Cuti', SAKIT: 'Sakit', IZIN: 'Izin' };
  var LABEL_STATUS_TAMPIL = { PENDING: 'Menunggu', DISETUJUI: 'Disetujui', DITOLAK: 'Ditolak' };

  // ============ ELEMEN ============
  var $ = function (id) {
    return document.getElementById(id);
  };

  var layarSemua = document.querySelectorAll('.layar');

  // ============ UTIL ============

  function tampilkanLayar(idLayar) {
    layarSemua.forEach(function (el) {
      el.classList.toggle('aktif', el.id === idLayar);
    });
    var pakaiNav = idLayar === 'layar-absen' || idLayar === 'layar-riwayat' || idLayar === 'layar-pengajuan-saya';
    $('nav-bawah').classList.toggle('tersembunyi', !pakaiNav);
    window.scrollTo(0, 0);
  }

  function tampilkanOverlay(teks) {
    $('overlay-teks').textContent = teks;
    $('overlay-proses').classList.remove('tersembunyi');
  }

  function sembunyikanOverlay() {
    $('overlay-proses').classList.add('tersembunyi');
  }

  function getSesi() {
    try {
      return JSON.parse(localStorage.getItem(KUNCI_SESI));
    } catch (e) {
      return null;
    }
  }

  function simpanSesi(sesi) {
    localStorage.setItem(KUNCI_SESI, JSON.stringify(sesi));
  }

  function getCacheStatus() {
    try {
      return JSON.parse(localStorage.getItem(KUNCI_CACHE_STATUS));
    } catch (e) {
      return null;
    }
  }

  function simpanCacheStatus(idKaryawan, tanggal, status) {
    try {
      localStorage.setItem(KUNCI_CACHE_STATUS, JSON.stringify({ id_karyawan: idKaryawan, tanggal: tanggal, status: status }));
    } catch (e) {
      // localStorage penuh/diblokir — bukan masalah fatal, cuma kehilangan cache
    }
  }

  function apiGet(params) {
    params._ = Date.now(); // cache-buster: data harus selalu segar (mis. setelah admin reset PIN)
    var query = Object.keys(params)
      .map(function (k) {
        return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]);
      })
      .join('&');
    return fetch(API_URL + '?' + query, { cache: 'no-store' }).then(function (res) {
      return res.json();
    });
  }

  // POST pakai Content-Type text/plain supaya tidak memicu CORS preflight
  // (Apps Script Web App tidak melayani request OPTIONS)
  function apiPost(body) {
    return fetch(API_URL, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json();
    });
  }

  function pesanKoneksi() {
    return 'Tidak bisa terhubung. Cek internet lalu coba lagi.';
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  var NAMA_BULAN = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  var NAMA_HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

  function formatTanggalIndonesia(d) {
    return NAMA_HARI[d.getDay()] + ', ' + d.getDate() + ' ' + NAMA_BULAN[d.getMonth()] + ' ' + d.getFullYear();
  }

  // '2026-12-30' → 'Rab, 30 Des 2026'
  function tanggalPendek(iso) {
    var d = dariISO(iso);
    return NAMA_HARI[d.getDay()].slice(0, 3) + ', ' + d.getDate() + ' ' + NAMA_BULAN[d.getMonth()].slice(0, 3) + ' ' + d.getFullYear();
  }

  function rentangTampil(mulai, selesai) {
    return mulai === selesai ? tanggalPendek(mulai) : tanggalPendek(mulai).replace(' ' + selesai.slice(0, 4), '') + ' sampai ' + tanggalPendek(selesai);
  }

  function dariISO(iso) {
    var b = iso.split('-');
    return new Date(+b[0], b[1] - 1, +b[2]);
  }

  function tambahHari(iso, n) {
    var d = dariISO(iso);
    return tanggalISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
  }

  function tanggalISO(d) {
    var m = d.getMonth() + 1;
    var t = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (t < 10 ? '0' : '') + t;
  }

  function jamPendek(waktu) {
    // "07:14:03" → "07.14" (format jam Indonesia pakai titik)
    return String(waktu).substring(0, 5).replace(':', '.');
  }

  // ============ ALUR MULAI ============
  //
  // Kalau ada sesi tersimpan, layar Absen digambar SEKETIKA tanpa layar
  // loading: dari cache kalau masih hari yang sama, atau kosong ("Belum")
  // kalau hari baru. validasiSesi() dan statusAbsen berjalan di belakang layar
  // lalu mengoreksi; backend tetap menolak absen yang ganda / tidak sah.

  function mulai() {
    if (typeof API_URL === 'undefined' || API_URL.indexOf('PASTE_URL') !== -1) {
      $('teks-loading').textContent =
        'Aplikasi belum dikonfigurasi. (Developer: isi API_URL di js/config.js)';
      return;
    }
    var sesi = getSesi();
    if (sesi && sesi.id_karyawan) {
      var cache = getCacheStatus();
      var tglIni = tanggalISO(new Date());
      if (cache && cache.id_karyawan === sesi.id_karyawan && cache.tanggal === tglIni) {
        statusHariIni = cache.status;
        statusUntuk = sesi.id_karyawan + '|' + tglIni;
      }
      gambarLayarAbsen(sesi);
      validasiSesi(sesi);
    } else {
      mulaiSetup();
    }
  }

  // Sesi tersimpan di HP TIDAK otomatis dipercaya — selalu dicek ulang ke
  // server tiap app dibuka. Ini membuat satu aksi admin di Sheet (kosongkan
  // pin_hash ATAU ubah status jadi Nonaktif) langsung berlaku di device
  // manapun yang sedang login, tanpa perlu device itu online terus-menerus
  // atau ada mekanisme "paksa logout" terpisah.
  function validasiSesi(sesi) {
    // Status dan cek sesi diambil paralel, bukan berurutan (tiap panggilan
    // Apps Script ~2 detik).
    cekAbsenHariIni(sesi).then(function () { siapkanLayarLain(sesi); });

    apiGet({ action: 'getKaryawan' })
      .then(function (data) {
        if (!data.ok) return; // gagal ambil data, bukan berarti sesi tidak valid
        daftarKaryawan = data.karyawan;
        var k = daftarKaryawan.find(function (x) {
          return x.id_karyawan === sesi.id_karyawan;
        });
        if (!k || k.perlu_pin_baru) {
          // admin sudah kosongkan pin_hash, atau karyawan dinonaktifkan →
          // sesi lama dianggap tidak berlaku lagi, paksa setup ulang
          localStorage.removeItem(KUNCI_SESI);
          localStorage.removeItem(KUNCI_CACHE_STATUS);
          mulaiSetupDenganDaftarSiap();
        }
      })
      .catch(function () {
        // offline saat buka app: tetap pakai sesi lama
      });
  }

  // Isi Riwayat & Izin diambil lebih dulu di belakang layar, supaya langsung
  // tampil saat menunya dibuka.
  function siapkanLayarLain(sesi) {
    if (!sesiMasih(sesi)) return;
    ambilRiwayat(sesi, tanggalISO(new Date()).substring(0, 7)).catch(function () { });
    ambilPengajuan(sesi).catch(function () { });
  }

  function sesiMasih(sesi) {
    var kini = getSesi();
    return !!kini && kini.id_karyawan === sesi.id_karyawan;
  }

  // Sama seperti mulaiSetup(), tapi tidak fetch ulang getKaryawan karena
  // datanya sudah didapat dari validasiSesi()
  function mulaiSetupDenganDaftarSiap() {
    var wadah = $('daftar-nama');
    wadah.innerHTML = '';
    daftarKaryawan.forEach(function (k) {
      var btn = document.createElement('button');
      btn.className = 'kartu-nama';
      btn.setAttribute('data-id', k.id_karyawan);
      btn.innerHTML =
        '<span class="inisial" aria-hidden="true">' + escapeHtml(k.nama.charAt(0).toUpperCase()) + '</span>' +
        '<span>' + escapeHtml(k.nama) + '</span><svg class="ikon"><use href="#i-kanan" /></svg>';
      wadah.appendChild(btn);
    });
    tampilkanLayar('layar-setup');
  }

  // ============ PILIH NAMA & PIN ============

  function mulaiSetup() {
    tampilkanLayar('layar-loading');
    apiGet({ action: 'getKaryawan' })
      .then(function (data) {
        if (!data.ok) throw new Error(data.error);
        daftarKaryawan = data.karyawan;
        mulaiSetupDenganDaftarSiap();
      })
      .catch(function () {
        $('teks-loading').textContent = pesanKoneksi();
        // coba ulang otomatis tiap 5 detik
        setTimeout(mulaiSetup, 5000);
      });
  }

  // Ketuk nama = langsung lanjut ke PIN (tanpa dropdown & tombol lanjut)
  $('daftar-nama').addEventListener('click', function (e) {
    var btn = e.target.closest('.kartu-nama');
    if (!btn) return;
    karyawanTerpilih = daftarKaryawan.find(function (k) { return k.id_karyawan === btn.getAttribute('data-id'); });
    if (!karyawanTerpilih) return;

    modeBuatPin = karyawanTerpilih.perlu_pin_baru;
    pinBuffer = '';
    pinPertama = '';
    $('pin-nama-terpilih').textContent = karyawanTerpilih.nama;
    $('pin-instruksi').textContent = modeBuatPin ? TEKS_BUAT_PIN : 'Masukkan PIN Anda';
    $('pin-error').textContent = '';
    perbaruiDots();
    tampilkanLayar('layar-pin');
  });

  var TEKS_BUAT_PIN = 'Buat PIN 4 angka yang mudah diingat';

  $('btn-pin-kembali').addEventListener('click', function () {
    pinBuffer = '';
    pinPertama = '';
    tampilkanLayar('layar-setup');
  });

  // ---- keypad PIN ----

  function perbaruiDots() {
    var dots = document.querySelectorAll('#pin-dots .dot');
    dots.forEach(function (dot, i) {
      dot.classList.toggle('terisi', i < pinBuffer.length);
    });
  }

  $('keypad').addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;

    if (btn.id === 'btn-pin-hapus') {
      pinBuffer = pinBuffer.slice(0, -1);
      $('pin-error').textContent = '';
      perbaruiDots();
      return;
    }
    var angka = btn.getAttribute('data-angka');
    if (angka === null || pinBuffer.length >= 4) return;
    $('pin-error').textContent = '';
    pinBuffer += angka;
    perbaruiDots();
    if (pinBuffer.length === 4) {
      setTimeout(pinLengkap, 150); // beri waktu dot terakhir terlihat terisi
    }
  });

  function pinLengkap() {
    if (modeBuatPin && !pinPertama) {
      // langkah konfirmasi: minta ketik ulang
      pinPertama = pinBuffer;
      pinBuffer = '';
      $('pin-instruksi').textContent = 'Ketik ulang PIN yang sama';
      perbaruiDots();
      return;
    }
    if (modeBuatPin && pinBuffer !== pinPertama) {
      pinPertama = '';
      pinBuffer = '';
      $('pin-instruksi').textContent = TEKS_BUAT_PIN;
      $('pin-error').textContent = 'PIN tidak sama. Ulangi dari awal.';
      perbaruiDots();
      return;
    }
    kirimLogin(pinBuffer);
  }

  function kirimLogin(pin) {
    tampilkanOverlay('Sebentar ya...');
    apiPost({
      action: 'login',
      id_karyawan: karyawanTerpilih.id_karyawan,
      pin: pin
    })
      .then(function (data) {
        sembunyikanOverlay();
        if (!data.ok) {
          pinBuffer = '';
          pinPertama = '';
          if (modeBuatPin) $('pin-instruksi').textContent = TEKS_BUAT_PIN;
          $('pin-error').textContent = data.error || 'Gagal. Coba lagi.';
          perbaruiDots();
          return;
        }
        var sesi = { id_karyawan: data.id_karyawan, nama: data.nama };
        simpanSesi(sesi);
        riwayatCache = {}; // HP bisa saja berganti pemakai
        daftarPengajuan = null;
        gambarLayarAbsen(sesi);
        cekAbsenHariIni(sesi).then(function () { siapkanLayarLain(sesi); });
      })
      .catch(function () {
        sembunyikanOverlay();
        pinBuffer = '';
        perbaruiDots();
        $('pin-error').textContent = pesanKoneksi();
      });
  }

  // ============ LAYAR ABSEN ============

  function bukaLayarAbsen(sesi) {
    gambarLayarAbsen(sesi);
    cekAbsenHariIni(sesi);
  }

  function gambarLayarAbsen(sesi) {
    gambarKepalaAbsen(sesi);
    pastikanStatusMilik(sesi);
    perbaruiTombolAbsen();
    tampilkanLayar('layar-absen');
  }

  function gambarKepalaAbsen(sesi) {
    $('nama-karyawan').textContent = sesi.nama;
    $('pesan-absen').textContent = '';
    perbaruiJamSekarang();
    setNavAktif('nav-absen');
  }

  function perbaruiJamSekarang() {
    var d = new Date();
    $('jam-sekarang').textContent = pad2(d.getHours()) + '.' + pad2(d.getMinutes());
    $('tanggal-hari-ini').textContent = formatTanggalIndonesia(d);
  }
  setInterval(perbaruiJamSekarang, 5000);

  // Aplikasi sering dibiarkan terbuka semalaman. Begitu dilihat lagi, layar
  // Absen dimuat ulang supaya tidak menampilkan status kemarin.
  document.addEventListener('visibilitychange', function () {
    var sesi = getSesi();
    if (document.visibilityState === 'visible' && sesi && $('layar-absen').classList.contains('aktif')) bukaLayarAbsen(sesi);
  });

  // Status milik orang lain / hari lain dibuang; status yang masih berlaku
  // tetap ditampilkan selagi data baru diambil.
  function pastikanStatusMilik(sesi) {
    var pemilik = sesi.id_karyawan + '|' + tanggalISO(new Date());
    if (statusUntuk === pemilik) return;
    statusUntuk = pemilik;
    statusHariIni = statusKosong();
  }

  // Gambar ulang tombol Masuk & Pulang sesuai statusHariIni. Aturan ini
  // dicerminkan dari validasi di backend (Code.gs handleAbsen) supaya
  // karyawan tidak perlu menekan tombol dulu baru tahu ditolak:
  //  - PULANG baru bisa ditekan setelah MASUK tercatat.
  //  - Pulang lewat tengah malam (masuk_kemarin): Masuk kemarin masih
  //    terbuka → PULANG aktif, MASUK juga tetap aktif.
  //  - Kalau hari ini ada izin (Cuti/Sakit/Izin) yang SUDAH DISETUJUI
  //    (statusHariIni.tidak_hadir terisi), kedua tombol ini dikunci — sama
  //    seperti guard di backend tulisAbsenTidakHadir/handleAbsen.
  //  - Tipe yang sudah tercatat hari ini ditandai selesai (centang) & dikunci.
  function perbaruiTombolAbsen() {
    var s = statusHariIni;
    var izinAktif = !!s.tidak_hadir;

    var masukHariIni = !!s.masuk && !s.masuk_kemarin;

    aturTombol('MASUK', masukHariIni, masukHariIni || izinAktif);
    aturTombol('PULANG', !!s.pulang, !!s.pulang || !s.masuk || (izinAktif && !s.masuk_kemarin));

    isiCatatan('masuk', masukHariIni ? s.masuk : null);
    isiCatatan('pulang', s.masuk_kemarin ? null : s.pulang);

    // Masuk kemarin masih terbuka: biasanya karena lupa absen pulang, jadi
    // Pulang dijadikan tombol kecil dan Masuk tetap yang utama.
    var susulan = !!s.masuk_kemarin && !s.pulang;
    $('btn-absen-pulang').classList.toggle('susulan', susulan);
    $('label-pulang').textContent = susulan ? 'Absen pulang yang kemarin' : 'Absen Pulang';

    var teks = '';
    if (izinAktif) teks = 'Anda ' + (LABEL_IZIN_TAMPIL[s.tidak_hadir] || s.tidak_hadir) + ' hari ini. Sudah disetujui.';
    else if (susulan) teks = 'Kemarin Anda belum absen pulang.';
    else if (s.pulang && !s.masuk_kemarin) teks = 'Selesai untuk hari ini. Sampai jumpa besok!';
    $('status-absen').textContent = teks;
  }

  function isiCatatan(nama, waktu) {
    $('jam-' + nama).textContent = waktu ? jamPendek(waktu) : statusHariIni.tidak_hadir ? '–' : 'Belum';
    $('catatan-' + nama).classList.toggle('terisi', !!waktu);
  }

  function statusKosong() {
    return {
      masuk: null, pulang: null, masuk_kemarin: false,
      tidak_hadir: null
    };
  }

  function aturTombol(tipe, selesai, disabled) {
    var btn = $(ID_TOMBOL[tipe]);
    btn.disabled = disabled;
    btn.classList.toggle('selesai', selesai);
  }

  // Status dihitung server (action=statusAbsen) dgn aturan sesi yang sama
  // dgn handleAbsen — termasuk shift lewat tengah malam yang Masuk-nya kemarin.
  function cekAbsenHariIni(sesi) {
    var tglIni = tanggalISO(new Date());
    pastikanStatusMilik(sesi);
    var nomor = ++nomorStatus;
    return apiGet({ action: 'statusAbsen', id_karyawan: sesi.id_karyawan })
      .then(function (data) {
        // Diabaikan kalau sesi sudah berganti, atau kalau absen baru saja
        // tercatat setelah permintaan ini dikirim (jawabannya sudah basi).
        if (nomor !== nomorStatus || !sesiMasih(sesi)) return;
        if (!data.ok) return;
        var baru = statusKosong();
        Object.keys(baru).forEach(function (k) {
          if (data[k] !== undefined) baru[k] = data[k];
        });
        statusHariIni = baru;
        perbaruiTombolAbsen();
        simpanCacheStatus(sesi.id_karyawan, tglIni, statusHariIni);
      })
      .catch(function () {
        // gagal cek bukan masalah fatal — backend tetap menolak absen ganda,
        // tombol tetap tampil kondisi default sampai berhasil sinkron
      });
  }

  $('btn-refresh-absen').addEventListener('click', function () {
    var sesi = getSesi();
    if (!sesi) return;
    this.classList.add('berputar');
    var btn = this;
    cekAbsenHariIni(sesi);
    setTimeout(function () { btn.classList.remove('berputar'); }, 500);
  });

  // ---- konfirmasi sebelum absen dikirim ----

  var intervalJamKonfirmasi = null;

  function bukaKonfirmasi() {
    var tipe = tipeAbsenAktif;
    var susulan = tipe === 'PULANG' && statusHariIni.masuk_kemarin;
    $('judul-konfirmasi').textContent = susulan ? 'Absen pulang untuk yang kemarin?' : JUDUL_KONFIRMASI[tipe];
    $('kartu-konfirmasi').className = 'lembar lembar-' + tipe.toLowerCase();
    var perbaruiJam = function () {
      var now = new Date();
      $('jam-konfirmasi').textContent =
        pad2(now.getHours()) + '.' + pad2(now.getMinutes());
    };
    perbaruiJam();
    intervalJamKonfirmasi = setInterval(perbaruiJam, 1000);
    $('modal-konfirmasi').classList.remove('tersembunyi');
  }

  function tutupKonfirmasi() {
    clearInterval(intervalJamKonfirmasi);
    $('modal-konfirmasi').classList.add('tersembunyi');
  }

  // Satu listener klik per tombol tipe absen — masing-masing menyimpan
  // tipenya sendiri ke tipeAbsenAktif lalu membuka modal konfirmasi yang sama.
  // Kedua tipe di sini butuh lokasi GPS (beda dgn versi lama yang
  // punya tipe tanpa-lokasi Cuti/Sakit/Izin — sekarang itu di layar Ajukan Izin).
  Object.keys(ID_TOMBOL).forEach(function (tipe) {
    $(ID_TOMBOL[tipe]).addEventListener('click', function () {
      if (this.disabled) return;
      var sesi = getSesi();
      if (!sesi) return mulaiSetup();

      if (!navigator.geolocation) {
        $('pesan-absen').textContent = 'HP ini tidak mendukung GPS.';
        return;
      }
      $('pesan-absen').textContent = '';
      tipeAbsenAktif = tipe;
      cariLokasi(); // dicari selagi karyawan membaca konfirmasi
      bukaKonfirmasi();
    });
  });

  var MAKS_UMUR_LOKASI = 60000;
  var lokasi = null; // { janji, mulai, gagal }

  function cariLokasi() {
    var ini = lokasi = { mulai: Date.now(), gagal: false };
    ini.janji = new Promise(function (resolve, reject) {
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 20000, maximumAge: MAKS_UMUR_LOKASI });
    });
    ini.janji.catch(function () { ini.gagal = true; });
  }

  $('btn-konfirmasi-batal').addEventListener('click', tutupKonfirmasi);

  $('btn-konfirmasi-ya').addEventListener('click', function () {
    tutupKonfirmasi();
    var sesi = getSesi();
    if (!sesi) return mulaiSetup();

    var tipe = tipeAbsenAktif;
    $(ID_TOMBOL[tipe]).disabled = true; // cegah dobel-tap selama proses berjalan

    tampilkanOverlay('Mencari lokasi...');
    // Konfirmasi dibiarkan terbuka lama, atau pencarian awal gagal: cari lagi.
    if (!lokasi || lokasi.gagal || Date.now() - lokasi.mulai > MAKS_UMUR_LOKASI) cariLokasi();
    lokasi.janji.then(
      function (pos) {
        kirimAbsen(sesi, pos.coords.latitude, pos.coords.longitude);
      },
      function (err) {
        sembunyikanOverlay();
        perbaruiTombolAbsen(); // kembalikan status tombol sesuai kondisi asli
        if (err.code === err.PERMISSION_DENIED) {
          $('pesan-absen').textContent =
            'Izin lokasi ditolak. Nyalakan lokasi HP dan izinkan aplikasi ini, lalu coba lagi.';
        } else {
          $('pesan-absen').textContent = 'Lokasi tidak ditemukan. Coba lagi di tempat terbuka.';
        }
      }
    );
  });

  function kirimAbsen(sesi, lat, lng) {
    var tipe = tipeAbsenAktif; // dikunci di awal request, tidak berubah di tengah jalan
    tampilkanOverlay('Mengirim absen...');
    apiPost({
      action: 'absen',
      id_karyawan: sesi.id_karyawan,
      lat: lat,
      lng: lng,
      tipe_absen: tipe
    })
      .then(function (data) {
        sembunyikanOverlay();
        if (!data.ok) {
          perbaruiTombolAbsen(); // kembalikan tombol ke kondisi sesuai statusHariIni asli
          $('pesan-absen').textContent = data.error || 'Gagal. Coba lagi.';
          return;
        }

        nomorStatus++;
        nomorAbsen++;
        // Masuk baru = sesi hari ini; sesi kemarin (kalau ada) tidak
        // ditampilkan lagi. data.tanggal = tanggal sesi (bisa kemarin utk
        // Pulang lewat tengah malam), cache status tetap dikunci ke hari ini.
        if (tipe === 'MASUK') { statusHariIni.masuk_kemarin = false; statusHariIni.pulang = null; }
        statusHariIni[KUNCI_STATUS[tipe]] = data.waktu;
        simpanCacheStatus(sesi.id_karyawan, tanggalISO(new Date()), statusHariIni);

        if (data.sudah_absen) {
          // sudah tercatat sebelumnya — cukup refresh tombol, tanpa layar sukses
          perbaruiTombolAbsen();
          return;
        }

        // Simpan langsung ke cache kalender bulan ini — supaya begitu user
        // pindah ke Riwayat, tanggal hari ini SUDAH berwarna tanpa nunggu fetch
        simpanKeCacheRiwayat(sesi.id_karyawan, {
          tanggal: data.tanggal,
          waktu: data.waktu,
          tipe_absen: tipe,
          status_lokasi: data.status_lokasi
        });

        $('judul-sukses').textContent = JUDUL_SUKSES[tipe];
        $('tanggal-sukses').textContent = formatTanggalIndonesia(new Date());
        $('jam-sukses').textContent = jamPendek(data.waktu);
        $('salam-sukses').textContent = SALAM_SUKSES[tipe];
        $('layar-sukses').className = 'layar layar-sukses layar-sukses-' + tipe.toLowerCase();
        tampilkanLayar('layar-sukses');
      })
      .catch(function () {
        sembunyikanOverlay();
        perbaruiTombolAbsen();
        $('pesan-absen').textContent = pesanKoneksi();
      });
  }

  $('btn-sukses-ok').addEventListener('click', function () {
    perbaruiTombolAbsen(); // tombol sekarang mencerminkan status terbaru (mis. siap absen pulang)
    tampilkanLayar('layar-absen');
  });

  // ============ LAYAR AJUKAN IZIN ============

  // Tiga langkah: jenis → tanggal → alasan & foto.
  var tipeIzinTerpilih = null;
  var tglMulaiIzin = '';
  var jumlahHariIzin = 1;
  var langkahIzin = 1;
  var asalIzin = 'layar-absen'; // layar tempat form dibuka, tujuan tombol kembali
  var PILIHAN_ALASAN = {
    SAKIT: ['Demam', 'Flu dan batuk', 'Sakit perut', 'Periksa ke dokter'],
    IZIN: ['Acara keluarga', 'Mengurus surat', 'Mengantar keluarga', 'Ada keperluan'],
    CUTI: ['Pulang kampung', 'Acara keluarga', 'Istirahat']
  };
  var fotoIzinBase64 = null;
  var fotoIzinMime = 'image/jpeg';
  var fotoSedangDiproses = false;
  var nomorProsesFoto = 0; // hasil proses lama diabaikan kalau foto sudah diganti/dihapus

  function bukaFormIzin(asal) {
    var sesi = getSesi();
    if (!sesi) return mulaiSetup();
    asalIzin = asal;
    resetFormIzin();
    tampilkanLayar('layar-ajukan-izin');
    keLangkahIzin(1);
  }
  $('btn-buka-ajukan-izin').addEventListener('click', function () { bukaFormIzin('layar-absen'); });
  $('btn-ajukan-dari-daftar').addEventListener('click', function () { bukaFormIzin('layar-pengajuan-saya'); });

  function keLangkahIzin(n) {
    langkahIzin = n;
    [1, 2, 3].forEach(function (i) { $('langkah-' + i).classList.toggle('tersembunyi', i !== n); });
    $('teks-langkah').textContent = 'Langkah ' + n + ' dari 3';
    $('kemajuan').querySelectorAll('span').forEach(function (el, i) { el.classList.toggle('lewat', i < n); });
    $('izin-error').textContent = '';
    $('izin-error-tanggal').textContent = '';
    window.scrollTo(0, 0);
  }

  $('btn-kembali-izin').addEventListener('click', function () {
    if (langkahIzin > 1) return keLangkahIzin(langkahIzin - 1);
    var sesi = getSesi();
    if (!sesi) return mulaiSetup();
    if (asalIzin === 'layar-pengajuan-saya') bukaPengajuanSaya(false);
    else bukaLayarAbsen(sesi);
  });

  // ---- langkah 1: jenis ----

  $('langkah-1').addEventListener('click', function (e) {
    var btn = e.target.closest('.pilih-izin');
    if (!btn) return;
    tipeIzinTerpilih = btn.getAttribute('data-izin');
    jumlahHariIzin = Math.min(jumlahHariIzin, maksHariIzin());
    if (tipeIzinTerpilih === 'CUTI') tampilkanInfoKuotaCuti();
    else $('izin-kuota-info').classList.add('tersembunyi');

    var wadah = $('keping-alasan');
    wadah.innerHTML = '';
    PILIHAN_ALASAN[tipeIzinTerpilih].forEach(function (teks) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = teks;
      wadah.appendChild(b);
    });
    gambarTanggalIzin();
    keLangkahIzin(2);
  });

  // Tampilkan sisa kuota cuti karyawan ini saat tipe Cuti dipilih — supaya
  // karyawan tahu jatahnya SEBELUM kirim pengajuan, bukan baru tahu setelah
  // ditolak Owner.
  function tampilkanInfoKuotaCuti() {
    var sesi = getSesi();
    if (!sesi) return;
    var info = $('izin-kuota-info');
    info.textContent = 'Mengecek sisa jatah cuti...';
    info.classList.remove('tersembunyi');
    apiGet({ action: 'getKuotaCutiSaya', id_karyawan: sesi.id_karyawan })
      .then(function (data) {
        if (tipeIzinTerpilih !== 'CUTI') return; // user sudah ganti pilihan sebelum respons datang
        if (!data.ok) {
          info.classList.add('tersembunyi');
          return;
        }
        info.textContent = 'Sisa jatah cuti Anda tahun ini: ' + data.sisa + ' dari ' + data.kuota + ' hari.';
      })
      .catch(function () {
        info.classList.add('tersembunyi');
      });
  }

  // ---- langkah 2: tanggal & jumlah hari ----

  function maksHariIzin() { return tipeIzinTerpilih === 'CUTI' ? 2 : 14; }
  function tglSelesaiIzin() { return tambahHari(tglMulaiIzin, jumlahHariIzin - 1); }

  function gambarTanggalIzin() {
    var hariIni = tanggalISO(new Date());
    var besok = tambahHari(hariIni, 1);
    [['btn-tgl-hari-ini', hariIni], ['btn-tgl-besok', besok]].forEach(function (x) {
      $(x[0]).classList.toggle('dipilih', tglMulaiIzin === x[1]);
      $(x[0]).setAttribute('aria-pressed', String(tglMulaiIzin === x[1]));
      $(x[0]).querySelector('small').textContent = tanggalPendek(x[1]).replace(/ \d{4}$/, '');
    });
    $('izin-tanggal-mulai').value = tglMulaiIzin;
    $('izin-hari').textContent = jumlahHariIzin + ' hari';
    $('btn-hari-kurang').disabled = jumlahHariIzin <= 1;
    $('btn-hari-tambah').disabled = jumlahHariIzin >= maksHariIzin();
    var teks = tglMulaiIzin ? rentangTampil(tglMulaiIzin, tglSelesaiIzin()) : '';
    $('ringkas-tanggal').textContent = teks;
    $('ringkas-izin').textContent = teks ? LABEL_IZIN_TAMPIL[tipeIzinTerpilih] + ' ' + jumlahHariIzin + ' hari: ' + teks : '';
  }

  function pilihTanggalIzin(iso) {
    tglMulaiIzin = iso;
    $('izin-error-tanggal').textContent = '';
    gambarTanggalIzin();
  }
  $('btn-tgl-hari-ini').addEventListener('click', function () { pilihTanggalIzin(tanggalISO(new Date())); });
  $('btn-tgl-besok').addEventListener('click', function () { pilihTanggalIzin(tambahHari(tanggalISO(new Date()), 1)); });
  $('izin-tanggal-mulai').addEventListener('change', function () { pilihTanggalIzin(this.value); });

  function ubahHariIzin(n) {
    jumlahHariIzin = Math.max(1, Math.min(maksHariIzin(), jumlahHariIzin + n));
    gambarTanggalIzin();
  }
  $('btn-hari-kurang').addEventListener('click', function () { ubahHariIzin(-1); });
  $('btn-hari-tambah').addEventListener('click', function () { ubahHariIzin(1); });

  $('btn-lanjut-izin').addEventListener('click', function () {
    if (!tglMulaiIzin) {
      $('izin-error-tanggal').textContent = 'Pilih tanggalnya dulu.';
      return;
    }
    keLangkahIzin(3);
  });

  // ---- langkah 3: alasan & foto ----

  $('keping-alasan').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    $('izin-alasan').value = b.textContent;
    $('izin-error').textContent = '';
  });

  $('btn-pilih-foto').addEventListener('click', function () {
    $('input-foto-izin').click();
  });

  // Input foto TIDAK lagi punya atribut capture="environment" (lihat
  // index.html) — supaya browser menawarkan pilihan "Kamera" ATAU "Galeri",
  // bukan langsung buka kamera. Logika resize di bawah sama saja utk kedua
  // sumber (file dari galeri diproses persis seperti foto kamera).
  $('input-foto-izin').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    kosongkanFoto();
    $('izin-error').textContent = '';
    var nomor = nomorProsesFoto;
    fotoSedangDiproses = true;
    siapkanFoto(file)
      .then(function (hasil) {
        if (nomor !== nomorProsesFoto) return;
        fotoSedangDiproses = false;
        fotoIzinBase64 = hasil.base64;
        fotoIzinMime = hasil.mime;
        if (hasil.asli) {
          $('foto-info').classList.remove('tersembunyi');
        } else {
          $('preview-foto-izin').src = 'data:' + hasil.mime + ';base64,' + hasil.base64;
          $('preview-foto-izin').classList.remove('tersembunyi');
        }
        $('btn-pilih-foto').classList.add('tersembunyi');
        $('btn-hapus-foto').classList.remove('tersembunyi');
      })
      .catch(function () {
        if (nomor !== nomorProsesFoto) return;
        kosongkanFoto();
        $('izin-error').textContent = 'Foto ini tidak bisa dibuka. Buka fotonya di HP, screenshot, lalu pilih hasil screenshot-nya.';
      });
  });

  $('btn-hapus-foto').addEventListener('click', kosongkanFoto);

  // Nilai input ikut dikosongkan supaya memilih file yang SAMA lagi tetap
  // memicu event 'change'.
  function kosongkanFoto() {
    nomorProsesFoto++;
    fotoSedangDiproses = false;
    fotoIzinBase64 = null;
    $('input-foto-izin').value = '';
    $('btn-pilih-foto').classList.remove('tersembunyi');
    $('preview-foto-izin').classList.add('tersembunyi');
    $('foto-info').classList.add('tersembunyi');
    $('btn-hapus-foto').classList.add('tersembunyi');
  }

  // Resize gambar di browser sebelum dikirim (maks ~1000px sisi terpanjang,
  // kualitas JPEG 0.7) — supaya upload cepat & hemat storage Drive, tanpa
  // perlu library eksternal.
  // Kalau browser tidak bisa membuka fotonya (mis. HEIC dari kamera HP, yang
  // tidak didukung Chrome Android), file ASLI dikirim apa adanya.
  var MAKS_FOTO_ASLI = 10 * 1024 * 1024;

  function siapkanFoto(file) {
    return bacaDataUrl(file).then(function (dataUrl) {
      return resizeGambar(dataUrl, 1000).catch(function () {
        var base64 = dataUrl.split(',')[1] || '';
        var mime = mimeDariIsi(base64);
        if (!mime || file.size > MAKS_FOTO_ASLI) throw new Error('Foto tidak didukung');
        return { base64: base64, mime: mime, asli: true };
      });
    });
  }

  function bacaDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = reject;
      reader.onload = function () { resolve(reader.result); };
      reader.readAsDataURL(file);
    });
  }

  // Kenali jenis foto dari byte awalnya (file.type sering kosong utk HEIC).
  // Selain foto -> '' supaya file rusak/bukan gambar tidak ikut terkirim.
  function mimeDariIsi(base64) {
    var awal = atob(base64.slice(0, 16)); // 12 byte pertama
    if (awal.slice(0, 3) === '\xFF\xD8\xFF') return 'image/jpeg';
    if (awal.slice(4, 8) === 'ftyp') {
      var merek = awal.slice(8, 12);
      if (/^(heic|heix|heim|heis|hevc|hevx)$/.test(merek)) return 'image/heic';
      if (/^(mif1|msf1)$/.test(merek)) return 'image/heif';
      if (merek === 'avif') return 'image/avif';
    }
    return '';
  }

  function resizeGambar(dataUrlAsli, maxDim) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onerror = reject;
      img.onload = function () {
        try {
          var w = img.width, h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
            else { w = Math.round((w * maxDim) / h); h = maxDim; }
          }
          var canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          var dataUrl = canvas.toDataURL('image/jpeg', 0.7);
          resolve({ base64: dataUrl.split(',')[1], mime: 'image/jpeg' });
        } catch (err) {
          reject(err);
        }
      };
      img.src = dataUrlAsli;
    });
  }

  function resetFormIzin() {
    tipeIzinTerpilih = null;
    tglMulaiIzin = '';
    jumlahHariIzin = 1;
    $('izin-alasan').value = '';
    kosongkanFoto();
  }

  $('btn-kirim-izin').addEventListener('click', function () {
    var sesi = getSesi();
    if (!sesi) return mulaiSetup();
    $('izin-error').textContent = '';
    if (!tipeIzinTerpilih || !tglMulaiIzin) return keLangkahIzin(tipeIzinTerpilih ? 2 : 1);
    var alasan = $('izin-alasan').value.trim();
    if (!alasan) {
      $('izin-error').textContent = 'Pilih atau tulis alasannya dulu.';
      return;
    }
    // Tanpa ini, pengajuan bisa terkirim TANPA foto kalau tombol ditekan cepat.
    if (fotoSedangDiproses) {
      $('izin-error').textContent = 'Foto masih diproses. Tunggu sebentar, lalu tekan kirim lagi.';
      return;
    }

    var body = {
      action: 'ajukanIzin',
      id_karyawan: sesi.id_karyawan,
      tipe_izin: tipeIzinTerpilih,
      tanggal_mulai: tglMulaiIzin,
      tanggal_selesai: tglSelesaiIzin(),
      alasan: alasan
    };
    if (fotoIzinBase64) {
      body.lampiran_base64 = fotoIzinBase64;
      body.lampiran_mime = fotoIzinMime;
      body.lampiran_nama = sesi.id_karyawan + '-' + tglMulaiIzin;
    }

    tampilkanOverlay('Mengirim pengajuan...');
    apiPost(body)
      .then(function (data) {
        sembunyikanOverlay();
        if (!data.ok) {
          $('izin-error').textContent = data.error || 'Gagal mengirim. Coba lagi.';
          return;
        }
        // Langsung tampil di daftar, tanpa menunggu data dari server.
        nomorPengajuan++;
        if (daftarPengajuan) {
          daftarPengajuan = [{
            tipe_izin: body.tipe_izin, tanggal_mulai: body.tanggal_mulai, tanggal_selesai: body.tanggal_selesai,
            jumlah_hari: jumlahHariIzin, alasan: alasan, status: 'PENDING'
          }].concat(daftarPengajuan);
        }
        bukaPengajuanSaya(true);
      })
      .catch(function () {
        sembunyikanOverlay();
        $('izin-error').textContent = pesanKoneksi();
      });
  });

  // ============ LAYAR PENGAJUAN SAYA ============

  function bukaPengajuanSaya(pesanSukses) {
    setNavAktif('nav-pengajuan');
    tampilkanLayar('layar-pengajuan-saya');
    $('pengajuan-pesan').textContent = pesanSukses ? 'Berhasil dikirim. Tunggu persetujuan, ya.' : '';
    muatPengajuanSaya();
  }

  function muatPengajuanSaya() {
    var sesi = getSesi();
    if (!sesi) return;
    if (daftarPengajuan) gambarPengajuan();
    else $('daftar-pengajuan-saya').innerHTML = '<p class="kosong-pesan">Memuat...</p>';
    ambilPengajuan(sesi).catch(function () {
      if (daftarPengajuan) return;
      $('daftar-pengajuan-saya').innerHTML = '';
      $('pengajuan-pesan').textContent = pesanKoneksi();
    });
  }

  function ambilPengajuan(sesi) {
    var nomor = ++nomorPengajuan;
    return apiGet({ action: 'getPengajuanSaya', id_karyawan: sesi.id_karyawan }).then(function (data) {
      if (!data.ok) throw new Error(data.error);
      if (nomor !== nomorPengajuan || !sesiMasih(sesi)) return;
      daftarPengajuan = data.pengajuan;
      gambarPengajuan();
    });
  }

  function gambarPengajuan() {
    var wadah = $('daftar-pengajuan-saya');
    wadah.innerHTML = '';
    $('pengajuan-kosong').classList.toggle('tersembunyi', daftarPengajuan.length > 0);
    daftarPengajuan.forEach(function (p) {
      var kartu = document.createElement('div');
      kartu.className = 'kartu-pengajuan status-' + p.status.toLowerCase();
      var rentang = rentangTampil(p.tanggal_mulai, p.tanggal_selesai);
      kartu.innerHTML =
        '<div class="kartu-pengajuan-atas">' +
          '<span class="label-tipe-izin">' + escapeHtml(LABEL_IZIN_TAMPIL[p.tipe_izin] || p.tipe_izin) + '</span>' +
          '<span class="badge badge-' + p.status.toLowerCase() + '">' + escapeHtml(LABEL_STATUS_TAMPIL[p.status] || p.status) + '</span>' +
        '</div>' +
        '<p class="kartu-pengajuan-tanggal">' + escapeHtml(rentang) + ' (' + p.jumlah_hari + ' hari)</p>' +
        '<p class="kartu-pengajuan-alasan">' + escapeHtml(p.alasan) + '</p>';
      wadah.appendChild(kartu);
    });
  }

  $('nav-pengajuan').addEventListener('click', function () {
    bukaPengajuanSaya(false);
  });

  // ============ LAYAR KALENDER / RIWAYAT ============

  var tanggalDipilih = ''; // tanggal yang detailnya ditampilkan

  function bukaRiwayat() {
    tanggalDipilih = tanggalISO(new Date());
    setNavAktif('nav-riwayat');
    tampilkanLayar('layar-riwayat');
    renderKalender();
  }

  function renderKalender() {
    var sesi = getSesi();
    if (!sesi) return;

    var tahun = bulanKalender.getFullYear();
    var bulanIdx = bulanKalender.getMonth();
    $('label-bulan').textContent = NAMA_BULAN[bulanIdx] + ' ' + tahun;
    $('riwayat-error').textContent = '';

    // gambar grid dulu (tanpa data), lalu tandai warna setelah data datang
    var grid = $('kalender-grid');
    grid.innerHTML = '';
    var hariPertama = new Date(tahun, bulanIdx, 1);
    var jumlahHari = new Date(tahun, bulanIdx + 1, 0).getDate();
    // geser supaya minggu mulai Senin (getDay(): 0=Minggu)
    var offset = (hariPertama.getDay() + 6) % 7;

    for (var i = 0; i < offset; i++) {
      var kosong = document.createElement('div');
      kosong.className = 'sel-tanggal kosong';
      grid.appendChild(kosong);
    }
    var tglHariIni = tanggalISO(new Date());
    for (var t = 1; t <= jumlahHari; t++) {
      var sel = document.createElement('button');
      sel.className = 'sel-tanggal';
      sel.textContent = t;
      var iso = tahun + '-' + pad2(bulanIdx + 1) + '-' + pad2(t);
      sel.setAttribute('data-tanggal', iso);
      if (iso === tglHariIni) sel.classList.add('hari-ini');
      grid.appendChild(sel);
    }

    var bulanParam = tahun + '-' + pad2(bulanIdx + 1);
    gambarRingkasanBulan();

    // Tampilkan dari cache DULU (instan, tanpa nunggu network) kalau ada —
    // ini yang menghilangkan jeda ~3 detik saat pindah dari layar Absen ke
    // Riwayat. Data server tetap diambil di belakang layar untuk sinkronisasi
    // (misal ada absen dari device lain, atau input manual admin di Sheet).
    if (riwayatCache[bulanParam]) {
      tandaiHadirDiGrid(riwayatCache[bulanParam]);
      gambarRingkasanBulan();
    }

    ambilRiwayat(sesi, bulanParam)
      .then(function () {
        // Bulan yang ditampilkan bisa saja sudah berganti selagi fetch
        // berjalan (user keburu pencet panah bulan) — jangan timpa grid
        // yang salah.
        var bulanSekarangDitampilkan =
          bulanKalender.getFullYear() + '-' + pad2(bulanKalender.getMonth() + 1);
        if (bulanParam === bulanSekarangDitampilkan) {
          tandaiHadirDiGrid(riwayatCache[bulanParam] || []);
          gambarRingkasanBulan();
        }
      })
      .catch(function () {
        // Kalau sudah ada data dari cache, kegagalan network tidak perlu
        // ditampilkan sebagai error — kalender tetap kelihatan benar.
        if (!riwayatCache[bulanParam]) {
          $('riwayat-error').textContent = pesanKoneksi();
        }
      });
  }

  function ambilRiwayat(sesi, bulan) {
    var nomor = nomorAbsen;
    return apiGet({ action: 'riwayat', id_karyawan: sesi.id_karyawan, bulan: bulan }).then(function (data) {
      if (!data.ok) throw new Error(data.error);
      if (nomor === nomorAbsen && sesiMasih(sesi)) riwayatCache[bulan] = data.records;
    });
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  // Urutan prioritas warna kalau satu hari punya lebih dari satu record.
  // Izin (Cuti/Sakit/Izin — semuanya dari Pengajuan yang disetujui) tak
  // pernah bercampur dengan MASUK/PULANG di hari yang sama (dijamin
  // saling eksklusif oleh backend). MASUK+PULANG di hari yang sama tetap
  // mungkin (PULANG "menang" karena artinya hari itu lengkap).
  var PRIORITAS_TIPE = ['CUTI', 'SAKIT', 'IZIN', 'PULANG', 'MASUK'];
  var KELAS_HADIR_SEMUA = ['hadir-masuk', 'hadir-pulang', 'hadir-cuti', 'hadir-sakit', 'hadir-izin'];

  // Tandai tanggal di grid kalender dengan warna sesuai tipe absen dominan
  // hari itu — dipakai baik oleh cache lokal maupun data segar dari server,
  // supaya keduanya konsisten.
  function tandaiHadirDiGrid(records) {
    var grid = $('kalender-grid');
    var perTanggal = {};
    records.forEach(function (r) {
      if (!perTanggal[r.tanggal]) perTanggal[r.tanggal] = {};
      perTanggal[r.tanggal][r.tipe_absen] = true;
    });
    Object.keys(perTanggal).forEach(function (tgl) {
      var sel = grid.querySelector('[data-tanggal="' + tgl + '"]');
      if (!sel) return;
      var tipeDominan = PRIORITAS_TIPE.filter(function (t) {
        return perTanggal[tgl][t];
      })[0];
      if (!tipeDominan) return;
      sel.classList.remove.apply(sel.classList, KELAS_HADIR_SEMUA);
      sel.classList.add('hadir-' + tipeDominan.toLowerCase());
    });
  }

  // Angka di atas kalender + keterangan tanggal yang sedang dipilih.
  function gambarRingkasanBulan() {
    var bulan = tanggalISO(bulanKalender).substring(0, 7);
    var records = riwayatCache[bulan] || [];
    function jumlah(tipe) {
      var unik = {};
      records.forEach(function (r) { if (tipe.indexOf(r.tipe_absen) !== -1) unik[r.tanggal] = true; });
      return Object.keys(unik).length;
    }
    $('hitung-masuk').textContent = jumlah(['MASUK']);
    $('hitung-izin').textContent = jumlah(['IZIN', 'SAKIT']);
    $('hitung-cuti').textContent = jumlah(['CUTI']);

    $('kalender-grid').querySelectorAll('.sel-tanggal').forEach(function (el) {
      el.classList.toggle('dipilih', el.getAttribute('data-tanggal') === tanggalDipilih);
    });
    var tampil = tanggalDipilih.substring(0, 7) === bulan;
    $('detail-tanggal').textContent = tampil ? formatTanggalIndonesia(dariISO(tanggalDipilih)) : NAMA_BULAN[bulanKalender.getMonth()];
    var isi = records
      .filter(function (r) { return r.tanggal === tanggalDipilih; })
      .map(function (r) { return LABEL_IZIN_TAMPIL[r.tipe_absen] || (r.tipe_absen === 'MASUK' ? 'Masuk ' : 'Pulang ') + jamPendek(r.waktu); });
    $('detail-isi').textContent = !tampil ? 'Ketuk tanggal untuk melihat jamnya' : isi.length ? isi.join(', ') : 'Tidak ada catatan';
  }

  $('kalender-grid').addEventListener('click', function (e) {
    var sel = e.target.closest('[data-tanggal]');
    if (!sel) return;
    tanggalDipilih = sel.getAttribute('data-tanggal');
    gambarRingkasanBulan();
  });

  function simpanKeCacheRiwayat(idKaryawan, record) {
    var bulan = record.tanggal.substring(0, 7);
    var arr = riwayatCache[bulan] || [];
    var sudahAda = arr.some(function (r) {
      return r.tanggal === record.tanggal && r.tipe_absen === record.tipe_absen;
    });
    if (!sudahAda) arr.push(record);
    riwayatCache[bulan] = arr;
    // Kalau kalender bulan ini sedang tampil di layar, langsung tandai juga
    if ($('layar-riwayat').classList.contains('aktif') && bulan === tanggalISO(bulanKalender).substring(0, 7)) {
      tandaiHadirDiGrid([record]);
    }
  }

  $('btn-bulan-prev').addEventListener('click', function () {
    bulanKalender = new Date(bulanKalender.getFullYear(), bulanKalender.getMonth() - 1, 1);
    renderKalender();
  });

  $('btn-bulan-next').addEventListener('click', function () {
    bulanKalender = new Date(bulanKalender.getFullYear(), bulanKalender.getMonth() + 1, 1);
    renderKalender();
  });

  // ============ NAV BAWAH ============

  function setNavAktif(idNav) {
    document.querySelectorAll('.nav-item').forEach(function (el) {
      el.classList.toggle('aktif', el.id === idNav);
    });
  }

  $('nav-absen').addEventListener('click', function () {
    var sesi = getSesi();
    if (sesi) bukaLayarAbsen(sesi);
  });

  $('nav-riwayat').addEventListener('click', function () {
    bulanKalender = new Date();
    bukaRiwayat();
  });

  // ============ SERVICE WORKER ============

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {
        // gagal daftar SW tidak menghalangi pemakaian app
      });
    });
  }

  // Cubit-zoom di Safari iPhone (touch-action di dasar.css menangani sisanya).
  document.addEventListener('gesturestart', function (e) { e.preventDefault(); });

  mulai();
})();
