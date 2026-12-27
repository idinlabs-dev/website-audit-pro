// GET /api/status?job=<job_id>
// Hasil audit diterbitkan workflow ke branch `results`, dibaca dari raw.githubusercontent.
const REPO = 'idinlabs-dev/website-audit-pro';
const JOB_RE = /^[A-Za-z0-9_-]{6,64}$/;

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Metode tidak didukung.' });
  }
  const job = String(req.query?.job || '');
  if (!JOB_RE.test(job)) {
    return res.status(400).json({ error: 'ID job tidak valid.' });
  }

  const base = `https://raw.githubusercontent.com/${REPO}/results/results/${job}`;
  try {
    const reportRes = await fetch(`${base}/report.json?t=${Date.now()}`, {
      headers: { 'User-Agent': 'website-audit-pro' },
    });
    if (reportRes.ok) {
      const report = await reportRes.json();
      return res.status(200).json({
        state: 'done',
        report,
        assets: {
          desktop: `${base}/desktop.png`,
          mobile: `${base}/mobile.png`,
          pdf: `${base}/report.pdf`,
          json: `${base}/report.json`,
          html: `${base}/report.html`,
        },
      });
    }
  } catch {
    // Lanjut cek status workflow di bawah.
  }

  try {
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'website-audit-pro',
    };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const runsRes = await fetch(
      `https://api.github.com/repos/${REPO}/actions/workflows/audit.yml/runs?per_page=20`,
      { headers },
    );
    if (runsRes.ok) {
      const data = await runsRes.json();
      const run = (data.workflow_runs || []).find((r) => (r.name || '').includes(job));
      if (run) {
        if (run.status === 'completed') {
          // Mesin selesai, laporan mungkin sedang diterbitkan ke branch results.
          return res.status(200).json({ state: 'publishing', run_url: run.html_url });
        }
        return res.status(200).json({
          state: run.status === 'in_progress' ? 'in_progress' : 'queued',
          run_url: run.html_url,
        });
      }
    }
  } catch {
    // Jatuh ke unknown di bawah.
  }

  return res.status(200).json({ state: 'unknown' });
}
