# SolidCard

SolidCard adalah aplikasi web flashcard berbasis [Solid](https://solidproject.org/). Pengguna membuat dan menyimpan deck langsung di Solid Pod miliknya; aplikasi tidak memiliki backend sendiri. Deck dapat dipelajari, dibagikan sebagai tautan publik, dan disalin ke Pod pengguna lain.

## Fitur

- **Login dan Penyimpanan Personal:** masuk melalui Solid provider dan simpan deck langsung ke Solid Pod milik pengguna.
- **Pengelolaan Deck dan Kartu:** buat, lihat, ubah, dan hapus deck maupun kartu, termasuk menambahkan gambar pada kedua sisi kartu.
- **Preview dan Study Mode:** pratinjau deck dan pelajari flashcard dengan urutan yang dapat diatur, batas jumlah kartu, pelacakan progres, stopwatch, dan musik latar.
- **Berbagi Deck:** atur deck menjadi publik atau privat dan bagikan deck publik melalui tautan dengan akses hanya-baca bagi pengguna lain.
- **Friends:** ikuti pengguna lain menggunakan WebID dan lihat deck publik milik mereka.
- **Clone Deck:** salin deck publik beserta kartu dan gambarnya ke Pod sendiri sebagai salinan yang terpisah dari deck asli.

## Menjalankan secara lokal

### Prasyarat

- Node.js 22 dan npm (versi Node yang digunakan workflow CI/deploy proyek).
- Akun pada provider Solid yang mendukung autentikasi browser dan Pod.

### Instalasi dan server pengembangan

Dari direktori proyek, jalankan:

```sh
npm install
npm run dev
```

Buka alamat lokal yang ditampilkan Vite di terminal (biasanya `http://localhost:5173`). Masuk menggunakan Solid provider. Kolom provider sudah diisi dengan `https://solidcommunity.net`, tetapi dapat diganti dengan provider lain yang kompatibel.

### Build dan pratinjau build

```sh
npm run build
npm run preview
```

Perintah `preview` menyajikan hasil build dari `dist/` secara lokal.

## Penyimpanan dan privasi

Semua deck disimpan di Pod pemilik pada `solidcard/decks/<nama-deck>/<nama-deck>.ttl`; gambar disimpan bersama file deck. Data deck dan kartu menggunakan format RDF/Turtle dengan istilah Schema.org. Aplikasi menemukan alamat Pod melalui WebID pengguna dan membaca/menulis data menggunakan sesi Solid yang terautentikasi.

Deck privat hanya dapat dibaca oleh pihak yang memiliki akses di Pod. Deck publik dapat dibaca siapa saja, tetapi aplikasi tidak memberikan akses tulis kepada orang lain. Hanya deck publik yang muncul di daftar publik yang digunakan untuk menampilkan deck pengguna yang diikuti. Menghapus deck juga menghapus gambar miliknya dan entri daftar publik; klon milik pengguna lain tetap ada.

## Teknologi

- React 19 dan JavaScript
- Vite
- `@inrupt/solid-client` dan `@inrupt/solid-client-authn-browser`
- GitHub Pages untuk hosting

## Deploy

Workflow GitHub Actions di `.github/workflows/deploy.yml` berjalan saat ada push ke branch `main` atau dijalankan manual. Workflow menginstal dependency, membangun aplikasi, dan menerbitkan `dist/` ke GitHub Pages. Untuk mengaktifkannya, atur **Settings → Pages → Build and deployment → Source** ke **GitHub Actions**.

Konfigurasi Vite menggunakan base path `/solid-cards/` untuk deployment GitHub Pages. Situs proyek tersedia di <https://plumz17.github.io/solid-cards/>.
