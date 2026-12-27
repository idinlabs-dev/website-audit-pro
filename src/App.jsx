import { useEffect, useRef, useState } from 'react';

const EXAMPLES = ['www.idindev.my.id', 'domaingratis.idincoeg.my.id'];
const CATEGORIES = [
  ['performance', 'Performa', 'Waktu muat, ukuran halaman, LCP & CLS'],
  ['seo', 'SEO', 'Title, meta, Open Graph, sitemap'],
  ['security', 'Keamanan', 'HTTPS & header keamanan'],
  ['best_practices', 'Best Practices', 'Error console, link rusak, redirect'],
];
const STATUS_LABEL = { pass: 'Lolos', warn: 'Peringatan', fail: 'Gagal' };
const POLL_MS = 4000;
const MAX_POLL_MS = 8 * 60 * 1000;

const scoreClass = (n) => (n >= 75 ? 'good' : n >= 45 ? 'mid' : 'bad');
const fmtBytes = (n) =>
  n == null ? '-' : n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : `${Math.round(n / 1024)} KB`;
const fmtMs = (n) =>
  n == null ? '-' : n >= 1000 ? `${(n / 1000).toFixed(2)} dtk` : `${Math.round(n)} ms`;
const fmtElapsed = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function Ring({ value, grade }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <div className="ring" role="img" aria-label={`Skor keseluruhan ${value}, grade ${grade}`}>
      <svg viewBox="0 0 120 120">
        <circle className="ring-track" cx="60" cy="60" r={r} />
        <circle
          className={`ring-value ${scoreClass(value)}`}
          cx="60"
          cy="60"
          r={r}
          strokeDasharray={c}
          strokeDashoffset={c - (value / 100) * c}
        />
      </svg>
      <div className="ring-center">
        <strong>{value}</strong>
        <span>Grade {grade}</span>
      </div>
    </div>
  );
}

export default function App() {
  const [url, setUrl] = useState('');
  const [phase, setPhase] = useState('idle'); // idle | running | done | error
  const [error, setError] = useState('');
  const [jobId, setJobId] = useState('');
  const [jobState, setJobState] = useState('queued');
  const [result, setResult] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [copied, setCopied] = useState(false);
  const startedAt = useRef(null);
  const inputRef = useRef(null);

  // Buka hasil dari link ?job=...
  useEffect(() => {
    const job = new URLSearchParams(window.location.search).get('job');
    if (job) {
      setJobId(job);
      setPhase('running');
      startedAt.current = Date.now();
    }
  }, []);

  // Gulir ke panel status/hasil supaya langsung terlihat
  useEffect(() => {
    if (phase !== 'running' && phase !== 'done') return undefined;
    const t = setTimeout(() => {
      document
        .querySelector(phase === 'done' ? '.result' : '.running')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 150);
    return () => clearTimeout(t);
  }, [phase]);

  // Timer berjalan
  useEffect(() => {
    if (phase !== 'running') return undefined;
    const t = setInterval(() => {
      if (startedAt.current) setElapsed(Math.floor((Date.now() - startedAt.current) / 1000));
    }, 1000);
    return () => clearInterval(t);
  }, [phase]);

  // Polling status
  useEffect(() => {
    if (phase !== 'running' || !jobId) return undefined;
    let stopped = false;
    const poll = async () => {
      if (startedAt.current && Date.now() - startedAt.current > MAX_POLL_MS) {
        setPhase('error');
        setError(
          'Audit berjalan lebih lama dari biasanya. Link hasil ini tetap bisa dibuka lagi nanti — mesin mungkin masih antre.',
        );
        return;
      }
      try {
        const res = await fetch(`/api/status?job=${encodeURIComponent(jobId)}`);
        const data = await res.json().catch(() => null);
        if (stopped || !data) return;
        if (data.state === 'done') {
          setResult(data);
          setPhase('done');
        } else if (data.state) {
          setJobState(data.state);
        }
      } catch {
        // Jaringan sesaat putus: coba lagi di polling berikutnya.
      }
    };
    poll();
    const t = setInterval(poll, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [phase, jobId]);

  async function startAudit(e) {
    e.preventDefault();
    setError('');
    setResult(null);
    setCopied(false);
    if (!url.trim()) {
      setError('Masukkan dulu alamat website yang mau diaudit.');
      inputRef.current?.focus();
      return;
    }
    setPhase('running');
    setJobState('queued');
    setElapsed(0);
    startedAt.current = Date.now();
    try {
      const res = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.job_id) {
        setPhase('error');
        setError(data?.error || 'Audit gagal dimulai. Coba lagi sebentar lagi.');
        return;
      }
      setJobId(data.job_id);
      const next = new URL(window.location.href);
      next.searchParams.set('job', data.job_id);
      window.history.replaceState(null, '', next);
    } catch {
      setPhase('error');
      setError('Tidak bisa menghubungi server. Periksa koneksi lalu coba lagi.');
    }
  }

  function reset() {
    setPhase('idle');
    setResult(null);
    setJobId('');
    setError('');
    setUrl('');
    const next = new URL(window.location.href);
    next.searchParams.delete('job');
    window.history.replaceState(null, '', next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => inputRef.current?.focus(), 350);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Gagal menyalin link. Salin alamat di address bar secara manual.');
    }
  }

  const stepIndex =
    jobState === 'publishing' ? 2 : jobState === 'in_progress' ? 1 : 0;
  const report = result?.report;
  const assets = result?.assets || {};

  return (
    <div className="page">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Website Audit Pro">
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <rect width="64" height="64" rx="14" />
            <path d="M14 18l8 28 7-18 7 18 8-28" />
          </svg>
          <span>
            Website Audit <em>Pro</em>
          </span>
        </a>
        <a className="portfolio-link" href="https://www.idindev.my.id" target="_blank" rel="noreferrer">
          Portfolio Idin Iskandar ↗
        </a>
      </header>

      <main>
        <section className="hero">
          <p className="eyebrow">Tool Portfolio · Idin Iskandar, S.Kom</p>
          <h1>
            Seberapa <em>sehat</em> website kamu?
          </h1>
          <p className="lead">
            Masukkan URL, mesin audit bekerja di latar belakang membuka situsmu seperti
            pengunjung asli — lalu beri skor performa, SEO, keamanan, dan best practices
            lengkap dengan screenshot dan rekomendasi perbaikan.
          </p>

          <form className="audit-form" onSubmit={startAudit}>
            <label className="sr-only" htmlFor="url-input">Alamat website</label>
            <input
              id="url-input"
              ref={inputRef}
              type="text"
              inputMode="url"
              autoComplete="url"
              placeholder="contoh: www.idindev.my.id"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={phase === 'running'}
            />
            <button type="submit" disabled={phase === 'running'}>
              {phase === 'running' ? 'Mengantre…' : 'Mulai Audit'}
            </button>
          </form>
          <div className="chips">
            <span>Coba contoh:</span>
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                className="chip"
                onClick={() => {
                  setUrl(ex);
                  inputRef.current?.focus();
                }}
              >
                {ex}
              </button>
            ))}
          </div>

          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}

          <div className="check-grid">
            {CATEGORIES.map(([key, label, desc]) => (
              <article key={key} className="check-card">
                <h2>{label}</h2>
                <p>{desc}</p>
              </article>
            ))}
          </div>
        </section>

        {phase === 'running' && (
          <section className="panel running" aria-live="polite">
            <div className="running-head">
              <h2>Audit sedang berjalan</h2>
              <span className="timer">{fmtElapsed(elapsed)}</span>
            </div>
            <ol className="steps">
              {['Antri mesin GitHub', 'Mesin bekerja membuka situsmu', 'Laporan diterbitkan'].map(
                (label, i) => (
                  <li key={label} className={i < stepIndex ? 'done' : i === stepIndex ? 'active' : ''}>
                    <span className="dot" aria-hidden="true" />
                    {label}
                    {i === stepIndex && <span className="pulse" aria-hidden="true" />}
                  </li>
                ),
              )}
            </ol>
            <p className="muted">
              Mesin audit berjalan di latar belakang, jadi ada waktu antre sebelum mulai.
              Biasanya selesai dalam beberapa menit. Halaman ini memperbarui status otomatis.
            </p>
            {jobId && <p className="job-id">ID Job: {jobId}</p>}
          </section>
        )}

        {phase === 'done' && report && (
          <section className="result">
            <div className="panel result-head">
              <Ring value={report.scores.overall} grade={report.scores.grade} />
              <div className="result-meta">
                <h2>Hasil Audit</h2>
                <a href={report.final_url} target="_blank" rel="noreferrer" className="result-url">
                  {report.final_url}
                </a>
                <p className="muted">
                  Diaudit{' '}
                  {new Date(report.audited_at).toLocaleString('id-ID', {
                    dateStyle: 'long',
                    timeStyle: 'short',
                    timeZone: 'Asia/Jakarta',
                  })}{' '}
                  WIB
                </p>
                {report.error && (
                  <div className="alert" role="alert">
                    Situs tidak terjangkau saat diaudit: {report.error.message}
                  </div>
                )}
                <div className="actions">
                  {assets.pdf && (
                    <a className="btn primary" href={assets.pdf} download>
                      Download PDF
                    </a>
                  )}
                  {assets.json && (
                    <a className="btn" href={assets.json} download>
                      Download JSON
                    </a>
                  )}
                  <button type="button" className="btn" onClick={copyLink}>
                    {copied ? 'Link Tersalin ✓' : 'Salin Link Hasil'}
                  </button>
                  <button type="button" className="btn ghost" onClick={reset}>
                    Audit Lagi
                  </button>
                </div>
              </div>
            </div>

            <div className="score-grid">
              {CATEGORIES.map(([key, label]) => (
                <article key={key} className="score-card">
                  <div className={`score-num ${scoreClass(report.scores[key])}`}>
                    {report.scores[key]}
                  </div>
                  <h3>{label}</h3>
                  <div className="bar">
                    <span
                      className={scoreClass(report.scores[key])}
                      style={{ width: `${report.scores[key]}%` }}
                    />
                  </div>
                </article>
              ))}
            </div>

            {report.metrics && Object.keys(report.metrics).length > 0 && (
              <div className="metric-grid">
                <div><span>Waktu muat</span><strong>{fmtMs(report.metrics.load_ms)}</strong></div>
                <div><span>Respons server</span><strong>{fmtMs(report.metrics.ttfb_ms)}</strong></div>
                <div><span>LCP</span><strong>{fmtMs(report.metrics.lcp_ms)}</strong></div>
                <div><span>Ukuran halaman</span><strong>{fmtBytes(report.metrics.total_bytes)}</strong></div>
                <div><span>Request</span><strong>{report.metrics.requests ?? '-'}</strong></div>
                <div>
                  <span>Link rusak</span>
                  <strong>
                    {report.metrics.broken_links
                      ? `${report.metrics.broken_links.broken.length}/${report.metrics.broken_links.checked}`
                      : '-'}
                  </strong>
                </div>
              </div>
            )}

            {(assets.desktop || assets.mobile) && (
              <section className="panel">
                <h2 className="panel-title">Tampilan Situs</h2>
                <div className="shots">
                  {assets.desktop && (
                    <figure className="shot desktop">
                      <img src={assets.desktop} alt="Screenshot tampilan desktop situs yang diaudit" loading="lazy" />
                      <figcaption>Desktop · 1440×900</figcaption>
                    </figure>
                  )}
                  {assets.mobile && (
                    <figure className="shot mobile">
                      <img src={assets.mobile} alt="Screenshot tampilan HP situs yang diaudit" loading="lazy" />
                      <figcaption>HP · 390×844</figcaption>
                    </figure>
                  )}
                </div>
              </section>
            )}

            {report.og && (report.og.title || report.og.image) && (
              <section className="panel">
                <h2 className="panel-title">Preview Saat Dibagikan (Open Graph)</h2>
                <div className="og-card">
                  {report.og.image && <img src={report.og.image} alt="Gambar Open Graph situs" loading="lazy" />}
                  <div>
                    <strong>{report.og.title || report.seo?.title || report.final_url}</strong>
                    <p>{report.og.description || report.seo?.description || 'Tidak ada deskripsi Open Graph.'}</p>
                    <span>{(() => { try { return new URL(report.final_url).hostname; } catch { return report.final_url; } })()}</span>
                  </div>
                </div>
              </section>
            )}

            {CATEGORIES.map(([key, label]) => {
              const items = (report.findings || []).filter((f) => f.category === key);
              if (!items.length) return null;
              return (
                <section key={key} className="panel">
                  <h2 className="panel-title">{label}</h2>
                  <div className="findings">
                    {items.map((f, i) => (
                      <article key={`${f.title}-${i}`} className={`finding ${f.status}`}>
                        <span className="badge">{STATUS_LABEL[f.status] || f.status}</span>
                        <div>
                          <h3>{f.title}</h3>
                          <p>{f.detail}</p>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              );
            })}

            {report.recommendations?.length > 0 && (
              <section className="panel">
                <h2 className="panel-title">Rekomendasi Perbaikan</h2>
                <ol className="recommendations">
                  {report.recommendations.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ol>
              </section>
            )}
          </section>
        )}

        <section className="how">
          <h2>Cara Kerja</h2>
          <div className="how-grid">
            <article>
              <span className="how-num">1</span>
              <h3>Masukkan URL</h3>
              <p>Web ini mengirim permintaan audit ke mesin di latar belakang.</p>
            </article>
            <article>
              <span className="how-num">2</span>
              <h3>Mesin GitHub bekerja</h3>
              <p>
                GitHub Actions menjalankan browser sungguhan untuk membuka situsmu,
                mengambil screenshot desktop & HP, dan memeriksa puluhan hal. Karena
                antre dengan audit lain, prosesnya butuh waktu — bukan instan.
              </p>
            </article>
            <article>
              <span className="how-num">3</span>
              <h3>Laporan terbit</h3>
              <p>
                Skor, temuan, dan rekomendasi tampil di sini dan bisa diunduh sebagai
                PDF. Link hasil bisa dibagikan dan dibuka lagi kapan saja.
              </p>
            </article>
          </div>
          <p className="muted small">
            Skor dihitung transparan dari temuan audit di laporan — bukan skor Lighthouse.
            Hanya website publik http/https yang bisa diaudit.
          </p>
        </section>
      </main>

      <footer>
        <p>
          Website Audit Pro — dibuat oleh{' '}
          <a href="https://www.idindev.my.id" target="_blank" rel="noreferrer">
            Idin Iskandar, S.Kom
          </a>
        </p>
      </footer>
    </div>
  );
}
