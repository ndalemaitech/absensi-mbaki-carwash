/* Service worker — Absensi Mbaki Carwash
 * Cache app shell supaya app terbuka cepat & bisa dipasang ke homescreen.
 * Panggilan API (script.google.com) TIDAK pernah di-cache.
 * WAJIB naikkan angka VERSI setiap kali ada perubahan file frontend: isi
 * APP_SHELL disajikan dari cache dulu, jadi tanpa itu HP tidak pernah dapat
 * versi baru. Versi baru terpasang di belakang layar & tampil saat dibuka lagi.
 *
 * CATATAN (2026-07-30): dashboard admin (/admin/) SENGAJA TIDAK dimasukkan
 * ke APP_SHELL — dashboard itu dipakai dari desktop/browser biasa (bukan
 * "Tambahkan ke Layar Utama"), butuh koneksi internet setiap dibuka, jadi
 * tidak perlu app-shell offline seperti app karyawan ini.
 */

var AWALAN = 'absensi-mbaki-';
var VERSI = AWALAN + 'v6';

var APP_SHELL = [
  './',
  './index.html',
  './css/dasar.css',
  './css/style.css',
  './js/config.js',
  './js/app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/logo-mbaki.webp'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches
      .open(VERSI)
      .then(function (cache) {
        // 'reload': jangan ambil dari cache HTTP browser, karena file lama
        // (max-age 10 menit di GitHub Pages) akan tersimpan sebagai versi baru.
        return cache.addAll(APP_SHELL.map(function (u) { return new Request(u, { cache: 'reload' }); }));
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys
            .filter(function (k) {
              // Domain github.io dipakai bersama aplikasi lain: cache yang
              // bukan milik aplikasi ini TIDAK boleh ikut terhapus.
              return k.indexOf(AWALAN) === 0 && k !== VERSI;
            })
            .map(function (k) {
              return caches.delete(k);
            })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url);

  if (event.request.method !== 'GET') return;

  // Huruf Google: dari cache dulu, supaya tidak menahan tampilan halaman.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheDulu(event.request, true));
    return;
  }

  // API & request lintas-origin lain: langsung ke jaringan, tanpa cache
  if (url.origin !== self.location.origin) return;

  // Aplikasi karyawan: dari cache dulu, jadi terbuka seketika.
  var dariAdmin = url.pathname.indexOf('/admin/') !== -1 || event.request.referrer.indexOf('/admin/') !== -1;
  var diShell = APP_SHELL.some(function (u) { return new URL(u, self.location.href).href === url.href; });
  if (diShell && !dariAdmin) {
    event.respondWith(cacheDulu(event.request, false));
    return;
  }

  // Dashboard admin & sisanya: jaringan dulu, cache hanya kalau offline.
  // cache: 'no-cache' → selalu cek ke server, bukan cache HTTP browser.
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then(function (res) {
        var salinan = res.clone();
        caches.open(VERSI).then(function (cache) {
          // File shell hanya diisi saat install, supaya satu versi selalu utuh.
          if (res.ok && !diShell) cache.put(event.request, salinan);
        });
        return res;
      })
      .catch(function () {
        return caches.open(VERSI).then(function (cache) {
          return cache.match(event.request, { ignoreSearch: true });
        });
      })
  );
});

function cacheDulu(permintaan, simpan) {
  return caches.open(VERSI).then(function (cache) {
    return cache.match(permintaan).then(function (ada) {
      return ada || fetch(permintaan).then(function (res) {
        if (simpan && res.ok) cache.put(permintaan, res.clone());
        return res;
      });
    });
  });
}
