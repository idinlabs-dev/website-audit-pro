// Website Audit Pro — mesin audit.
// Jalan di GitHub Actions (atau lokal): node audit.mjs <url> <job_id>
// Output: ../results/<job_id>/ {report.json, report.html, report.pdf, desktop.png, mobile.png}
// Skor dihitung sendiri dari temuan (transparan), bukan Lighthouse.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const [rawUrl, jobId] = process.argv.slice(2);
const JOB_RE = /^[A-Za-z0-9_-]{6,64}$/;

if (!rawUrl || !jobId || !JOB_RE.test(jobId)) {
  console.error('Pemakaian: node audit.mjs <url> <job_id>');
  process.exit(2);
}

let target;
try {
  target = new URL(rawUrl);
  if (!['http:', 'https:'].includes(target.protocol)) throw new Error('skema');
} catch {
  console.error('URL tidak valid, hanya http/https yang diterima.');
  process.exit(2);
}

const engineDir = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(engineDir, '..', 'results', jobId);

// ---------- SSRF guard ----------
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 10 || a === 127 || a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIp(mapped[1]);
  return false;
}

async function assertPublicHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error(`Hostname ${host} ditolak (bukan alamat publik).`);
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error(`IP ${host} ditolak (alamat privat).`);
    return;
  }
  const records = await lookup(host, { all: true });
  if (!records.length) throw new Error(`Hostname ${host} tidak ditemukan (DNS gagal).`);
  for (const r of records) {
    if (isPrivateIp(r.address)) {
      throw new Error(`Hostname ${host} mengarah ke IP privat, audit ditolak.`);
    }
  }
}

// ---------- helpers ----------
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 WebsiteAuditPro/1.0';

async function fetchTimeout(url, { timeout = 15000, ...opts } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    return await fetch(url, {
      redirect: 'manual',
      signal: ctrl.signal,
      headers: { 'user-agent': UA, 'accept-encoding': 'gzip, br', ...(opts.headers || {}) },
      ...opts,
    });
  } finally {
    clearTimeout(timer);
  }
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ')
    .trim();
}

function metaContent(html, attr, value) {
  const re = new RegExp(`<meta[^>]+${attr}\\s*=\\s*["']${value}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  if (!tag) return null;
  return decodeEntities(tag.match(/content\s*=\s*["']([^"']*)["']/i)?.[1] ?? '') || null;
}

function linkHref(html, rel) {
  const tags = html.match(/<link[^>]*>/gi) || [];
  for (const tag of tags) {
    const relVal = tag.match(/rel\s*=\s*["']([^"']*)["']/i)?.[1]?.toLowerCase() || '';
    if (relVal.split(/\s+/).includes(rel)) {
      return tag.match(/href\s*=\s*["']([^"']*)["']/i)?.[1] || null;
    }
  }
  return null;
}

// Browser menghormati env proxy bila ada (mis. jaringan lokal di belakang proxy);
// di GitHub Actions tidak ada env ini sehingga koneksi langsung.
async function launchBrowser() {
  const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  let proxy;
  if (proxyUrl) {
    try {
      const p = new URL(proxyUrl);
      proxy = {
        server: `${p.protocol}//${p.host}`,
        ...(p.username ? { username: decodeURIComponent(p.username) } : {}),
        ...(p.password ? { password: decodeURIComponent(p.password) } : {}),
        bypass: process.env.NO_PROXY || process.env.no_proxy || 'localhost,127.0.0.1',
      };
    } catch { /* env proxy rusak, abaikan */ }
  }
  return chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    ...(proxy ? { proxy } : {}),
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  });
}

const fmtBytes = (n) =>
  n == null ? '-' : n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : `${Math.round(n / 1024)} KB`;
const fmtMs = (n) => (n == null ? '-' : n >= 1000 ? `${(n / 1000).toFixed(2)} detik` : `${Math.round(n)} ms`);

// ---------- temuan & skor ----------
const findings = [];
const deductions = { performance: 0, seo: 0, security: 0, best_practices: 0 };
function finding(category, status, title, detail, deduct = 0, recommendation = null) {
  findings.push({ category, status, title, detail });
  if (status !== 'pass') deductions[category] += deduct;
  if (recommendation && status !== 'pass') recommendations.push(recommendation);
}
const recommendations = [];

// ---------- audit utama ----------
async function runAudit() {
  await assertPublicHost(target.hostname);

  // 1) Fetch manual + redirect chain
  const redirects = [];
  let current = target.href;
  let response = null;
  const fetchStart = Date.now();
  for (let i = 0; i <= 5; i++) {
    response = await fetchTimeout(current, { timeout: 20000 });
    const loc = response.headers.get('location');
    if ([301, 302, 303, 307, 308].includes(response.status) && loc) {
      const next = new URL(loc, current);
      if (!['http:', 'https:'].includes(next.protocol)) throw new Error('Redirect ke skema tidak aman ditolak.');
      await assertPublicHost(next.hostname);
      redirects.push({ from: current, to: next.href, status: response.status });
      current = next.href;
      continue;
    }
    break;
  }
  const responseMs = Date.now() - fetchStart;
  const finalUrl = current;
  const headers = Object.fromEntries(response.headers.entries());
  const buf = Buffer.from(await response.arrayBuffer());
  const html = buf.subarray(0, 2 * 1024 * 1024).toString('utf8');
  const isHttps = finalUrl.startsWith('https://');

  // 2) SEO dari HTML
  const title = decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '') || null;
  const description = metaContent(html, 'name', 'description');
  const canonical = linkHref(html, 'canonical');
  const viewport = metaContent(html, 'name', 'viewport');
  const lang = html.match(/<html[^>]+lang\s*=\s*["']([^"']+)["']/i)?.[1] || null;
  const charset =
    html.match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)?.[1] ||
    metaContent(html, 'http-equiv', 'content-type')?.match(/charset=([\w-]+)/i)?.[1] ||
    null;
  const og = {
    title: metaContent(html, 'property', 'og:title'),
    description: metaContent(html, 'property', 'og:description'),
    image: metaContent(html, 'property', 'og:image'),
    url: metaContent(html, 'property', 'og:url'),
    type: metaContent(html, 'property', 'og:type'),
  };
  if (og.image) { try { og.image = new URL(og.image, finalUrl).href; } catch { /* biarkan */ } }
  const twitterCard = metaContent(html, 'name', 'twitter:card');
  const favicon = linkHref(html, 'icon') || linkHref(html, 'shortcut') || '/favicon.ico';
  const h1Count = (html.match(/<h1[\s>]/gi) || []).length;
  const imgTags = html.match(/<img[^>]*>/gi) || [];
  const imgNoAlt = imgTags.filter((t) => !/alt\s*=\s*["'][^"']+["']/i.test(t)).length;
  const hasDoctype = /^\s*<!doctype html>/i.test(html);

  const origin = new URL(finalUrl).origin;
  const [robotsRes, sitemapRes] = await Promise.all([
    fetchTimeout(`${origin}/robots.txt`, { timeout: 8000 }).catch(() => null),
    fetchTimeout(`${origin}/sitemap.xml`, { timeout: 8000 }).catch(() => null),
  ]);
  const hasRobots = robotsRes?.status === 200;
  const hasSitemap = sitemapRes?.status === 200;

  // 3) Link internal (maks 15)
  const hrefs = [...html.matchAll(/<a[^>]+href\s*=\s*["']([^"'#]+)["']/gi)].map((m) => m[1]);
  const internal = [];
  const seen = new Set();
  for (const h of hrefs) {
    try {
      const u = new URL(h, finalUrl);
      if (u.origin !== origin || !['http:', 'https:'].includes(u.protocol)) continue;
      u.hash = '';
      if (seen.has(u.href) || u.href === finalUrl) continue;
      seen.add(u.href);
      internal.push(u.href);
      if (internal.length >= 15) break;
    } catch { /* abaikan href rusak */ }
  }
  const brokenLinks = [];
  await Promise.all(internal.map(async (link) => {
    try {
      let r = await fetchTimeout(link, { method: 'HEAD', timeout: 6000 });
      if (r.status === 405 || r.status === 501) r = await fetchTimeout(link, { timeout: 6000 });
      if (r.status >= 400) brokenLinks.push({ url: link, status: r.status });
    } catch {
      brokenLinks.push({ url: link, status: 0 });
    }
  }));

  // 4) Playwright: screenshot + metrik
  const browser = await launchBrowser();
  let desktop = null;
  let mobile = null;
  try {
    desktop = await capturePage(browser, finalUrl, {
      viewport: { width: 1440, height: 900 },
      userAgent: UA,
      shotPath: path.join(outDir, 'desktop.png'),
    });
    mobile = await capturePage(browser, finalUrl, {
      viewport: { width: 390, height: 844 },
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      isMobile: true,
      shotPath: path.join(outDir, 'mobile.png'),
    });
  } finally {
    await browser.close().catch(() => {});
  }

  // ---------- penilaian ----------
  // Keamanan
  const sec = {
    https: isHttps,
    hsts: Boolean(headers['strict-transport-security']),
    csp: Boolean(headers['content-security-policy']),
    x_content_type_options: (headers['x-content-type-options'] || '').toLowerCase().includes('nosniff'),
    frame_protection:
      Boolean(headers['x-frame-options']) ||
      (headers['content-security-policy'] || '').includes('frame-ancestors'),
    referrer_policy: Boolean(headers['referrer-policy']),
    permissions_policy: Boolean(headers['permissions-policy']),
    server: headers['server'] || null,
  };
  finding('security', isHttps ? 'pass' : 'fail', 'HTTPS',
    isHttps ? 'Situs dilayani lewat HTTPS terenkripsi.' : 'Situs masih HTTP tanpa enkripsi.',
    40, 'Aktifkan HTTPS (sertifikat gratis dari Let\u2019s Encrypt) dan redirect semua HTTP ke HTTPS.');
  if (isHttps) {
    finding('security', sec.hsts ? 'pass' : 'warn', 'HSTS (Strict-Transport-Security)',
      sec.hsts ? 'Header HSTS aktif, browser dipaksa selalu HTTPS.' : 'Header HSTS belum ada.',
      12, 'Tambahkan header Strict-Transport-Security agar browser selalu memakai HTTPS.');
  }
  finding('security', sec.csp ? 'pass' : 'warn', 'Content-Security-Policy',
    sec.csp ? 'Header CSP aktif, membatasi sumber script/style.' : 'Header CSP belum ada, risiko XSS lebih besar.',
    15, 'Tambahkan Content-Security-Policy untuk membatasi sumber script dan style yang boleh dimuat.');
  finding('security', sec.x_content_type_options ? 'pass' : 'warn', 'X-Content-Type-Options',
    sec.x_content_type_options ? 'nosniff aktif.' : 'Header nosniff belum ada.',
    10, 'Tambahkan header X-Content-Type-Options: nosniff.');
  finding('security', sec.frame_protection ? 'pass' : 'warn', 'Proteksi clickjacking',
    sec.frame_protection ? 'Situs tidak bisa sembarangan di-embed dalam iframe.' : 'Tidak ada X-Frame-Options / frame-ancestors.',
    10, 'Tambahkan X-Frame-Options atau CSP frame-ancestors untuk mencegah clickjacking.');
  finding('security', sec.referrer_policy ? 'pass' : 'warn', 'Referrer-Policy',
    sec.referrer_policy ? 'Header Referrer-Policy aktif.' : 'Header Referrer-Policy belum ada.',
    6, 'Tambahkan Referrer-Policy (mis. strict-origin-when-cross-origin).');
  finding('security', sec.permissions_policy ? 'pass' : 'warn', 'Permissions-Policy',
    sec.permissions_policy ? 'Header Permissions-Policy aktif.' : 'Header Permissions-Policy belum ada.',
    5, 'Tambahkan Permissions-Policy untuk membatasi akses kamera/mikrofon/lokasi.');
  const serverLeaksVersion = sec.server && /\d/.test(sec.server);
  finding('security', serverLeaksVersion ? 'warn' : 'pass', 'Header Server',
    sec.server ? `Server mengumumkan: ${sec.server}` : 'Header Server tidak mengumumkan detail.',
    5, 'Sembunyikan versi server dari header Server agar tidak memudahkan penyerang.');

  // SEO
  if (response.status !== 200) {
    finding('seo', 'fail', 'Status HTTP halaman utama',
      `Halaman utama membalas status ${response.status}, bukan 200.`, 30,
      'Pastikan halaman utama membalas status 200 OK.');
  } else {
    finding('seo', 'pass', 'Status HTTP halaman utama', 'Halaman utama membalas 200 OK.');
  }
  finding('seo', !title ? 'fail' : title.length < 10 || title.length > 60 ? 'warn' : 'pass', 'Judul halaman (title)',
    title ? `\u201C${title}\u201D (${title.length} karakter).` : 'Tidak ada tag <title>.',
    !title ? 25 : 8, 'Buat title 10\u201360 karakter yang menjelaskan isi halaman dan mengandung kata kunci utama.');
  finding('seo', !description ? 'fail' : description.length < 50 || description.length > 160 ? 'warn' : 'pass', 'Meta description',
    description ? `${description.length} karakter.` : 'Tidak ada meta description.',
    !description ? 20 : 7, 'Tulis meta description 50\u2013160 karakter yang mengundang klik dari hasil pencarian.');
  finding('seo', canonical ? 'pass' : 'warn', 'Canonical URL',
    canonical ? `Canonical: ${canonical}` : 'Tidak ada link canonical.',
    8, 'Tambahkan link canonical untuk mencegah duplikasi konten di mesin pencari.');
  finding('seo', viewport ? 'pass' : 'fail', 'Viewport mobile',
    viewport ? 'Meta viewport ada, tampilan HP menyesuaikan.' : 'Tidak ada meta viewport, tampilan HP akan mengecil.',
    12, 'Tambahkan <meta name="viewport" content="width=device-width, initial-scale=1">.');
  finding('seo', lang ? 'pass' : 'warn', 'Bahasa halaman (lang)',
    lang ? `lang="${lang}".` : 'Atribut lang pada <html> belum ada.',
    5, 'Tambahkan atribut lang pada tag <html>, mis. lang="id".');
  finding('seo', charset ? 'pass' : 'warn', 'Charset',
    charset ? `Charset ${charset}.` : 'Charset belum dinyatakan.',
    5, 'Nyatakan <meta charset="UTF-8"> di awal <head>.');
  const ogCount = [og.title, og.description, og.image].filter(Boolean).length;
  finding('seo', ogCount === 3 ? 'pass' : ogCount === 0 ? 'fail' : 'warn', 'Open Graph (preview sosmed)',
    ogCount === 3 ? 'og:title, og:description, dan og:image lengkap.' : `Baru ${ogCount} dari 3 tag Open Graph utama yang ada.`,
    ogCount === 0 ? 10 : 5, 'Lengkapi og:title, og:description, dan og:image agar link tampil menarik saat dibagikan.');
  finding('seo', twitterCard ? 'pass' : 'warn', 'Twitter Card',
    twitterCard ? `twitter:card = ${twitterCard}.` : 'Tidak ada meta twitter:card.',
    4, 'Tambahkan meta twitter:card agar preview di X/Twitter tampil besar.');
  finding('seo', favicon ? 'pass' : 'warn', 'Favicon',
    favicon ? 'Favicon terpasang.' : 'Favicon belum terpasang.',
    4, 'Pasang favicon agar tab browser dan hasil pencarian terlihat profesional.');
  finding('seo', h1Count === 1 ? 'pass' : h1Count === 0 ? 'fail' : 'warn', 'Heading H1',
    h1Count === 1 ? 'Tepat satu H1.' : h1Count === 0 ? 'Tidak ada H1 di halaman.' : `Ada ${h1Count} H1, sebaiknya satu.`,
    h1Count === 0 ? 12 : 6, 'Gunakan tepat satu H1 yang menjelaskan topik utama halaman.');
  finding('seo', imgTags.length === 0 || imgNoAlt === 0 ? 'pass' : 'warn', 'Alt text gambar',
    imgTags.length === 0 ? 'Tidak ada gambar <img> di halaman.' : `${imgNoAlt} dari ${imgTags.length} gambar tanpa alt text.`,
    imgTags.length ? Math.min(10, Math.round((imgNoAlt / imgTags.length) * 10)) : 0,
    'Isi alt text pada semua gambar untuk aksesibilitas dan SEO gambar.');
  finding('seo', hasRobots ? 'pass' : 'warn', 'robots.txt',
    hasRobots ? 'robots.txt ditemukan.' : 'robots.txt tidak ditemukan.',
    4, 'Buat file robots.txt di root domain.');
  finding('seo', hasSitemap ? 'pass' : 'warn', 'sitemap.xml',
    hasSitemap ? 'sitemap.xml ditemukan.' : 'sitemap.xml tidak ditemukan.',
    6, 'Buat sitemap.xml dan daftarkan ke Google Search Console.');

  // Performa
  if (desktop?.navError) {
    finding('performance', 'fail', 'Browser gagal memuat halaman penuh',
      `Browser audit tidak berhasil membuka halaman: ${desktop.navError.split('\n')[0]}`,
      30, 'Pastikan situs bisa dibuka browser dari internet publik tanpa blokir bot yang berlebihan.');
  }
  const loadMs = desktop?.navError ? null : desktop?.loadMs ?? null;
  finding('performance', loadMs == null ? 'warn' : loadMs <= 2000 ? 'pass' : loadMs <= 3500 ? 'warn' : 'fail', 'Waktu muat halaman',
    `Halaman selesai dimuat dalam ${fmtMs(loadMs)} (desktop).`,
    loadMs == null ? 10 : loadMs > 6000 ? 35 : loadMs > 3500 ? 20 : loadMs > 2000 ? 10 : 0,
    'Percepat muat halaman: kompres gambar, kurangi script berat, dan pakai caching/CDN.');
  const ttfb = desktop?.ttfbMs ?? responseMs;
  finding('performance', ttfb <= 800 ? 'pass' : ttfb <= 1800 ? 'warn' : 'fail', 'Waktu respons server (TTFB)',
    `Byte pertama diterima dalam ${fmtMs(ttfb)}.`,
    ttfb > 1800 ? 20 : ttfb > 800 ? 10 : 0,
    'Percepat respons server: caching halaman, hosting lebih dekat ke pengunjung, atau CDN.');
  const totalBytes = desktop?.totalBytes ?? buf.length;
  finding('performance', totalBytes <= 1.2 * 1048576 ? 'pass' : totalBytes <= 2.5 * 1048576 ? 'warn' : 'fail', 'Ukuran total halaman',
    `Total unduhan halaman sekitar ${fmtBytes(totalBytes)} dari ${desktop?.requests ?? '-'} request.`,
    totalBytes > 5 * 1048576 ? 25 : totalBytes > 2.5 * 1048576 ? 15 : totalBytes > 1.2 * 1048576 ? 7 : 0,
    'Kecilkan ukuran halaman: kompres gambar ke WebP, minify CSS/JS, hapus aset tak terpakai.');
  const reqCount = desktop?.requests ?? 0;
  finding('performance', reqCount <= 70 ? 'pass' : reqCount <= 120 ? 'warn' : 'fail', 'Jumlah request',
    `${reqCount} request untuk memuat halaman.`,
    reqCount > 120 ? 15 : reqCount > 70 ? 8 : 0,
    'Kurangi jumlah request dengan menggabungkan file dan menunda script non-kritis.');
  if (desktop?.lcpMs != null) {
    finding('performance', desktop.lcpMs <= 2500 ? 'pass' : desktop.lcpMs <= 4000 ? 'warn' : 'fail', 'Largest Contentful Paint (LCP)',
      `Konten terbesar tampil dalam ${fmtMs(desktop.lcpMs)}.`,
      desktop.lcpMs > 4000 ? 20 : desktop.lcpMs > 2500 ? 10 : 0,
      'Percepat LCP: prioritaskan gambar/teks utama, preload aset kritis, hindari render-blocking.');
  }
  if (desktop?.cls != null) {
    finding('performance', desktop.cls <= 0.1 ? 'pass' : desktop.cls <= 0.25 ? 'warn' : 'fail', 'Cumulative Layout Shift (CLS)',
      `Skor pergeseran layout ${desktop.cls.toFixed(3)}.`,
      desktop.cls > 0.25 ? 15 : desktop.cls > 0.1 ? 7 : 0,
      'Kurangi CLS: beri ukuran pasti pada gambar/iklan agar layout tidak melompat.');
  }
  const encoding = headers['content-encoding'] || '';
  finding('performance', /gzip|br|zstd/.test(encoding) ? 'pass' : 'warn', 'Kompresi teks (gzip/brotli)',
    encoding ? `Kompresi aktif: ${encoding}.` : 'HTML dikirim tanpa kompresi.',
    8, 'Aktifkan kompresi gzip/brotli di server atau CDN.');
  finding('performance', headers['cache-control'] ? 'pass' : 'warn', 'Cache-Control',
    headers['cache-control'] ? `Cache-Control: ${headers['cache-control']}` : 'Tidak ada header Cache-Control.',
    5, 'Atur Cache-Control agar aset statis tersimpan di browser pengunjung.');

  // Best practices
  const consoleErrors = desktop?.consoleErrors ?? 0;
  finding('best_practices', consoleErrors === 0 ? 'pass' : 'warn', 'Error di console browser',
    consoleErrors === 0 ? 'Tidak ada error JavaScript saat halaman dimuat.' : `${consoleErrors} error tercatat di console.`,
    Math.min(20, consoleErrors ? 5 + consoleErrors * 3 : 0),
    'Perbaiki error JavaScript yang muncul di console browser.');
  const failedReq = desktop?.failedRequests ?? 0;
  finding('best_practices', failedReq === 0 ? 'pass' : 'warn', 'Request gagal',
    failedReq === 0 ? 'Semua aset berhasil dimuat.' : `${failedReq} request gagal dimuat.`,
    Math.min(20, failedReq ? 5 + failedReq * 3 : 0),
    'Periksa aset yang gagal dimuat (404/script error) dan perbaiki atau hapus.');
  finding('best_practices', brokenLinks.length === 0 ? 'pass' : 'fail', 'Link internal rusak',
    internal.length === 0
      ? 'Tidak ada link internal yang bisa dicek.'
      : brokenLinks.length === 0
        ? `${internal.length} link internal dicek, semuanya hidup.`
        : `${brokenLinks.length} dari ${internal.length} link internal rusak: ${brokenLinks.map((b) => `${b.url} (${b.status || 'gagal'})`).join(', ')}`,
    internal.length ? Math.min(25, Math.round((brokenLinks.length / internal.length) * 25)) : 0,
    'Perbaiki atau hapus link internal yang rusak (404).');
  finding('best_practices', redirects.length <= 1 ? 'pass' : 'warn', 'Rantai redirect',
    redirects.length === 0 ? 'Tanpa redirect, langsung ke halaman tujuan.' : `${redirects.length} kali redirect sebelum sampai tujuan.`,
    redirects.length > 2 ? 8 : redirects.length === 2 ? 4 : 0,
    'Kurangi rantai redirect, arahkan langsung ke URL akhir.');
  finding('best_practices', hasDoctype ? 'pass' : 'warn', 'Doctype HTML5',
    hasDoctype ? '<!doctype html> terpasang.' : 'Doctype HTML5 tidak ditemukan di awal dokumen.',
    5, 'Awali dokumen dengan <!doctype html>.');
  finding('best_practices', isHttps ? 'pass' : 'fail', 'Koneksi aman untuk pengunjung',
    isHttps ? 'Pengunjung terhubung lewat koneksi terenkripsi.' : 'Pengunjung terhubung tanpa enkripsi, browser menandai "Not secure".',
    15, 'Aktifkan HTTPS agar browser tidak menandai situs sebagai tidak aman.');

  const scores = scoreFrom(deductions);
  return {
    job_id: jobId,
    url: target.href,
    final_url: finalUrl,
    audited_at: new Date().toISOString(),
    error: null,
    scores,
    metrics: {
      status_code: response.status,
      response_ms: responseMs,
      redirects,
      load_ms: desktop?.loadMs ?? null,
      mobile_load_ms: mobile?.loadMs ?? null,
      dom_content_loaded_ms: desktop?.domContentLoadedMs ?? null,
      ttfb_ms: desktop?.ttfbMs ?? null,
      lcp_ms: desktop?.lcpMs ?? null,
      cls: desktop?.cls ?? null,
      requests: desktop?.requests ?? null,
      failed_requests: desktop?.failedRequests ?? null,
      console_errors: desktop?.consoleErrors ?? null,
      total_bytes: desktop?.totalBytes ?? null,
      broken_links: { checked: internal.length, broken: brokenLinks },
      browser_error: desktop?.navError ? desktop.navError.split('\n')[0] : null,
    },
    security_headers: sec,
    seo: {
      title, title_length: title?.length ?? 0,
      description, description_length: description?.length ?? 0,
      canonical, viewport: Boolean(viewport), lang, charset,
      h1_count: h1Count, images: imgTags.length, images_without_alt: imgNoAlt,
      robots_txt: hasRobots, sitemap_xml: hasSitemap, favicon,
    },
    og,
    screenshots: { desktop: 'desktop.png', mobile: 'mobile.png' },
    findings,
    recommendations: [...new Set(recommendations)],
  };
}

function scoreFrom(d) {
  const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));
  const performance = clamp(100 - d.performance);
  const seo = clamp(100 - d.seo);
  const security = clamp(100 - d.security);
  const best_practices = clamp(100 - d.best_practices);
  const overall = clamp(performance * 0.3 + seo * 0.25 + security * 0.25 + best_practices * 0.2);
  const grade = overall >= 90 ? 'A' : overall >= 75 ? 'B' : overall >= 60 ? 'C' : overall >= 45 ? 'D' : 'E';
  return { performance, seo, security, best_practices, overall, grade };
}

async function capturePage(browser, url, { viewport, userAgent, isMobile = false, shotPath }) {
  const context = await browser.newContext({ viewport, userAgent, isMobile, hasTouch: isMobile });
  const page = await context.newPage();
  let requests = 0;
  let failedRequests = 0;
  let consoleErrors = 0;
  let totalBytes = 0;
  const byteJobs = [];
  page.on('request', () => { requests += 1; });
  page.on('requestfailed', () => { failedRequests += 1; });
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors += 1; });
  page.on('pageerror', () => { consoleErrors += 1; });
  page.on('response', (res) => {
    byteJobs.push((async () => {
      try {
        const cl = Number(res.headers()['content-length']);
        if (Number.isFinite(cl) && cl > 0) { totalBytes += cl; return; }
        const body = await res.body().catch(() => null);
        if (body) totalBytes += body.length;
      } catch { /* abaikan */ }
    })());
  });
  await page.addInitScript(() => {
    window.__audit = { lcp: null, cls: 0 };
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__audit.lcp = e.startTime;
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (!e.hadRecentInput) window.__audit.cls += e.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch { /* browser lama, abaikan */ }
  });

  const start = Date.now();
  let navError = null;
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 35000 });
  } catch (err) {
    navError = err.message;
  }
  const loadMs = Date.now() - start;
  await page.waitForTimeout(1500).catch(() => {});

  let perf = {};
  try {
    perf = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      return {
        domContentLoadedMs: nav?.domContentLoadedEventEnd ? Math.round(nav.domContentLoadedEventEnd) : null,
        ttfbMs: nav?.responseStart ? Math.round(nav.responseStart) : null,
        lcpMs: window.__audit?.lcp != null ? Math.round(window.__audit.lcp) : null,
        cls: window.__audit ? Number(window.__audit.cls.toFixed(4)) : null,
      };
    });
  } catch { perf = {}; }

  await Promise.race([
    Promise.allSettled(byteJobs),
    new Promise((r) => setTimeout(r, 3000)),
  ]);
  await page.screenshot({ path: shotPath }).catch(() => {});
  await context.close().catch(() => {});
  return {
    loadMs,
    domContentLoadedMs: perf.domContentLoadedMs ?? null,
    ttfbMs: perf.ttfbMs ?? null,
    lcpMs: perf.lcpMs ?? null,
    cls: perf.cls ?? null,
    requests,
    failedRequests,
    consoleErrors,
    totalBytes,
    navError,
  };
}

// ---------- laporan HTML + PDF ----------
const CATEGORY_LABEL = {
  performance: 'Performa',
  seo: 'SEO',
  security: 'Keamanan',
  best_practices: 'Best Practices',
};
const STATUS_LABEL = { pass: 'Lolos', warn: 'Peringatan', fail: 'Gagal' };

async function buildReportFiles(report) {
  let desktopImg = '';
  let mobileImg = '';
  try {
    desktopImg = `data:image/png;base64,${(await readFile(path.join(outDir, 'desktop.png'))).toString('base64')}`;
  } catch { /* tanpa screenshot */ }
  try {
    mobileImg = `data:image/png;base64,${(await readFile(path.join(outDir, 'mobile.png'))).toString('base64')}`;
  } catch { /* tanpa screenshot */ }

  const scoreCard = (label, value) => `
    <div class="score"><div class="score-num ${value >= 75 ? 'good' : value >= 45 ? 'mid' : 'bad'}">${value}</div><div class="score-label">${label}</div></div>`;

  const groups = Object.keys(CATEGORY_LABEL).map((cat) => {
    const items = report.findings.filter((f) => f.category === cat);
    if (!items.length) return '';
    return `<h2>${CATEGORY_LABEL[cat]}</h2>` + items.map((f) => `
      <div class="finding ${f.status}">
        <span class="badge">${STATUS_LABEL[f.status]}</span>
        <div><strong>${esc(f.title)}</strong><p>${esc(f.detail)}</p></div>
      </div>`).join('');
  }).join('');

  const html = `<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<title>Laporan Audit — ${esc(report.final_url || report.url)}</title>
<style>
  :root{--bg:#0b0b0d;--panel:#16161a;--line:#2a2a30;--text:#f3ead8;--muted:#a89f8d;--gold:#e8b64c;--red:#e0393e;--green:#3ecf7a;--amber:#f0a832}
  *{box-sizing:border-box} body{margin:0;padding:36px;background:var(--bg);color:var(--text);font-family:Georgia,'Times New Roman',serif}
  h1{font-size:30px;margin:0 0 6px} h1 span{color:var(--gold)} h2{margin:28px 0 10px;font-size:20px;color:var(--gold);border-bottom:1px solid var(--line);padding-bottom:6px}
  .url{color:var(--muted);word-break:break-all} .overall{display:flex;gap:24px;align-items:center;margin:22px 0;flex-wrap:wrap}
  .ring{width:120px;height:120px;border-radius:50%;border:6px solid var(--gold);display:flex;flex-direction:column;align-items:center;justify-content:center}
  .ring b{font-size:40px;line-height:1}.ring small{color:var(--muted)}
  .scores{display:flex;gap:14px;flex-wrap:wrap}.score{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:14px 20px;text-align:center;min-width:110px}
  .score-num{font-size:32px;font-weight:bold}.good{color:var(--green)}.mid{color:var(--amber)}.bad{color:var(--red)}
  .score-label{color:var(--muted);font-size:13px;margin-top:2px}
  .shots{display:flex;gap:18px;flex-wrap:wrap;margin-top:10px}.shots figure{margin:0}.shots img{border:1px solid var(--line);border-radius:12px;max-width:100%}
  .shots .desk img{width:640px}.shots .mob img{width:200px}.shots figcaption{color:var(--muted);font-size:13px;margin-top:6px}
  .finding{display:flex;gap:12px;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:8px 0;page-break-inside:avoid}
  .finding p{margin:3px 0 0;color:var(--muted);font-size:14px;word-break:break-word}
  .badge{flex:0 0 auto;height:fit-content;font-size:12px;font-weight:bold;padding:3px 10px;border-radius:999px;border:1px solid}
  .pass .badge{color:var(--green);border-color:var(--green)} .warn .badge{color:var(--amber);border-color:var(--amber)} .fail .badge{color:var(--red);border-color:var(--red)}
  ol{color:var(--muted);line-height:1.7} footer{margin-top:34px;color:var(--muted);font-size:13px;border-top:1px solid var(--line);padding-top:12px}
  .error{background:#2a1214;border:1px solid var(--red);border-radius:12px;padding:14px 16px;margin:16px 0}
</style></head><body>
  <h1>Website Audit <span>Pro</span></h1>
  <div class="url">${esc(report.final_url || report.url)}<br>Diaudit ${esc(new Date(report.audited_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }))} WIB · Job ${esc(report.job_id)}</div>
  ${report.error ? `<div class="error"><strong>Situs tidak terjangkau.</strong><p>${esc(report.error.message)}</p></div>` : ''}
  <div class="overall">
    <div class="ring"><b>${report.scores.overall}</b><small>Grade ${esc(report.scores.grade)}</small></div>
    <div class="scores">
      ${scoreCard('Performa', report.scores.performance)}
      ${scoreCard('SEO', report.scores.seo)}
      ${scoreCard('Keamanan', report.scores.security)}
      ${scoreCard('Best Practices', report.scores.best_practices)}
    </div>
  </div>
  ${desktopImg || mobileImg ? `<h2>Tampilan Situs</h2><div class="shots">
    ${desktopImg ? `<figure class="desk"><img src="${desktopImg}" alt="Screenshot desktop"><figcaption>Desktop 1440×900</figcaption></figure>` : ''}
    ${mobileImg ? `<figure class="mob"><img src="${mobileImg}" alt="Screenshot HP"><figcaption>HP 390×844</figcaption></figure>` : ''}
  </div>` : ''}
  ${groups}
  ${report.recommendations.length ? `<h2>Rekomendasi Perbaikan</h2><ol>${report.recommendations.map((r) => `<li>${esc(r)}</li>`).join('')}</ol>` : ''}
  <footer>Laporan dibuat oleh Website Audit Pro — Idin Iskandar, S.Kom · Skor dihitung dari temuan audit di atas (bukan Lighthouse).</footer>
</body></html>`;

  await writeFile(path.join(outDir, 'report.html'), html, 'utf8');

  // PDF via Playwright
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load', timeout: 20000 });
    await page.pdf({
      path: path.join(outDir, 'report.pdf'),
      format: 'A4',
      printBackground: true,
      margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' },
    });
  } finally {
    await browser.close().catch(() => {});
  }
}

// ---------- main ----------
await mkdir(outDir, { recursive: true });
let report;
try {
  report = await runAudit();
} catch (err) {
  // Situs tidak terjangkau / ditolak SSRF: tetap hasilkan laporan jujur, exit 0.
  const message = err?.cause?.message || err?.message || 'Situs tidak bisa dijangkau.';
  findings.length = 0;
  recommendations.length = 0;
  finding('performance', 'fail', 'Situs tidak terjangkau', message, 90,
    'Periksa apakah situs online dan bisa dibuka dari internet publik, lalu audit ulang.');
  finding('seo', 'fail', 'Situs tidak terjangkau', 'Mesin pencari juga tidak bisa membaca situs ini.', 90);
  finding('security', 'fail', 'Situs tidak terjangkau', 'Keamanan tidak bisa diperiksa karena situs tidak merespons.', 90);
  finding('best_practices', 'fail', 'Situs tidak terjangkau', 'Tidak ada halaman yang bisa diperiksa.', 90);
  report = {
    job_id: jobId,
    url: target.href,
    final_url: target.href,
    audited_at: new Date().toISOString(),
    error: { message },
    scores: { performance: 10, seo: 10, security: 10, best_practices: 10, overall: 10, grade: 'E' },
    metrics: {},
    security_headers: {},
    seo: {},
    og: {},
    screenshots: { desktop: 'desktop.png', mobile: 'mobile.png' },
    findings,
    recommendations: [...new Set(recommendations)],
  };
  // Screenshot placeholder supaya aset tetap lengkap
  try {
    const browser = await launchBrowser();
    for (const [name, viewport] of [['desktop.png', { width: 1440, height: 900 }], ['mobile.png', { width: 390, height: 844 }]]) {
      const page = await browser.newPage({ viewport });
      await page.setContent(`<body style="margin:0;background:#0b0b0d;color:#f3ead8;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;text-align:center"><div><h1 style="color:#e0393e">Situs tidak terjangkau</h1><p>${esc(target.href)}</p><p style="color:#a89f8d">${esc(message)}</p></div></body>`);
      await page.screenshot({ path: path.join(outDir, name) });
      await page.close();
    }
    await browser.close();
  } catch { /* placeholder gagal, laporan tetap jalan */ }
}

await writeFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
await buildReportFiles(report);
console.log(JSON.stringify({ job_id: jobId, url: report.final_url, overall: report.scores.overall, grade: report.scores.grade, error: report.error }));
