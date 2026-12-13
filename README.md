# Social Auto Upload

Sistem auto upload ke **Instagram, Facebook, TikTok, X, dan Threads**:
satu konten → dijadwalkan → otomatis diunggah ke banyak akun di latar belakang.

Login akun memakai **cookie sesi** dari browser. Upload dijalankan oleh **Chrome headless**
(tanpa jendela) di latar belakang, jadi tidak perlu API resmi tiap platform.

> ⚠️ Mengotomatiskan akun lewat sesi browser melanggar ketentuan sebagian platform dan bisa
> memicu verifikasi atau pembatasan akun. Pakai dengan wajar dan tanggung risikonya sendiri.
> Sistem ini **tidak** menembus captcha atau verifikasi: kalau platform memintanya, upload
> ditandai gagal (dengan screenshot) dan kamu menyelesaikannya manual di browser biasa.

## Arsitektur

```
 Dashboard (public/)
        │  REST API (Express)
        ▼
 ┌──────────────┐   simpan    ┌──────────────┐
 │  api/routes  │ ──────────▶ │  Database    │  Account (cookie terenkripsi), Post, PostTarget
 └──────────────┘             └──────┬───────┘
                                     │ polling tiap N detik
                              ┌──────▼───────┐
                              │  scheduler   │  ambil post yang jatuh tempo
                              └──────┬───────┘
                              ┌──────▼───────┐
                              │  publisher   │  paralel per platform, retry + backoff
                              └──────┬───────┘
                 ┌───────────────────┴────────────────────┐
          mode cookie (utama)                      mode token (opsional)
     browser/drivers/*.ts                         platforms/*.ts
     Chrome headless + cookie akun                API resmi tiap platform
```

## Struktur

```
prisma/schema.prisma        model Account, Post, PostTarget
public/                     dashboard web (HTML/CSS/JS tanpa build)
src/
  index.ts                  server + scheduler
  config.ts                 baca .env
  api/routes.ts             endpoint REST
  browser/
    cookies.ts              parser cookie (JSON export / string header) + cookie wajib
    runtime.ts              Chrome headless bersama, batas concurrency, unduh media, screenshot
    helpers.ts              deteksi login, klik/tunggu elemen, ketik teks
    drivers/*.ts            langkah upload per platform di web
  services/
    scheduler.ts            cari post yang jatuh tempo
    publisher.ts            unggah ke tiap target, retry, status akhir
    browserSession.ts       cek sesi & publish via browser, simpan cookie terbaru
  platforms/*.ts            adapter API resmi (mode token)
  utils/                    crypto (AES-256-GCM), http, logger
data/screenshots/           screenshot saat upload gagal
```

## Menjalankan

```powershell
npm install
copy .env.example .env      # lalu isi ENCRYPTION_KEY
npm run db:push
npm run dev
```

Buka http://localhost:3000.

- `DRY_RUN=true` (default): tidak ada yang diposting. Untuk akun cookie, browser tetap membuka
  platform dan **mengecek sesi**, lalu berhenti tepat sebelum memposting. Jadi post ke akun yang
  sesinya kedaluwarsa tetap tercatat gagal, sama seperti di mode live.
- `DRY_RUN=false`: posting sungguhan.
- `HEADLESS=true` (disarankan): posting berjalan di latar belakang dan browser tidak tampil di desktop.
  `HEADLESS=false` hanya untuk debugging, karena jendela browser akan terlihat.
- `MINIMIZED_PLATFORMS=x`: platform yang menolak browser headless dijalankan dengan Chrome sungguhan
  yang dibuka **di luar area layar** lalu diperkecil, sehingga tidak pernah tampil di desktop. Selama
  proses berjalan hanya ada ikon Chrome di taskbar, yang hilang sendiri setelah selesai. Jangan klik
  ikon itu saat sedang mengunggah.
- `BROWSER_CONCURRENCY=4`: jumlah unggahan browser yang berjalan bersamaan. Platform berbeda diproses
  paralel, tetapi akun-akun dari platform yang sama diunggah **bergantian**. Unggahan serentak dari satu
  IP ke satu platform terlihat seperti spam dan memicu verifikasi/captcha.
- `BROWSER_PER_PLATFORM=1`: berapa akun dari platform yang sama boleh diunggah bersamaan. `2` membuat
  3 akun Instagram selesai kira-kira dua kali lebih cepat, tetapi risiko captcha ikut naik.
- Lama posting: kartu di **Antrean & Riwayat** menampilkan stopwatch saat mengunggah dan langkah yang
  sedang berjalan. Setelah selesai, klik durasinya untuk melihat rincian waktu tiap langkah.
- `BROWSER_PUBLISH_TIMEOUT_SEC=300`: batas waktu menunggu upload selesai. Penolakan yang jelas, misalnya
  "Postingan Anda tidak bisa dibagikan" di Instagram atau permintaan verifikasi, langsung dianggap gagal
  tanpa menunggu batas waktu ini.
- `BROWSER_CHANNEL=chrome`: memakai Chrome yang sudah terpasang. Kosongkan untuk Chromium Playwright (`npx playwright install chromium`).

- `METRICS_INTERVAL_MIN=360`: insight (tayangan, suka, komentar, pengikut) diambil ulang tiap N menit; `0` = nonaktif
- `SESSION_CHECK_INTERVAL_MIN=360`: akun cookie yang validasi terakhirnya lebih lama dari N menit
  dicek ulang otomatis (dicek tiap 10 menit, pertama kali 1 menit setelah server menyala). `0` = nonaktif.
  Dengan `HEADLESS=false`, pengecekan ini membuka jendela Chrome sebentar.

## Akses dasbor (Owner, Admin & TOTP)

- Kunjungan pertama membuka halaman **Inisialisasi Sistem** untuk membuat akun **Owner**, lalu
  wajib mengaktifkan autentikasi dua langkah: pindai kode QR dengan Google Authenticator,
  Microsoft Authenticator, Authy, atau sejenisnya, lalu masukkan 6 digit kodenya.
- Setiap masuk: nama pengguna + kata sandi + kode TOTP. Lima kali gagal → akun dikunci 15 menit.
- Owner menambah maksimal **2 Admin** di menu **Manajemen Pengguna** dengan kata sandi sementara.
  Saat masuk pertama, Admin wajib mengganti kata sandi dan mengaktifkan TOTP.
- Owner dapat menonaktifkan, mereset kredensial (kata sandi + TOTP), atau menghapus Admin.
- **Lupa kata sandi** (Owner maupun Admin): klik **Lupa kata sandi?** di halaman masuk, isi nama
  pengguna, kata sandi baru, dan kode dari aplikasi autentikator. Semua sesi lama diakhiri, lalu
  langsung masuk. Jalur ini tetap bisa dipakai walau akun sedang terkunci karena salah kata sandi,
  tetapi punya batas sendiri: 5 kode salah → atur ulang dikunci 15 menit. Semua percobaan tercatat di log.
- Setiap kolom kata sandi punya tombol mata untuk menampilkan isinya sebelum dikirim.
- Kehilangan ponsel autentikator: Owner mereset Admin dari menu **Manajemen Pengguna**.

### Pemulihan akun Owner

Bila Owner lupa kata sandi **dan** kehilangan aplikasi autentikator, jalankan di komputer server:

```bash
npm run owner:reset
```

Perintah ini mencetak kata sandi sementara baru, menonaktifkan autentikator, dan mengakhiri semua
sesi Owner. Saat masuk berikutnya Owner wajib menetapkan kata sandi baru dan memindai ulang kode QR.
Data lain (akun media sosial, Admin, riwayat) tidak berubah.
- Sesi masuk berlaku 12 jam sejak aktivitas terakhir. Semua tindakan tercatat di **Log Aktivitas**.

## Ruang Kendali & peringatan sesi

- **Ruang Kendali** (halaman awal) menampilkan animasi kantor pixel art yang mengikuti kondisi
  sistem secara langsung:
  - satu meja per platform, dengan staf yang mengetik saat unggahan ke platform itu berjalan;
  - kurir yang membawa berkas dari meja antrean;
  - petugas yang memvalidasi sesi;
  - alarm merah saat ada sesi kedaluwarsa.
  - zona berlabel jelas: Ruang Konten, Meja Antrean, Lounge, Pantry, dan Pos Keamanan;
  - arahkan kursor (atau ketuk di ponsel) ke karakter untuk melihat peran dan tugasnya.
- Tampilannya HD: piksel tetap tajam di layar beresolusi tinggi, dan semua teks digambar pada
  resolusi layar. Di layar sempit, label nama dan zona disembunyikan agar tidak bertumpuk.
- Aset kantor dan karakter berasal dari [Pixel Agents](https://github.com/pixel-agents-hq/pixel-agents)
  (lisensi MIT, © Pablo De Lucca; karakter berbasis *Metro City* oleh JIK-A-4). Salinan lisensinya
  ada di `public/office/LICENSE-pixel-agents.txt`.
- Halaman ini juga memuat ringkasan angka, daftar antrean, dan aktivitas terkini.
- Saat sesi akun kedaluwarsa, muncul spanduk peringatan merah di atas semua halaman, angka pada menu
  **Manajemen Akun**, dan angka di judul tab peramban. Spanduk juga menyebut jumlah publikasi
  terjadwal dalam 24 jam yang berpotensi gagal.

## Menambahkan akun (cookie)

1. Login ke platform di Chrome seperti biasa.
2. Di menu **Manajemen Akun**, pilih tab platform. Form menampilkan satu kolom per token dengan judul
   nama token platform itu (mis. TikTok: `sessionid`; Facebook: `c_user`, `xs`) dan contoh formatnya.
   - **Isi per token (default):** F12 → *Application* → *Cookies* → situsnya, cari nama token di
     kolom *Name*, salin isi *Value* ke kolom yang judulnya sama. Tanda kutip atau awalan `nama=`
     yang ikut tersalin dibuang otomatis.
   - **Tempel semua:** ekstensi *Cookie-Editor* → *Export → JSON*, atau string `nama=nilai; nama2=nilai2`.
3. Klik **Simpan & Validasi Sesi**.

Daftar akun dikelompokkan per tab platform (plus tab **Perlu tindakan** untuk sesi bermasalah)
dan dapat dicari berdasarkan nama, ID, atau platform.

| Platform | Cookie wajib | Catatan |
|---|---|---|
| Instagram | `sessionid` | Sertakan `ds_user_id` & `csrftoken` kalau ada |
| Facebook | `c_user`, `xs` | Posting ke profil yang aktif di sesi; opsi `pageUrl` untuk Page |
| TikTok | `sessionid` | Web hanya mendukung **video** |
| X | `auth_token` | X menolak Chrome headless (HTTP 403), jadi dijalankan dengan jendela diperkecil (`MINIMIZED_PLATFORMS`) |
| Threads | `sessionid` | Ambil dari threads.com |

Cookie disimpan **terenkripsi** dan tidak pernah dikirim balik ke dashboard. Setelah tiap
upload, cookie terbaru dari platform disimpan lagi supaya sesi awet. Kalau sesi kedaluwarsa,
cukup tempel cookie baru untuk akun yang sama; akun diperbarui, bukan diduplikasi.

## Upload media dari dashboard

Di **Buat Post**, tarik & lepas foto/video ke area Media (atau klik untuk memilih). File
dikirim ke server dengan progress bar, lalu tampil sebagai thumbnail bernomor. Urutan bisa
digeser (‹ ›); urutan ini dipakai untuk carousel. Tombol kirim terkunci sampai semua file selesai.

- File disimpan di `data/uploads/` dan dipakai langsung oleh browser saat mengunggah ke platform.
- Batas ukuran per file: `MAX_UPLOAD_MB` (default 500).
- Media dari URL tetap bisa ditambahkan lewat **Tambah dari URL**.
- Akun **mode token** (API resmi) butuh URL publik, jadi tidak bisa memakai file upload.
- File tidak dihapus otomatis setelah diposting. Bersihkan `data/uploads/` sesekali kalau penuh.

## Caption: Manual atau Dibuat AI

Di **Publikasi Baru**, kolom caption punya dua pilihan:

1. **Manual** — tulis sendiri seperti biasa.
2. **Dibuat AI** — isi arahan singkat (opsional), pilih gaya bahasa, bahasa, tagar/emoji, lalu klik
   **Buat Caption**. Claude menulis caption dari judul, arahan, dan foto yang sudah diunggah
   (maks. 3 foto, video dilewati). Panjangnya mengikuti batas platform tujuan yang paling ketat
   (mis. X 280, Threads 500). Hasilnya masuk ke kolom caption dan tetap bisa disunting;
   klik **Buat Ulang** untuk versi lain.

Mengaktifkan: isi `ANTHROPIC_API_KEY` di `.env` (kunci dari console.anthropic.com), lalu jalankan ulang
server. Model default `claude-opus-5-5` (ubah lewat `AI_CAPTION_MODEL`). Setiap pembuatan caption
memakai kuota API berbayar dan tercatat di Log Aktivitas sebagai "Caption AI". Foto yang dipilih
dikirim ke API Anthropic untuk dibaca.

## Insight Konten

Halaman **Insight Konten** menampilkan kinerja konten yang sudah terbit:

- **Kartu ringkas:** tayangan baru, interaksi baru (suka + komentar + dibagikan + disimpan), rasio interaksi, jumlah konten terbit, dan total pengikut. Tiap angka dibandingkan dengan periode sebelumnya (7, 30, atau 90 hari).
- **Grafik:** tayangan harian, interaksi harian per jenis, dan interaksi per platform.
- **Waktu terbit terbaik:** peta hari × jam (WIB) berdasarkan rata-rata interaksi per konten.
- **Pengikut per akun** beserta trennya.
- **Tabel konten teratas**, dan data harian dalam bentuk tabel.

Kartu di Antrean & Riwayat juga menampilkan angka ringkas per kanal.

**Cara data diambil.** Sistem membuka halaman profil masing-masing akun dengan cookie yang sama dengan yang dipakai untuk mengunggah. Untuk TikTok yang dibuka adalah halaman TikTok Studio › Postingan. Sistem hanya membaca postingan terbaru beserta angkanya, tanpa menyukai, berkomentar, atau memposting apa pun. Postingan dicocokkan dengan publikasi di dasbor berdasarkan teks caption dan waktu terbit. Setelah cocok, tautan asli postingan tersimpan sehingga tombol "Lihat ↗" langsung membuka postingan tersebut.

- **Otomatis:** tiap `METRICS_INTERVAL_MIN` menit (bawaan 360). Isi `0` untuk menonaktifkan. Pengambilan berjalan satu akun per satu waktu dan tidak mengganggu akun yang sedang mengunggah.
- **Manual:** tombol **Perbarui data** di halaman Insight.
- Bila `HEADLESS=false`, pengambilan memakai jendela yang langsung diperkecil agar tidak mengganggu.
- Grafik pertumbuhan terisi setelah data diambil beberapa kali, karena tiap pengambilan menyimpan satu titik riwayat.

**Angka yang tersedia per platform**

| Platform | Tayangan | Suka | Komentar | Dibagikan | Disimpan | Pengikut |
|---|---|---|---|---|---|---|
| Instagram | bila ditampilkan web | ✓ | ✓ | – | – | ✓ |
| Facebook (terbatas) | video | reaksi | ✓ | ✓ | – | – |
| TikTok | ✓ | ✓ | ✓ | – | – | – |
| X | ✓ | ✓ | balasan | repost + kutipan | markah | ✓ |
| Threads | – | ✓ | balasan | repost + kutipan | – | ✓ |

Hanya postingan terbaru di halaman profil yang terbaca (kira-kira 10–30 per akun). Konten lama yang tidak lagi tampil tetap menyimpan angka terakhirnya. Postingan yang dipantau maksimal 90 hari setelah terbit.


### Analisis & rekomendasi

Halaman Insight dibagi menjadi lima tab:

| Tab | Isi |
| --- | --- |
| Ringkasan & Temuan | Temuan otomatis (positif, perlu perhatian, peluang, catatan) beserta saran tindakan dan tingkat keyakinan, grafik tayangan & interaksi harian, interaksi per platform |
| Konten | Rata-rata interaksi per format (video/gambar/carousel/teks) dan per panjang caption, jumlah konten terbit per hari, peta waktu terbit terbaik, tabel konten teratas + **Unduh CSV** |
| Kanal & Akun | Tabel perbandingan platform, kinerja per akun, pengikut, dan keandalan publikasi (berhasil/gagal/menunggu + penyebab gagal terbanyak) |
| Tim | Jumlah publikasi dan rata-rata interaksi per pembuat konten |
| Manfaat Data | Ringkasan apa yang bisa dipakai pemilik akun/perusahaan dari data ini: prioritas kanal & anggaran, jadwal terbit, format konten, pertumbuhan merek, evaluasi tim, risiko operasional, dan laporan berkala |

File **Unduh CSV** menyesuaikan pengaturan wilayah: di Excel berformat Indonesia (pemisah `;`, desimal `,`) setiap nilai langsung masuk ke kolomnya sendiri. Tanggal berformat `YYYY-MM-DD HH:mm`, dan kolom Tautan berisi rumus `HYPERLINK` sehingga bisa diklik.

Animasi dasbor (`public/motion.js`): indikator tab yang meluncur, panel tab bergeser sesuai arah (pola *shared axis* Material 3), kartu muncul berurutan saat digulir, grafik tumbuh dari garis dasar, dan angka KPI bergulir naik. Semua animasi otomatis mati bila "kurangi gerakan" dinyalakan di sistem operasi.

Temuan dihitung di `src/services/insightAnalysis.ts`. Selama data masih sedikit (kurang dari 6 konten terbaca atau terbit di kurang dari 4 hari berbeda), semua temuan pola ditandai "Petunjuk awal".

## CS WhatsApp (bot menu)

Menu **CS WhatsApp** di dasbor:

1. **Koneksi WhatsApp**: klik *Tautkan WhatsApp*, lalu di HP nomor CS buka *Perangkat tertaut → Tautkan
   perangkat* dan pindai QR. Sesi tersimpan di `data/wa-auth`, jadi bot tersambung lagi otomatis saat server
   dinyalakan. Pakai nomor khusus CS (disarankan WhatsApp Business). Penautan ini tidak resmi (seperti
   WhatsApp Web), jadi jangan dipakai untuk kirim pesan massal.
2. **Pengaturan Bot**: nomor WA CS, pesan pembuka, sapaan (`{salam}`, `{nama}`, `{bisnis}`), daftar menu
   bernomor beserta jawabannya, dan opsi *Teruskan ke admin* per menu.
3. **Tautan CS untuk Klien**: tautan `wa.me` yang membuka WhatsApp dengan pesan pembuka sudah terisi, halaman
   `/cs` (bisa dibuka tanpa login), dan kode tombol untuk website. Halaman `/cs` baru bisa diakses klien bila
   server dipasang di domain publik; tautan `wa.me` bisa langsung dibagikan.
4. **Simulator Chat**: mencoba bot tanpa mengirim apa pun ke WhatsApp.

Alur bot: pesan pertama/sapaan/pesan pembuka → sapaan + menu. Balasan angka atau judul menu → jawaban menu.
`0` atau `menu` → kembali ke menu. Menu *Teruskan ke admin* membuat bot diam di chat itu (tercatat di Log
Aktivitas dan badge menu CS) sampai admin selesai atau chat sepi sesuai pengaturan. Bila admin membalas
sendiri dari HP, bot juga otomatis diam di chat tersebut.

## API

| Endpoint | Fungsi |
|---|---|
| `GET /api/platforms` | batasan & cookie wajib tiap platform |
| `POST /api/accounts` | `{platform, name, cookies}` (atau `{platform, name, externalId, accessToken}` untuk mode token) |
| `GET /api/accounts` | daftar akun + status sesi |
| `POST /api/accounts/:id/check` | cek ulang sesi (di latar belakang) |
| `DELETE /api/accounts/:id` | hapus akun |
| `POST /api/uploads` | upload file (body = isi file, header `Content-Type` & `X-Filename`) → `{url, type}` |
| `DELETE /api/uploads/:name` | hapus file yang batal dipakai |
| `POST /api/posts` | buat & jadwalkan post; `media[].url` boleh URL http(s) atau `/uploads/...` |
| `GET /api/posts`, `GET /api/posts/:id` | status per platform |
| `DELETE /api/posts/:id` | batalkan post yang belum diproses |
| `GET /api/alerts` | akun bersesi bermasalah, publikasi berisiko, jumlah kegagalan 24 jam |
| `GET /api/overview` | data Ruang Kendali: proses berjalan, antrean, statistik hari ini, aktivitas terkini |
| `GET /api/activity?limit&level` | log aktivitas |
| `GET /api/captions/ai-status` | apakah caption AI aktif |
| `POST /api/captions/generate` | `{title, brief?, tone, language, platforms[], hashtags, emoji, media[]}` → `{caption, maxChars}` |
| `/api/auth/*` | `status`, `setup`, `login`, `enroll`, `logout`, `me`, `password` |
| `POST /api/auth/recover` | atur ulang kata sandi memakai kode autentikator |
| `GET /api/insights?days=7\|30\|90&platform=&accountId=` | ringkasan insight (KPI, grafik harian, per platform, konten teratas, waktu terbaik, pengikut) |
| `GET /api/insights/status` | status pengambilan insight |
| `POST /api/insights/refresh` | ambil ulang insight semua akun aktif (latar belakang) |
| `/api/users` | (Owner) daftar, tambah, ubah status, reset, hapus Admin |

Semua endpoint selain `/api/auth/*` dan `/health` memerlukan sesi masuk (cookie `pp_session`).
`POST /api/posts` kini mewajibkan `title` (judul konten).

Riwayat publikasi menampilkan judul, pemutar video/gambar yang diunggah, pembuat, dan tautan per
platform. X dan Threads memberikan tautan langsung ke postingan. Instagram, Facebook, dan TikTok
tidak menampilkan tautan postingan setelah unggah via web, sehingga tautan mengarah ke profil akun.

## Catatan penting

- **Selektor UI bisa berubah.** Driver mencari tombol berdasarkan teks/label (Inggris & Indonesia).
  Kalau platform mengganti tampilannya, upload gagal dengan pesan "Tidak menemukan …" plus
  screenshot; perbaiki selektornya di `src/browser/drivers/<platform>.ts`.
- Komputer/server harus menyala saat jadwal tiba.

## Langkah berikutnya

1. Hapus otomatis file upload lama yang sudah diposting.
2. Opsi privasi TikTok & posting sebagai Facebook Page lewat dashboard.
3. Jalankan sebagai service Windows / pm2 supaya otomatis jalan saat komputer menyala.
4. Kalender konten & preview per platform.
