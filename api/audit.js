// POST /api/audit { url } -> trigger GitHub Actions workflow_dispatch.
// Token GitHub hanya ada di server (env GITHUB_TOKEN di Vercel), tidak pernah ke browser.
import { randomBytes } from 'node:crypto';
import net from 'node:net';

const REPO = 'idinlabs-dev/website-audit-pro';
const WORKFLOW = 'audit.yml';

// Rate limit sederhana per IP (memori instance serverless).
const hits = new Map();
const LIMIT = 5;
const WINDOW_MS = 10 * 60 * 1000;

function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= LIMIT) {
    hits.set(ip, list);
    return true;
  }
  list.push(now);
  hits.set(ip, list);
  return false;
}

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
  return (
    lower === '::1' || lower === '::' ||
    lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')
  );
}

export function normalizeUrl(input) {
  let raw = String(input || '').trim();
  if (!raw) throw new Error('URL kosong. Masukkan alamat website yang mau diaudit.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Format URL tidak valid. Contoh: www.idindev.my.id');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Hanya URL http/https yang bisa diaudit.');
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    (net.isIP(host) && isPrivateIp(host))
  ) {
    throw new Error('Alamat itu bukan website publik, tidak bisa diaudit.');
  }
  if (!host.includes('.') && !net.isIP(host)) {
    throw new Error('Format URL tidak valid. Contoh: www.idindev.my.id');
  }
  url.hash = '';
  return url.href;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Metode tidak didukung.' });
  }
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  let url;
  try {
    url = normalizeUrl(body?.url);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const ip =
    String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.socket?.remoteAddress ||
    'unknown';
  if (rateLimited(ip)) {
    return res.status(429).json({
      error: 'Terlalu banyak audit dari koneksi ini. Tunggu beberapa menit lalu coba lagi.',
    });
  }

  if (!process.env.GITHUB_TOKEN) {
    return res.status(503).json({
      error: 'Trigger belum dikonfigurasi. Mesin audit belum tersambung, coba lagi nanti.',
    });
  }

  const jobId = `job-${randomBytes(9).toString('base64url')}`;
  try {
    const gh = await fetch(
      `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
          'User-Agent': 'website-audit-pro',
        },
        body: JSON.stringify({ ref: 'main', inputs: { url, job_id: jobId } }),
      },
    );
    if (!gh.ok) {
      const detail = await gh.text().catch(() => '');
      console.error('GitHub dispatch gagal:', gh.status, detail.slice(0, 300));
      return res.status(502).json({
        error: 'Mesin audit gagal dihubungi. Coba lagi sebentar lagi.',
      });
    }
  } catch (err) {
    console.error('GitHub dispatch error:', err);
    return res.status(502).json({
      error: 'Mesin audit gagal dihubungi. Coba lagi sebentar lagi.',
    });
  }

  return res.status(202).json({ job_id: jobId, url });
}
