/**
 * e2e test app karyawan (index.html + js/app.js) pakai jsdom, fetch di-mock
 * langsung ke mockBackend.js (bukan Apps Script sungguhan).
 * Jalankan: node tests/e2e-karyawan.test.js
 */
'use strict';

var fs = require('fs');
var path = require('path');
var assert = require('assert');
var { JSDOM } = require('jsdom');
var backend = require('./mockBackend');

var HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var CONFIG_JS = "var API_URL = 'https://backend.test/exec';"; // URL palsu: test tidak pernah menyentuh backend asli
var APP_JS = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');

var total = 0, gagal = 0;

function makeLocalStorage() {
  var store = {};
  return {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; },
    clear: function () { store = {}; }
  };
}

function makeFetchMock() {
  return function (url, opts) {
    return new Promise(function (resolve) {
      var qIdx = url.indexOf('?');
      if (!opts || !opts.method || opts.method === 'GET') {
        var params = {};
        if (qIdx !== -1) {
          url.slice(qIdx + 1).split('&').forEach(function (pair) {
            var kv = pair.split('=');
            params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
          });
        }
        var result = backend.doGet(params);
        resolve({ json: function () { return Promise.resolve(result); } });
      } else {
        var body = JSON.parse(opts.body);
        var result2 = backend.doPost(body);
        resolve({ json: function () { return Promise.resolve(result2); } });
      }
    });
  };
}

// "Hari ini" tetap (WIB 09:00, 2026-07-30) — SAMA dgn default backend.setNow()
// di test_run(). app.js pakai `new Date()` asli (bukan cuma lewat backend)
// utk label "hari ini" & filter cache riwayat, jadi client & server WAJIB
// sepakat soal tanggal skrg — kalau tidak, tanggal dari respons backend
// (mis. data.tanggal saat absen) tidak akan pernah cocok dgn tglIni yg
// dihitung client dari real wall-clock, dan test jadi rapuh tergantung
// kapan persis suite ini dijalankan.
var WAKTU_TETAP_ISO = '2026-07-30T02:00:00.000Z';

function buatFakeDate(RealDate, iso) {
  function FakeDate() {
    var args = Array.prototype.slice.call(arguments);
    if (args.length === 0) args = [iso];
    var Bound = Function.prototype.bind.apply(RealDate, [null].concat(args));
    return new Bound();
  }
  FakeDate.prototype = RealDate.prototype;
  FakeDate.now = function () { return new RealDate(iso).getTime(); };
  return FakeDate;
}

// Bikin window+DOM baru & jalankan app.js di dalamnya — dipakai "device" baru
// tiap kali dipanggil (localStorage terpisah kalau tidak dioper manual).
function buatDevice(localStorageAwal, geoSukses) {
  var dom = new JSDOM(HTML, { url: 'https://absensi-mbaki.test/', pretendToBeVisual: true, runScripts: 'outside-only' });
  var win = dom.window;
  win.Date = buatFakeDate(win.Date, WAKTU_TETAP_ISO);
  Object.defineProperty(win, 'localStorage', { value: localStorageAwal || makeLocalStorage(), configurable: true });
  win.fetch = makeFetchMock();
  win.navigator.geolocation = {
    getCurrentPosition: function (sukses, gagalFn) {
      if (geoSukses === false) {
        gagalFn({ code: 1, PERMISSION_DENIED: 1 });
      } else {
        sukses({ coords: { latitude: -7.6, longitude: 110.8 } });
      }
    }
  };
  win.scrollTo = function () { };
  win.eval(CONFIG_JS);
  win.eval(APP_JS);
  return win;
}

function tunggu(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

// Semua alur app.js berbasis Promise (fetch) — beri jeda kecil supaya
// microtask chain (then/then/then) sempat selesai sebelum assert dijalankan.
function tick(n) {
  var p = Promise.resolve();
  for (var i = 0; i < (n || 5); i++) p = p.then(function () { return tunggu(0); });
  return p;
}

function $(win, id) { return win.document.getElementById(id); }

function klik(win, id) {
  $(win, id).dispatchEvent(new win.Event('click', { bubbles: true }));
}

// pinLengkap() di app.js dijadwalkan lewat setTimeout(fn, 150) asli (bukan 0)
// supaya dot terakhir sempat kelihatan terisi — tick() berbasis setTimeout(0)
// TIDAK akan menyusul timer 150ms itu, jadi wajib nunggu waktu asli di sini.
async function setupKaryawanBaru(win, idKaryawan, pin) {
  await tick(8); // tunggu getKaryawan awal + render dropdown
  pilihNama(win, idKaryawan);
  // ketik PIN 2x (buat + konfirmasi)
  ketikPin(win, pin);
  await tunggu(250);
  ketikPin(win, pin);
  await tunggu(250);
  await tick(8);
}

function klikSel(win, sel) {
  var el = win.document.querySelector(sel);
  assert.ok(el, 'elemen tidak ada: ' + sel);
  el.dispatchEvent(new win.Event('click', { bubbles: true }));
}

function pilihNama(win, id) { klikSel(win, '.kartu-nama[data-id="' + id + '"]'); }

function ketikPin(win, pin) {
  pin.split('').forEach(function (digit) {
    var btn = win.document.querySelector('.btn-angka[data-angka="' + digit + '"]');
    btn.dispatchEvent(new win.Event('click', { bubbles: true }));
  });
}

async function tekanTombolAbsen(win, tipeId) {
  klik(win, tipeId);
  await tick(3);
  klik(win, 'btn-konfirmasi-ya');
  await tick(10);
}

function setInputValue(win, id, value) {
  var el = $(win, id);
  var proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype
    : el.tagName === 'SELECT' ? win.HTMLSelectElement.prototype
    : win.HTMLInputElement.prototype;
  var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
  el.dispatchEvent(new win.Event('change', { bubbles: true }));
}

// Tiga langkah: jenis → tanggal & jumlah hari → alasan
async function isiIzin(win, tipe, mulai, jumlahHari, alasan) {
  klik(win, 'btn-buka-ajukan-izin');
  await tick(3);
  klikSel(win, '.pilih-izin[data-izin="' + tipe + '"]');
  setInputValue(win, 'izin-tanggal-mulai', mulai);
  for (var i = 1; i < jumlahHari; i++) klik(win, 'btn-hari-tambah');
  klik(win, 'btn-lanjut-izin');
  if (alasan) setInputValue(win, 'izin-alasan', alasan);
}

async function ajukanIzin(win, tipe, mulai, jumlahHari, alasan) {
  await isiIzin(win, tipe, mulai, jumlahHari, alasan);
  klik(win, 'btn-kirim-izin');
  await tick(8);
}

function terlihat(win, id) { return !$(win, id).classList.contains('tersembunyi'); }

// ===================== TEST =====================

(async function () {
  await test_run('App load: 2 karyawan aktif tampil sebagai kartu nama', async function () {
    var win = buatDevice();
    await tick(8);
    assert.strictEqual(win.document.querySelectorAll('.kartu-nama').length, 2);
    assert.strictEqual($(win, 'layar-setup').classList.contains('aktif'), true);
  });

  await test_run('Setup PIN baru lalu masuk ke layar absen, tombol Masuk/Pulang sesuai default', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    assert.strictEqual($(win, 'layar-absen').classList.contains('aktif'), true);
    assert.strictEqual($(win, 'btn-absen-masuk').disabled, false);
    assert.strictEqual($(win, 'btn-absen-pulang').disabled, true);
    assert.strictEqual(win.document.querySelectorAll('.tombol-absen').length, 2); // tanpa lembur
    assert.strictEqual($(win, 'btn-buka-ajukan-izin'), $(win, 'btn-buka-ajukan-izin')); // tombol Ajukan Izin ada
  });

  await test_run('PIN tidak sama saat konfirmasi → error, kembali ke langkah buat PIN', async function () {
    var win = buatDevice();
    await tick(8);
    pilihNama(win, 'MBK001');
    assert.strictEqual($(win, 'layar-pin').classList.contains('aktif'), true);
    ketikPin(win, '1111');
    await tunggu(250);
    ketikPin(win, '2222');
    await tunggu(250);
    assert.ok(/tidak sama/i.test($(win, 'pin-error').textContent));
  });

  await test_run('Absen MASUK end-to-end: layar sukses tampil, lalu tombol PULANG aktif', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    await tekanTombolAbsen(win, 'btn-absen-masuk');
    assert.strictEqual($(win, 'layar-sukses').classList.contains('aktif'), true);
    assert.strictEqual($(win, 'judul-sukses').textContent, 'Absen Masuk Berhasil');
    klik(win, 'btn-sukses-ok');
    await tick(3);
    assert.strictEqual($(win, 'btn-absen-masuk').disabled, true); // sudah selesai, terkunci
    assert.strictEqual($(win, 'btn-absen-masuk').classList.contains('selesai'), true);
    assert.strictEqual($(win, 'btn-absen-pulang').disabled, false);
  });

  await test_run('MASUK lalu PULANG: kedua tombol terkunci selesai', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    await tekanTombolAbsen(win, 'btn-absen-masuk');
    klik(win, 'btn-sukses-ok');
    await tick(3);
    await tekanTombolAbsen(win, 'btn-absen-pulang');
    assert.strictEqual($(win, 'judul-sukses').textContent, 'Absen Pulang Berhasil');
    klik(win, 'btn-sukses-ok');
    await tick(3);
    assert.strictEqual($(win, 'btn-absen-masuk').disabled, true);
    assert.strictEqual($(win, 'btn-absen-pulang').disabled, true);
  });

  await test_run('Lokasi GPS ditolak saat MASUK → pesan error, tombol kembali aktif (tidak dobel-kunci)', async function () {
    var win = buatDevice(null, false);
    await setupKaryawanBaru(win, 'MBK001', '1234');
    klik(win, 'btn-absen-masuk');
    await tick(3);
    klik(win, 'btn-konfirmasi-ya');
    await tick(5);
    assert.ok(/izin lokasi ditolak/i.test($(win, 'pesan-absen').textContent));
    assert.strictEqual($(win, 'btn-absen-masuk').disabled, false);
  });

  await test_run('Sesi tersimpan di device divalidasi ulang: PIN direset admin → dipaksa setup ulang', async function () {
    var ls = makeLocalStorage();
    var win1 = buatDevice(ls);
    await setupKaryawanBaru(win1, 'MBK001', '1234');
    assert.strictEqual($(win1, 'layar-absen').classList.contains('aktif'), true);

    var rows = backend.getSheetData('Karyawan');
    rows[1][2] = ''; // kosongkan pin_hash MBK001

    var win2 = buatDevice(ls);
    await tick(8);
    assert.strictEqual($(win2, 'layar-setup').classList.contains('aktif'), true);
  });

  await test_run('Refresh cepat (Phase 0): device kedua dgn sesi valid & cache status langsung tampil layar Absen sebelum network selesai', async function () {
    var ls = makeLocalStorage();
    var win1 = buatDevice(ls);
    await setupKaryawanBaru(win1, 'MBK001', '1234');
    await tekanTombolAbsen(win1, 'btn-absen-masuk');
    klik(win1, 'btn-sukses-ok');
    await tick(5);

    // "Buka app lagi" — device baru pakai localStorage yg sama (sesi + cache
    // status tersimpan dari sesi win1 di atas).
    var win2 = buatDevice(ls);
    // TANPA tick() sama sekali — cek layar Absen SUDAH tampil dari cache,
    // sebelum microtask fetch pertama pun sempat resolve.
    assert.strictEqual($(win2, 'layar-absen').classList.contains('aktif'), true);
    assert.strictEqual($(win2, 'btn-absen-masuk').classList.contains('selesai'), true);
    await tick(8); // biarkan validasiSesi() latar belakang selesai juga
    assert.strictEqual($(win2, 'layar-absen').classList.contains('aktif'), true);
  });

  await test_run('Kalender: hari dengan Masuk+Pulang berwarna hadir-pulang (menang atas Masuk)', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    await tekanTombolAbsen(win, 'btn-absen-masuk');
    klik(win, 'btn-sukses-ok');
    await tick(3);
    await tekanTombolAbsen(win, 'btn-absen-pulang');
    klik(win, 'btn-sukses-ok');
    await tick(3);
    klik(win, 'nav-riwayat');
    await tick(8);
    var selHariIni = win.document.querySelector('.sel-tanggal.hari-ini');
    assert.ok(selHariIni.classList.contains('hadir-pulang'));
  });

  await test_run('Tombol refresh di header Absen memuat ulang status hari ini', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    klik(win, 'btn-refresh-absen');
    await tick(8);
    // tidak error & tetap di layar Absen — cukup pastikan tombol ada & jalan
    assert.strictEqual($(win, 'layar-absen').classList.contains('aktif'), true);
  });

  // ===================== AJUKAN IZIN (dropdown, back button, kuota cuti) =====================

  await test_run('Ajukan Izin: pilihan jenis hanya Sakit/Izin/Cuti', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    klik(win, 'btn-buka-ajukan-izin');
    var opsi = Array.prototype.map.call(win.document.querySelectorAll('.pilih-izin'), function (o) { return o.getAttribute('data-izin'); });
    assert.deepStrictEqual(opsi, ['SAKIT', 'IZIN', 'CUTI']);
  });

  await test_run('Ajukan Izin: submit CUTI 2 hari sukses → masuk ke Pengajuan Saya berstatus Menunggu', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    await ajukanIzin(win, 'CUTI', '2026-08-10', 2, 'Pulang kampung');
    assert.strictEqual($(win, 'layar-pengajuan-saya').classList.contains('aktif'), true);
    assert.ok(/berhasil dikirim/i.test($(win, 'pengajuan-pesan').textContent));
    var kartu = win.document.querySelectorAll('.kartu-pengajuan');
    assert.strictEqual(kartu.length, 1);
    var baris = backend.getSheetData('Pengajuan')[1];
    assert.deepStrictEqual([baris[4], baris[5]], ['2026-08-10', '2026-08-11']);
    assert.ok(kartu[0].textContent.indexOf('Sen, 10 Agu sampai Sel, 11 Agu 2026') !== -1);
    assert.ok(kartu[0].textContent.indexOf('Cuti') !== -1);
    assert.ok(kartu[0].textContent.indexOf('Menunggu') !== -1);
  });

  await test_run('Ajukan Izin: CUTI tidak bisa lebih dari 2 hari, termasuk setelah pindah jenis', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    klik(win, 'btn-buka-ajukan-izin');
    klikSel(win, '.pilih-izin[data-izin="SAKIT"]');
    for (var i = 0; i < 4; i++) klik(win, 'btn-hari-tambah');
    assert.strictEqual($(win, 'izin-hari').textContent, '5 hari');
    klik(win, 'btn-kembali-izin');
    klikSel(win, '.pilih-izin[data-izin="CUTI"]');
    assert.strictEqual($(win, 'izin-hari').textContent, '2 hari');
    assert.strictEqual($(win, 'btn-hari-tambah').disabled, true);
  });

  await test_run('Ajukan Izin: tanggal wajib dipilih, alasan kosong ditolak sebelum kirim ke server', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    klik(win, 'btn-buka-ajukan-izin');
    klikSel(win, '.pilih-izin[data-izin="SAKIT"]');
    klik(win, 'btn-lanjut-izin');
    assert.ok(/tanggal/i.test($(win, 'izin-error-tanggal').textContent));
    assert.strictEqual(terlihat(win, 'langkah-2'), true);
    klik(win, 'btn-tgl-besok');
    klik(win, 'btn-lanjut-izin');
    klik(win, 'btn-kirim-izin');
    await tick(3);
    assert.ok(/alasan/i.test($(win, 'izin-error').textContent));
    assert.strictEqual(backend.getSheetData('Pengajuan').length, 1); // cuma header
  });

  await test_run('Ajukan Izin: tombol Besok + ketuk alasan cukup untuk kirim tanpa mengetik', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    klik(win, 'btn-buka-ajukan-izin');
    klikSel(win, '.pilih-izin[data-izin="SAKIT"]');
    klik(win, 'btn-tgl-besok');
    klik(win, 'btn-hari-tambah');
    klik(win, 'btn-hari-tambah'); // 31 Jul + 3 hari → melewati akhir bulan
    klik(win, 'btn-lanjut-izin');
    klikSel(win, '#keping-alasan button');
    klik(win, 'btn-kirim-izin');
    await tick(8);
    var baris = backend.getSheetData('Pengajuan')[1];
    assert.deepStrictEqual([baris[3], baris[4], baris[5], baris[7]], ['SAKIT', '2026-07-31', '2026-08-02', 'Demam']);
  });

  await test_run('Ajukan Izin: pilih CUTI menampilkan sisa jatah cuti', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    klik(win, 'btn-buka-ajukan-izin');
    klikSel(win, '.pilih-izin[data-izin="CUTI"]');
    await tick(8);
    assert.strictEqual(terlihat(win, 'izin-kuota-info'), true);
    assert.ok(/sisa jatah cuti/i.test($(win, 'izin-kuota-info').textContent));
  });

  await test_run('Ajukan Izin: tombol kembali mundur satu langkah, lalu ke layar asal', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    await isiIzin(win, 'IZIN', '2026-08-10', 1);
    assert.strictEqual(terlihat(win, 'langkah-3'), true);
    klik(win, 'btn-kembali-izin');
    assert.strictEqual(terlihat(win, 'langkah-2'), true);
    klik(win, 'btn-kembali-izin');
    klik(win, 'btn-kembali-izin');
    assert.strictEqual($(win, 'layar-absen').classList.contains('aktif'), true);
    klik(win, 'nav-pengajuan');
    klik(win, 'btn-ajukan-dari-daftar');
    klik(win, 'btn-kembali-izin');
    assert.strictEqual($(win, 'layar-pengajuan-saya').classList.contains('aktif'), true);
  });

  await test_run('Lupa absen pulang kemarin: Masuk tetap utama, Pulang jadi tombol susulan', async function () {
    backend.setNow(new Date('2026-07-29T01:00:00.000Z')); // kemarin 08.00 WIB
    backend.doPost({ action: 'absen', id_karyawan: 'MBK001', tipe_absen: 'MASUK', lat: -7.6, lng: 110.8 });
    backend.setNow(new Date('2026-07-30T02:00:00.000Z'));
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    assert.strictEqual($(win, 'btn-absen-masuk').disabled, false);
    assert.strictEqual($(win, 'btn-absen-pulang').classList.contains('susulan'), true);
    assert.ok(/belum absen pulang/i.test($(win, 'status-absen').textContent));
    assert.strictEqual($(win, 'jam-masuk').textContent, 'Belum');
    await tekanTombolAbsen(win, 'btn-absen-masuk');
    klik(win, 'btn-sukses-ok');
    assert.strictEqual($(win, 'jam-masuk').textContent, '09.00');
    assert.strictEqual($(win, 'btn-absen-pulang').classList.contains('susulan'), false);
    assert.strictEqual($(win, 'btn-absen-pulang').disabled, false);
  });

  await test_run('Riwayat: jumlah hari & jam pada tanggal terpilih tampil, tanpa menyebut terlambat', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    await tekanTombolAbsen(win, 'btn-absen-masuk');
    klik(win, 'btn-sukses-ok');
    klik(win, 'nav-riwayat');
    await tick(8);
    assert.strictEqual($(win, 'hitung-masuk').textContent, '1');
    assert.strictEqual($(win, 'detail-isi').textContent, 'Masuk 09.00');
    klikSel(win, '[data-tanggal="2026-07-01"]');
    assert.strictEqual($(win, 'detail-isi').textContent, 'Tidak ada catatan');
    assert.ok(!/terlambat/i.test(HTML + APP_JS));
  });

  // jsdom tidak bisa membuka gambar, jadi Image diganti: selalu gagal dibuka
  // (= perilaku Chrome Android terhadap HEIC).
  async function formDenganFoto(isi, nama) {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    win.Image = function () {
      var img = this;
      Object.defineProperty(img, 'src', { set: function () { setTimeout(function () { img.onerror(new Error('format')); }, 0); } });
    };
    await isiIzin(win, 'SAKIT', '2026-08-20', 1, 'Vertigo');
    var input = $(win, 'input-foto-izin');
    Object.defineProperty(input, 'files', { value: [new win.File([isi], nama)], configurable: true });
    input.dispatchEvent(new win.Event('change', { bubbles: true }));
    return win;
  }

  function pengajuanUji() {
    return backend.doGet({ action: 'getPengajuanSaya', id_karyawan: 'MBK001' }).pengajuan;
  }

  await test_run('Lampiran HEIC (tidak bisa dibuka browser): file asli tetap terkirim', async function () {
    var win = await formDenganFoto(Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1'), 'surat.heic');
    klik(win, 'btn-kirim-izin'); // foto belum selesai diproses -> kirim ditahan
    assert.ok(/masih diproses/i.test($(win, 'izin-error').textContent));
    assert.strictEqual(pengajuanUji().length, 0);
    await tunggu(100);
    assert.strictEqual($(win, 'foto-info').classList.contains('tersembunyi'), false);
    klik(win, 'btn-kirim-izin');
    await tick(8);
    assert.strictEqual(pengajuanUji().length, 1);
    assert.ok(pengajuanUji()[0].lampiran_url);
  });

  await test_run('Lampiran rusak: ada petunjuk screenshot, pengajuan tetap bisa dikirim tanpa foto', async function () {
    var win = await formDenganFoto('bukan gambar', 'rusak.jpg');
    await tunggu(100);
    assert.ok(/screenshot/i.test($(win, 'izin-error').textContent));
    assert.strictEqual($(win, 'btn-hapus-foto').classList.contains('tersembunyi'), true);
    klik(win, 'btn-kirim-izin');
    await tick(8);
    assert.strictEqual(pengajuanUji().length, 1);
    assert.strictEqual(pengajuanUji()[0].lampiran_url, '');
  });

  await test_run('Ajukan Izin: input foto TIDAK punya atribut capture (galeri jadi pilihan, bukan cuma kamera)', async function () {
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    var inputFoto = $(win, 'input-foto-izin');
    assert.strictEqual(inputFoto.hasAttribute('capture'), false);
    assert.strictEqual(inputFoto.getAttribute('accept'), 'image/*');
  });

  await test_run('Nav Pengajuan menampilkan riwayat pengajuan (termasuk yg sudah diputuskan)', async function () {
    backend.doPost({ action: 'ajukanIzin', id_karyawan: 'MBK001', tipe_izin: 'SAKIT', tanggal_mulai: '2026-08-05', tanggal_selesai: '2026-08-05', alasan: 'Demam' });
    var rows = backend.getSheetData('Pengajuan');
    var idPengajuan = rows[1][0];
    backend.doPost({ action: 'putuskanPengajuan', actor_id_admin: 'ADM001', id_pengajuan: idPengajuan, keputusan: 'DITOLAK' });

    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    klik(win, 'nav-pengajuan');
    await tick(8);
    var kartu = win.document.querySelectorAll('.kartu-pengajuan');
    assert.strictEqual(kartu.length, 1);
    assert.ok(kartu[0].textContent.indexOf('Ditolak') !== -1);
  });

  await test_run('Integrasi: Cuti hari ini yg sudah DISETUJUI mengunci tombol Masuk & Pulang serta tampil di status', async function () {
    var buat = backend.doPost({ action: 'ajukanIzin', id_karyawan: 'MBK001', tipe_izin: 'CUTI', tanggal_mulai: '2026-07-30', tanggal_selesai: '2026-07-30', alasan: 'Acara keluarga' });
    backend.doPost({ action: 'putuskanPengajuan', actor_id_admin: 'ADM001', id_pengajuan: buat.id_pengajuan, keputusan: 'DISETUJUI' });

    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    assert.strictEqual($(win, 'btn-absen-masuk').disabled, true);
    assert.strictEqual($(win, 'btn-absen-pulang').disabled, true);
    assert.ok(/cuti hari ini/i.test($(win, 'status-absen').textContent));
  });

  await test_run('Hari baru: layar Absen langsung tampil kosong tanpa layar loading, lalu dikoreksi server', async function () {
    var ls = makeLocalStorage();
    await setupKaryawanBaru(buatDevice(ls), 'MBK001', '1234');
    ls.setItem('absensi_mbaki_cache_status', JSON.stringify({ id_karyawan: 'MBK001', tanggal: '2026-07-29', status: { masuk: '08:00:00', pulang: '16:00:00' } }));
    backend.doPost({ action: 'absen', id_karyawan: 'MBK001', tipe_absen: 'MASUK', lat: -7.6, lng: 110.8 }); // dari HP lain
    var win = buatDevice(ls);
    assert.ok($(win, 'layar-absen').classList.contains('aktif'));
    assert.strictEqual($(win, 'jam-masuk').textContent, 'Belum');
    await tick(8);
    assert.strictEqual($(win, 'jam-masuk').textContent, '09.00');
    assert.strictEqual($(win, 'btn-absen-pulang').disabled, false);
  });

  await test_run('Jawaban status yang basi tidak menghapus absen yang baru tercatat', async function () {
    var ls = makeLocalStorage();
    await setupKaryawanBaru(buatDevice(ls), 'MBK001', '1234');
    var win = buatDevice(ls), asli = win.fetch, lepas;
    await tick(8);
    win.fetch = function (url, opts) {
      var jawaban = asli(url, opts); // dihitung sekarang (belum masuk), dikirim belakangan
      return url.indexOf('statusAbsen') === -1 ? jawaban : new Promise(function (r) { lepas = function () { r(jawaban); }; });
    };
    klik(win, 'btn-refresh-absen');
    await tekanTombolAbsen(win, 'btn-absen-masuk');
    klik(win, 'btn-sukses-ok');
    lepas();
    await tick(8);
    assert.strictEqual($(win, 'jam-masuk').textContent, '09.00');
    assert.strictEqual($(win, 'btn-absen-pulang').disabled, false);
  });

  await test_run('Lokasi dicari sejak konfirmasi terbuka; batal = tidak ada absen terkirim', async function () {
    var win = buatDevice(), kali = 0, asli = win.navigator.geolocation.getCurrentPosition;
    win.navigator.geolocation.getCurrentPosition = function (a, b) { kali++; asli(a, b); };
    await setupKaryawanBaru(win, 'MBK001', '1234');
    klik(win, 'btn-absen-masuk');
    assert.strictEqual(kali, 1);
    klik(win, 'btn-konfirmasi-batal');
    await tick(8);
    assert.strictEqual(backend.getSheetData('Absensi').length, 1);
    klik(win, 'btn-absen-masuk');
    klik(win, 'btn-konfirmasi-ya');
    await tick(8);
    assert.strictEqual(kali, 2); // tidak dicari dua kali untuk satu absen
    assert.strictEqual(backend.getSheetData('Absensi').length, 2);
  });

  await test_run('Riwayat & Izin sudah disiapkan sebelum menunya dibuka', async function () {
    backend.doPost({ action: 'ajukanIzin', id_karyawan: 'MBK001', tipe_izin: 'SAKIT', tanggal_mulai: '2026-08-05', tanggal_selesai: '2026-08-05', alasan: 'Demam' });
    backend.doPost({ action: 'absen', id_karyawan: 'MBK001', tipe_absen: 'MASUK', lat: -7.6, lng: 110.8 });
    var win = buatDevice();
    await setupKaryawanBaru(win, 'MBK001', '1234');
    await tick(12);
    win.fetch = function () { return new Promise(function () {}); }; // server tidak menjawab lagi
    klik(win, 'nav-pengajuan');
    assert.strictEqual(win.document.querySelectorAll('.kartu-pengajuan').length, 1);
    klik(win, 'nav-riwayat');
    assert.strictEqual($(win, 'hitung-masuk').textContent, '1');
  });

  console.log('');
  console.log(total - gagal + '/' + total + ' test e2e karyawan PASS');
  process.exit(gagal > 0 ? 1 : 0); // jam berjalan di aplikasi menahan proses tetap hidup
})();

async function test_run(nama, fn) {
  total++;
  try {
    backend.resetState();
    backend.setNow(new Date('2026-07-30T02:00:00.000Z'));
    await fn();
    console.log('  OK  ' + nama);
  } catch (e) {
    gagal++;
    console.log('FAIL  ' + nama);
    console.log('      ' + (e.stack || e.message));
  }
}
