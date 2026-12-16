# URBAN NIGHTSCAPE
WebGIS pemetaan persebaran aktivitas hiburan malam di Jakarta Selatan.

## Publikasi
Repositori ini disiapkan untuk GitHub Pages. Pastikan `index.html` berada di root repositori. Aktifkan Settings → Pages → Deploy from a branch → `main` → `/ (root)`.

## Data dan sumber
- Titik lokasi hiburan malam: OpenStreetMap (43 fitur pada dataset yang digunakan).
- Jaringan jalan dan batas kecamatan: DPMPTSP DKI Jakarta.
- Data spasial dibundel pada `src/data-inline.js` agar dapat dimuat sebagai aset statis GitHub Pages.

## Catatan
Aplikasi menggunakan Leaflet dan tile basemap Esri melalui layanan eksternal. Ketersediaan peta dasar bergantung pada koneksi dan kebijakan layanan penyedia.
