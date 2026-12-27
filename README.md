# Website Audit Pro

Tool audit website untuk portfolio [Idin Iskandar, S.Kom](https://www.idindev.my.id).
Pengunjung memasukkan URL, lalu mesin audit di latar belakang membuka situs tersebut
dengan browser sungguhan dan menghasilkan laporan: skor performa, SEO, keamanan,
dan best practices, screenshot desktop & HP, preview Open Graph, temuan, rekomendasi,
serta laporan PDF/JSON yang bisa diunduh dan dibagikan lewat link.

Skor dihitung transparan dari temuan audit di laporan — bukan skor Lighthouse.

## Cara kerja

1. Web (Vite + React, deploy di Vercel) menerima URL.
2. `api/audit.js` memvalidasi URL, membatasi laju per IP, lalu men-trigger
   GitHub Actions `workflow_dispatch` (`.github/workflows/audit.yml`).
3. Mesin GitHub menjalankan `engine/audit.mjs` (Node + Playwright/Chromium):
   cek redirect & header keamanan, parsing SEO/Open Graph, screenshot desktop
   1440×900 dan HP 390×844, metrik muat/LCP/CLS, error console, dan link rusak.
4. Hasil diterbitkan workflow ke branch `results` di folder `results/<job_id>/`.
5. Web melakukan polling `api/status.js`, yang membaca `report.json` dari branch
   `results` (atau status workflow bila laporan belum terbit), lalu menampilkan hasil.

Karena mesinnya antre di GitHub Actions, audit tidak instan — biasanya selesai
dalam beberapa menit. Hanya website publik http/https yang bisa diaudit;
alamat localhost/IP privat ditolak di API dan di mesin (proteksi SSRF).

## Struktur

```
index.html                  halaman utama + meta Open Graph
src/                        frontend React (App.jsx, styles.css, main.jsx)
api/audit.js                POST {url} -> trigger workflow_dispatch
api/status.js               GET ?job= -> status / laporan hasil
engine/audit.mjs            mesin audit (Playwright)
engine/package.json         dependensi mesin
.github/workflows/audit.yml workflow mesin audit + publish branch results
```

## Menjalankan lokal

```bash
npm install
npm run dev          # frontend saja; /api butuh Vercel
npm run build        # build produksi

cd engine
npm install
npx playwright install chromium
node audit.mjs https://www.idindev.my.id job-contoh123
# hasil di ../results/job-contoh123/
```

## Konfigurasi deploy

- Repo GitHub: `idinlabs-dev/website-audit-pro` (public), branch `main`.
- Vercel: import repo ini (preset Vite). Environment variable yang wajib:
  - `GITHUB_TOKEN` — token GitHub dengan izin menjalankan workflow di repo ini
    (fine-grained PAT: Actions read/write pada repo tersebut). Token hanya dipakai
    di serverless function, tidak pernah dikirim ke browser.
- Tanpa `GITHUB_TOKEN`, `api/audit.js` membalas 503 secara jujur
  ("Trigger belum dikonfigurasi") dan tidak berpura-pura menjalankan audit.

## Batas yang disengaja

- Maksimal 5 audit per IP per 10 menit (rate limit di memori serverless).
- Satu audit berjalan pada satu waktu (concurrency queue di workflow).
- Timeout mesin 12 menit per audit.
