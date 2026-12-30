/**
 * e2e jam kerja custom & shift lewat tengah malam — frontend ASLI (index.html +
 * js/app.js di jsdom) tersambung ke apps-script/Code.gs ASLI (lewat
 * gasHarness.js, bukan mockBackend). Data karyawan fiktif, jam_kerja meniru
 * berbagai pola shift (3 shift, 24 jam, shift biasa, 2 shift). Mbaki sendiri
 * hanya memakai shift biasa; pola lain menjaga mesin sesi tetap benar.
 * Jalankan: node tests/e2e-shift.test.js
 */
'use strict';

var fs = require('fs');
var path = require('path');
var assert = require('assert');
var { JSDOM } = require('jsdom');
var { buatHarness } = require('./gasHarness');

var HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var CONFIG_JS = "var API_URL = 'https://backend.test/exec';"; // URL palsu: test tidak pernah menyentuh backend asli
var APP_JS = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');

var SHIFT3 = 'MBK900101', SHIFT24 = 'MBK900102', BIASA = 'MBK900103', SHIFT2 = 'MBK900104';
var LAT = -7.6, LNG = 110.8;

var h; // harness baru per test
var sekarangIso; // jam bersama server & HP

function siapkanData() {
  h = buatHarness();
  h.isiSheet('Karyawan', [
    ['id_karyawan', 'nama', 'pin_hash', 'status', 'tanggal_daftar', 'kuota_cuti_override', 'divisi', 'jam_kerja'],
    [SHIFT3, 'Sari Wulandari', 'hash-uji', 'Aktif', '2026-10-10', '', 'TIGA SHIFT', '07.00 - 15.00 / 15.00 - 23.00 / 23.00 - 07.00'],
    [SHIFT24, 'Joko Santoso', 'hash-uji', 'Aktif', '2026-10-10', '', 'SHIFT 24 JAM', '07.00 - 07.00'],
    [BIASA, 'Budi Hermawan', 'hash-uji', 'Aktif', '2026-10-10', '', 'CUCI', '07.00 - 16.00'],
    [SHIFT2, 'Rina Lestari', 'hash-uji', 'Aktif', '2026-10-10', '', 'DUA SHIFT', '09.00 - 17.00 / 14.00 - 22.00']
  ]);
  h.isiSheet('Absensi', [['id_absen', 'id_karyawan', 'nama', 'tanggal', 'waktu', 'tipe_absen', 'latitude', 'longitude',
    'jarak_dari_kantor_m', 'status_lokasi', 'catatan', 'status_waktu']]);
  h.isiSheet('Config', [
    ['key', 'value', 'keterangan'],
    ['lokasi_kantor_lat', LAT, ''], ['lokasi_kantor_lng', LNG, ''],
    ['radius_toleransi_m', 150, ''], ['toleransi_terlambat_menit', 15, ''],
    ['', '', ''], ['JANGAN DIUBAH!', '', '']
  ]);
  h.isiSheet('Admin', [
    ['id_admin', 'nama', 'role', 'pin_hash', 'status', 'izin_approve_pengajuan', 'izin_lihat_rekap_gaji', 'tanggal_daftar', 'izin_lihat_pengajuan'],
    ['ADM001', 'Owner Uji', 'OWNER', '', 'Aktif', true, true, '2026-10-10', true]
  ]);
  h.isiSheet('Pengajuan', [['id_pengajuan', 'id_karyawan', 'nama', 'tipe_izin', 'tanggal_mulai', 'tanggal_selesai', 'jumlah_hari',
    'alasan', 'lampiran_url', 'status', 'diajukan_pada', 'diputuskan_oleh', 'diputuskan_pada', 'catatan_admin']]);
}

function jam(iso) { sekarangIso = iso; h.setNow(iso); }

function absen(id, tipe) {
  return h.doPost({ action: 'absen', id_karyawan: id, tipe_absen: tipe, lat: LAT, lng: LNG });
}

function barisAbsensi(id, tipe) {
  return h.data('Absensi').filter(function (r) { return r[1] === id && r[5] === tipe; });
}

function tglSel(v) { return v instanceof Date ? h.fn('normalisasiTanggal')(v) : String(v); }

// ---------- jsdom "HP" karyawan ----------

function buatFakeDate(RealDate) {
  function FakeDate() {
    var args = Array.prototype.slice.call(arguments);
    if (args.length === 0) args = [sekarangIso];
    return new (Function.prototype.bind.apply(RealDate, [null].concat(args)))();
  }
  FakeDate.prototype = RealDate.prototype;
  FakeDate.now = function () { return new RealDate(sekarangIso).getTime(); };
  return FakeDate;
}

function bukaHp(idKaryawan, nama) {
  var dom = new JSDOM(HTML, { url: 'https://absensi-mbaki.test/', pretendToBeVisual: true, runScripts: 'outside-only' });
  var win = dom.window;
  win.Date = buatFakeDate(win.Date);
  var store = { absensi_mbaki_sesi: JSON.stringify({ id_karyawan: idKaryawan, nama: nama }) };
  Object.defineProperty(win, 'localStorage', {
    configurable: true,
    value: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); },
      removeItem: function (k) { delete store[k]; }
    }
  });
  win.fetch = function (url, opts) {
    return new Promise(function (resolve) {
      var hasil;
      if (!opts || !opts.method || opts.method === 'GET') {
        var params = {};
        url.slice(url.indexOf('?') + 1).split('&').forEach(function (pair) {
          var kv = pair.split('=');
          params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
        });
        hasil = h.doGet(params);
      } else {
        hasil = h.doPost(JSON.parse(opts.body));
      }
      resolve({ json: function () { return Promise.resolve(hasil); } });
    });
  };
  win.navigator.geolocation = { getCurrentPosition: function (ok) { ok({ coords: { latitude: LAT, longitude: LNG } }); } };
  win.scrollTo = function () { };
  win.eval(CONFIG_JS);
  win.eval(APP_JS);
  return win;
}

function tunggu(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
async function tick(n) { for (var i = 0; i < (n || 10); i++) await tunggu(0); }
function el(win, id) { return win.document.getElementById(id); }
function klik(win, id) { el(win, id).dispatchEvent(new win.Event('click', { bubbles: true })); }

// Karyawan mengetuk tombol → konfirmasi "Ya" → layar sukses → OK
async function tekan(win, idTombol) {
  klik(win, idTombol);
  klik(win, 'btn-konfirmasi-ya');
  await tick();
  var sukses = el(win, 'layar-sukses').classList.contains('aktif');
  if (sukses) { klik(win, 'btn-sukses-ok'); await tick(); }
  return sukses;
}

// ---------- runner ----------

var total = 0, gagal = 0;
var antrean = [];
function test(nama, fn) { antrean.push({ nama: nama, fn: fn }); }

async function jalankan() {
  for (var i = 0; i < antrean.length; i++) {
    total++;
    siapkanData();
    try {
      await antrean[i].fn();
      console.log('  OK  ' + antrean[i].nama);
    } catch (e) {
      gagal++;
      console.log('FAIL  ' + antrean[i].nama);
      console.log('      ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e));
    }
  }
  console.log('\n' + (total - gagal) + '/' + total + ' test e2e shift ' + (gagal ? 'GAGAL' : 'PASS'));
  process.exit(gagal ? 1 : 0);
}

// ===================== SKENARIO API (Code.gs asli) =====================

test('3 shift malam: masuk 22.58, pulang 07.03 besoknya → diterima, dicatat di tanggal masuk', function () {
  jam('2026-10-19T22:58:23+07:00');
  assert.strictEqual(absen(SHIFT3, 'MASUK').ok, true);
  jam('2026-10-20T07:03:10+07:00');
  var r = absen(SHIFT3, 'PULANG');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.sudah_absen, false);
  assert.strictEqual(r.tanggal, '2026-10-19');
  var p = barisAbsensi(SHIFT3, 'PULANG')[0];
  assert.strictEqual(tglSel(p[3]), '2026-10-19');
  assert.strictEqual(p[4], '07:03:10');
  assert.strictEqual(p[10], 'Lewat tengah malam, dicatat 2026-10-20 07:03:10');
  assert.ok(/^ABS-20261020-070310-/.test(p[0]), 'id_absen pakai jam asli');
  // Tekan Pulang lagi → idempotent
  jam('2026-10-20T07:10:00+07:00');
  var r2 = absen(SHIFT3, 'PULANG');
  assert.strictEqual(r2.sudah_absen, true);
  assert.strictEqual(barisAbsensi(SHIFT3, 'PULANG').length, 1);
});

test('Shift 24 jam: masuk 06.55, pulang 07.02 besoknya, lalu langsung masuk shift baru', function () {
  jam('2026-10-19T06:55:00+07:00');
  assert.strictEqual(absen(SHIFT24, 'MASUK').ok, true);
  jam('2026-10-20T07:02:00+07:00');
  var p = absen(SHIFT24, 'PULANG');
  assert.strictEqual(p.ok, true, p.error);
  assert.strictEqual(p.tanggal, '2026-10-19');
  jam('2026-10-20T07:04:00+07:00');
  var m = absen(SHIFT24, 'MASUK');
  assert.strictEqual(m.ok, true);
  assert.strictEqual(m.sudah_absen, false);
  assert.strictEqual(m.tanggal, '2026-10-20');
  // Pulang shift kedua besoknya lagi — tidak tertukar dgn pulang 20 Okt pagi
  jam('2026-10-21T07:01:00+07:00');
  var p2 = absen(SHIFT24, 'PULANG');
  assert.strictEqual(p2.ok, true, p2.error);
  assert.strictEqual(p2.sudah_absen, false);
  assert.strictEqual(p2.tanggal, '2026-10-20');
  assert.strictEqual(barisAbsensi(SHIFT24, 'PULANG').length, 2);
});

test('Shift 24 jam pulang telat (13.00 besoknya, 30 jam) masih diterima; 31 jam ditolak', function () {
  jam('2026-10-19T07:00:00+07:00');
  absen(SHIFT24, 'MASUK');
  jam('2026-10-20T13:00:00+07:00');
  assert.strictEqual(h.doGet({ action: 'statusAbsen', id_karyawan: SHIFT24 }).masuk_kemarin, true);
  jam('2026-10-20T14:00:01+07:00');
  var r = absen(SHIFT24, 'PULANG');
  assert.strictEqual(r.ok, false);
  assert.ok(/belum absen masuk/.test(r.error));
});

test('Shift biasa tidak berubah: masuk & pulang hari yang sama, catatan kosong', function () {
  jam('2026-10-20T06:58:00+07:00');
  absen(BIASA, 'MASUK');
  jam('2026-10-20T16:02:00+07:00');
  var r = absen(BIASA, 'PULANG');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.tanggal, '2026-10-20');
  assert.strictEqual(barisAbsensi(BIASA, 'PULANG')[0][10], '');
});

test('Pulang tanpa masuk sama sekali tetap ditolak', function () {
  jam('2026-10-20T16:00:00+07:00');
  var r = absen(BIASA, 'PULANG');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, 'Anda belum absen masuk hari ini. Absen masuk dulu.');
});

test('Shift kemarin yang sudah ditutup kemarin tidak dibuka lagi (3 shift siang 15–23)', function () {
  jam('2026-10-19T14:55:00+07:00'); absen(SHIFT3, 'MASUK');
  jam('2026-10-19T23:05:00+07:00'); absen(SHIFT3, 'PULANG');
  jam('2026-10-20T07:00:00+07:00');
  var s = h.doGet({ action: 'statusAbsen', id_karyawan: SHIFT3 });
  assert.strictEqual(s.masuk, null);
  assert.strictEqual(s.pulang, null);
  var r = absen(SHIFT3, 'PULANG');
  assert.strictEqual(r.ok, false);
});

test('Lupa pulang kemarin lalu masuk hari ini → pulang menempel ke sesi hari ini', function () {
  jam('2026-10-19T07:00:00+07:00'); absen(BIASA, 'MASUK');
  jam('2026-10-20T06:59:00+07:00');
  var s = h.doGet({ action: 'statusAbsen', id_karyawan: BIASA });
  assert.strictEqual(s.masuk_kemarin, true); // masih bisa ditutup kalau mau
  absen(BIASA, 'MASUK');
  jam('2026-10-20T16:00:00+07:00');
  var r = absen(BIASA, 'PULANG');
  assert.strictEqual(r.tanggal, '2026-10-20');
});

test('Lewat pergantian bulan: masuk 31 Okt 23.00, pulang 1 Nov 07.00', function () {
  jam('2026-10-31T23:00:00+07:00'); absen(SHIFT3, 'MASUK');
  jam('2026-11-01T07:00:00+07:00');
  var s = h.doGet({ action: 'statusAbsen', id_karyawan: SHIFT3 });
  assert.strictEqual(s.masuk, '23:00:00');
  assert.strictEqual(s.masuk_kemarin, true);
  var r = absen(SHIFT3, 'PULANG');
  assert.strictEqual(r.tanggal, '2026-10-31');
  var riwOkt = h.doGet({ action: 'riwayat', id_karyawan: SHIFT3, bulan: '2026-10' }).records;
  assert.deepStrictEqual(riwOkt.map(function (x) { return x.tipe_absen; }), ['MASUK', 'PULANG']);
});

test('Rekap: shift malam & shift 24 jam dihitung 1 hari kerja per Masuk', function () {
  h.doPost({ action: 'adminLogin', id_admin: 'ADM001', pin: '1234' });
  jam('2026-10-19T06:55:00+07:00'); absen(SHIFT24, 'MASUK');
  jam('2026-10-20T07:00:00+07:00'); absen(SHIFT24, 'PULANG');
  jam('2026-10-21T06:58:00+07:00'); absen(SHIFT24, 'MASUK');
  jam('2026-10-22T07:00:00+07:00'); absen(SHIFT24, 'PULANG');
  var rekap = h.doGet({ action: 'getRekapGaji', actor_id_admin: 'ADM001', bulan: '2026-10', id_karyawan: SHIFT24 }).rekap[0];
  assert.strictEqual(rekap.hari_kerja, 2);
  assert.strictEqual(rekap.terlambat, 0);
});

test('Status terlambat 3 shift 3 shift (toleransi 15 mnt, jarak melingkar 24 jam)', function () {
  var hitung = h.fn('hitungStatusWaktu');
  var jk = '07.00 - 15.00 / 15.00 - 23.00 / 23.00 - 07.00';
  var kasus = {
    '06:50:00': 'TEPAT_WAKTU', '07:15:59': 'TEPAT_WAKTU', '07:16:00': 'TERLAMBAT',
    '14:55:00': 'TEPAT_WAKTU', '15:20:00': 'TERLAMBAT',
    '22:50:00': 'TEPAT_WAKTU', '23:20:00': 'TERLAMBAT',
    '00:10:00': 'TERLAMBAT' // dulu salah dianggap dekat shift 07.00 → TEPAT_WAKTU
  };
  Object.keys(kasus).forEach(function (w) { assert.strictEqual(hitung(jk, w, 15), kasus[w], jk + ' @' + w); });
  assert.strictEqual(hitung('07.00 - 07.00', '06:58:00', 15), 'TEPAT_WAKTU');
  assert.strictEqual(hitung('07.00 - 07.00', '07:30:00', 15), 'TERLAMBAT');
  assert.strictEqual(hitung('09.00 - 17.00 / 14.00 - 22.00', '13:50:00', 15), 'TEPAT_WAKTU');
  assert.strictEqual(hitung('09.00 - 17.00 / 14.00 - 22.00', '09:20:00', 15), 'TERLAMBAT');
  assert.strictEqual(hitung('08.00 - 16.00', '08:15:00', 15), 'TEPAT_WAKTU');
  assert.strictEqual(hitung('', '23:00:00', 15), 'TIDAK_BERLAKU');
});

test('Absen MASUK shift malam tercatat status_waktu sesuai jam_kerja di Sheet', function () {
  jam('2026-10-19T23:25:00+07:00');
  absen(SHIFT3, 'MASUK');
  assert.strictEqual(barisAbsensi(SHIFT3, 'MASUK')[0][11], 'TERLAMBAT');
});

test('Cuti disetujui hari ini tidak menghalangi menutup shift malam kemarin', function () {
  h.doPost({ action: 'adminLogin', id_admin: 'ADM001', pin: '1234' });
  jam('2026-10-19T22:58:00+07:00'); absen(SHIFT3, 'MASUK');
  jam('2026-10-19T23:30:00+07:00');
  var aj = h.doPost({ action: 'ajukanIzin', id_karyawan: SHIFT3, tipe_izin: 'IZIN', tanggal_mulai: '2026-10-20', tanggal_selesai: '2026-10-20', alasan: 'uji' });
  h.doPost({ action: 'putuskanPengajuan', actor_id_admin: 'ADM001', id_pengajuan: aj.id_pengajuan, keputusan: 'DISETUJUI' });
  jam('2026-10-20T07:00:00+07:00');
  assert.strictEqual(absen(SHIFT3, 'PULANG').ok, true);
  var m = absen(SHIFT3, 'MASUK');
  assert.strictEqual(m.ok, false); // hari ini izin → masuk baru tetap ditolak
});

// ===================== SKENARIO LAYAR HP (frontend asli) =====================

test('HP 3 shift 07.02: tombol Pulang AKTIF, ada keterangan belum pulang → pulang sukses', async function () {
  jam('2026-10-19T22:58:23+07:00'); absen(SHIFT3, 'MASUK');
  jam('2026-10-20T07:02:00+07:00');
  var win = bukaHp(SHIFT3, 'Sari Wulandari');
  await tick(15);
  assert.ok(el(win, 'layar-absen').classList.contains('aktif'));
  assert.strictEqual(el(win, 'btn-absen-pulang').disabled, false, 'Pulang harus bisa ditekan');
  assert.strictEqual(el(win, 'btn-absen-masuk').disabled, false);
  assert.ok(/kemarin .*belum absen pulang/i.test(el(win, 'status-absen').textContent), el(win, 'status-absen').textContent);
  assert.strictEqual(await tekan(win, 'btn-absen-pulang'), true, 'layar sukses muncul');
  assert.strictEqual(el(win, 'btn-absen-pulang').disabled, true);
  assert.ok(el(win, 'btn-absen-pulang').classList.contains('selesai'));
  assert.strictEqual(el(win, 'status-absen').textContent, ''); // sesi kemarin beres, hari ini belum absen
  // Buka ulang app (status dari server) → tetap Pulang kemarin dianggap selesai
  var win2 = bukaHp(SHIFT3, 'Sari Wulandari');
  await tick(15);
  assert.strictEqual(el(win2, 'btn-absen-pulang').disabled, true);
  assert.strictEqual(el(win2, 'btn-absen-masuk').disabled, false, 'malam nanti bisa masuk lagi');
});

test('HP Shift 24 jam: pulang lalu masuk shift baru dari layar yang sama', async function () {
  jam('2026-10-19T06:55:00+07:00'); absen(SHIFT24, 'MASUK');
  jam('2026-10-20T07:01:00+07:00');
  var win = bukaHp(SHIFT24, 'Joko Santoso');
  await tick(15);
  assert.strictEqual(await tekan(win, 'btn-absen-pulang'), true);
  jam('2026-10-20T07:02:00+07:00');
  assert.strictEqual(await tekan(win, 'btn-absen-masuk'), true);
  assert.strictEqual(el(win, 'btn-absen-masuk').disabled, true);
  assert.strictEqual(el(win, 'btn-absen-pulang').disabled, false, 'pulang besok pagi');
  assert.strictEqual(el(win, 'jam-masuk').textContent, '07.02');
  assert.strictEqual(barisAbsensi(SHIFT24, 'MASUK').length, 2);
});

test('HP shift biasa: pagi belum masuk → Pulang terkunci (perilaku lama)', async function () {
  jam('2026-10-20T06:50:00+07:00');
  var win = bukaHp(BIASA, 'Budi Hermawan');
  await tick(15);
  assert.strictEqual(el(win, 'btn-absen-pulang').disabled, true);
  assert.strictEqual(await tekan(win, 'btn-absen-masuk'), true);
  assert.strictEqual(el(win, 'btn-absen-pulang').disabled, false);
  assert.strictEqual(el(win, 'jam-masuk').textContent, '06.50');
});

// ===================== SETUP & SERVICE WORKER =====================

test('setupSheet: 5 tab, hanya 1 admin (Owner), kolom tanpa lembur, aman dijalankan ulang', function () {
  var baru = buatHarness();
  baru.setNow('2026-12-29T09:00:00+07:00');
  baru.setupSheet();
  baru.setupSheet();
  var config = {};
  baru.data('Config').forEach(function (b) { config[b[0]] = b[1]; });
  assert.strictEqual(config.radius_toleransi_m, 150);
  assert.strictEqual(config.lokasi_kantor_lat, -7.613139); // pin Google Maps Mbaki Car Wash
  assert.strictEqual(config.lokasi_kantor_lng, 110.782983);
  var admin = baru.data('Admin');
  assert.strictEqual(admin.length, 2);
  assert.strictEqual(admin[1][2], 'OWNER');
  assert.strictEqual(baru.data('Karyawan').length, 2);
  assert.strictEqual(baru.data('Pengajuan').length, 1);
  ['Absensi', 'Admin'].forEach(function (t) { assert.ok(!/lembur|verifikasi/.test(baru.data(t)[0].join())); });
  // Sheet hasil setup langsung bisa dipakai: login admin, absen, rekap
  var login = baru.doPost({ action: 'adminLogin', id_admin: 'ADM001', pin: '1234' });
  assert.strictEqual(login.ok, true);
  assert.strictEqual(login.izin_lihat_pengajuan, true);
  var r = baru.doPost({ action: 'absen', id_karyawan: 'MBK999', tipe_absen: 'MASUK', lat: -7.6135, lng: 110.7832 });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.status_lokasi, 'DALAM_RADIUS');
  var rekap = baru.doGet({ action: 'getRekapGaji', actor_id_admin: 'ADM001', bulan: '2026-12' }).rekap[0];
  assert.strictEqual(rekap.hari_kerja, 1);
  assert.strictEqual(rekap.terlambat, 1);
});

test('izin admin non-Owner (Code.gs asli): kolom izin tersimpan & terbaca di tempat yang benar', function () {
  h.doPost({ action: 'adminLogin', id_admin: 'ADM001', pin: '1234' });
  var id = h.doPost({ action: 'adminSimpanAkun', actor_id_admin: 'ADM001', mode: 'tambah', nama: 'Bantu', role: 'SUPERVISOR' }).id_admin;
  function profil() { return h.doGet({ action: 'getDaftarAdmin' }).admin.filter(function (a) { return a.id_admin === id; })[0]; }
  ['izin_approve_pengajuan', 'izin_lihat_rekap_gaji', 'izin_lihat_pengajuan'].forEach(function (izin) {
    assert.strictEqual(profil()[izin], false, izin);
    var body = { action: 'adminSimpanAkun', actor_id_admin: 'ADM001', mode: 'edit_izin', target_id_admin: id };
    body[izin] = true;
    assert.strictEqual(h.doPost(body).ok, true);
    assert.strictEqual(profil()[izin], true, izin);
  });
});

test('sw.js: versi baru hanya menghapus cache lama milik Mbaki, cache aplikasi lain utuh', async function () {
  var versiKini = 'absensi-mbaki-' + /AWALAN \+ '(v\d+)'/.exec(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'))[1];
  var dihapus = [], pendengar = {}, janji;
  var ada = ['absensi-ok-v21', 'cache-lain', 'absensi-mbaki-v0', versiKini];
  var ctx = {
    URL: URL, Promise: Promise,
    self: { addEventListener: function (n, f) { pendengar[n] = f; }, clients: { claim: function () {} }, skipWaiting: function () {}, location: { origin: 'https://x.test' } },
    caches: { keys: function () { return Promise.resolve(ada); }, delete: function (k) { dihapus.push(k); return Promise.resolve(true); } }
  };
  require('vm').runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), ctx);
  pendengar.activate({ waitUntil: function (p) { janji = p; } });
  await janji;
  assert.deepStrictEqual(dihapus, ['absensi-mbaki-v0']);
});

test('sw.js: aplikasi karyawan dari cache, dashboard admin & API tetap dari jaringan', async function () {
  var pendengar = {}, jaringan = [], B = 'https://x.test/absensi-mbaki-carwash/';
  var cache = { match: function (q) { return Promise.resolve('cache:' + q.url); }, put: function () {} };
  var ctx = {
    URL: URL, Promise: Promise,
    self: { addEventListener: function (n, f) { pendengar[n] = f; }, location: { origin: 'https://x.test', href: B + 'sw.js' } },
    caches: { open: function () { return Promise.resolve(cache); } },
    fetch: function (q) { jaringan.push(q.url); return Promise.resolve({ ok: true, clone: function () {} }); }
  };
  require('vm').runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), ctx);
  function minta(url, asal) {
    var jawab = 'lewat';
    pendengar.fetch({ request: { url: url, method: 'GET', referrer: asal || '' }, respondWith: function (p) { jawab = p; } });
    return jawab;
  }
  assert.strictEqual(await minta(B), 'cache:' + B);
  assert.strictEqual(await minta(B + 'js/app.js', B), 'cache:' + B + 'js/app.js');
  assert.deepStrictEqual(jaringan, []);
  await minta(B + 'admin/');
  await minta(B + 'css/dasar.css', B + 'admin/');
  assert.deepStrictEqual(jaringan, [B + 'admin/', B + 'css/dasar.css']);
  assert.strictEqual(minta('https://script.google.com/macros/s/x/exec'), 'lewat');
});

jalankan();
