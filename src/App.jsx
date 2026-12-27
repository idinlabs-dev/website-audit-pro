import { useEffect, useRef, useState } from 'react';

const CATEGORIES = [
  {
    key: 'performance',
    label: 'Performa',
    icon: 'gauge',
    checks: ['Waktu muat & LCP', 'Ukuran halaman', 'Jumlah request'],
  },
  {
    key: 'seo',
    label: 'SEO',
    icon: 'search',
    checks: ['Title & meta description', 'Open Graph', 'Sitemap & robots.txt'],
  },
  {
    key: 'security',
    label: 'Keamanan',
    icon: 'shield',
    checks: ['HTTPS', 'Header keamanan', 'Kebijakan konten'],
  },
  {
    key: 'best_practices',
    label: 'Best Practices',
    icon: 'checklist',
    checks: ['Error console', 'Link rusak', 'Redirect & gambar'],
  },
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

/* Ikon SVG garis, satu keluarga gaya (stroke 1.8, ujung membulat). */
function Icon({ name, size = 20 }) {
  const paths = {
    gauge: (
      <>
        <path d="M4 15a8 8 0 1 1 16 0" />
        <path d="m12 15 4.2-5.2" />
        <circle cx="12" cy="15" r="1.4" fill="currentColor" stroke="none" />
        <path d="M2.5 19h19" />
      </>
    ),
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m15.5 15.5 5 5" />
      </>
    ),
    shield: (
      <>
        <path d="M12 3 5 5.6v5.2c0 4.6 3 7.9 7 9.7 4-1.8 7-5.1 7-9.7V5.6L12 3Z" />
        <path d="m9 11.6 2.2 2.2L15.4 9.6" />
      </>
    ),
    checklist: (
      <>
        <path d="m4 6 1.6 1.6L9 4.2" />
        <path d="M11.5 6H20" />
        <path d="m4 12 1.6 1.6L9 10.2" />
        <path d="M11.5 12H20" />
        <path d="m4 18 1.6 1.6L9 16.2" />
        <path d="M11.5 18H20" />
      </>
    ),
    globe: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18" />
        <path d="M12 3c2.6 2.6 3.9 5.7 3.9 9S14.6 18.4 12 21c-2.6-2.6-3.9-5.7-3.9-9S9.4 5.6 12 3Z" />
      </>
    ),
    check: <path d="m4.5 12.5 5 5 10-11" />,
    alert: (
      <>
        <path d="M12 4 2.8 20h18.4L12 4Z" />
        <path d="M12 10v4.5" />
        <circle cx="12" cy="17.2" r="0.6" fill="currentColor" />
      </>
    ),
    user: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4.5 20.5c1.6-3.4 4.3-5 7.5-5s5.9 1.6 7.5 5" />
      </>
    ),
    share: (
      <>
        <circle cx="6" cy="12" r="2.6" />
        <circle cx="17.5" cy="5.5" r="2.6" />
        <circle cx="17.5" cy="18.5" r="2.6" />
        <path d="m8.3 10.8 6.9-4M8.3 13.2l6.9 4" />
      </>
    ),
    file: (
      <>
        <path d="M6 2.8h8L19 8v13.2H6V2.8Z" />
        <path d="M13.8 2.8V8.2H19" />
        <path d="M9 13h6M9 16.5h6" />
      </>
    ),
    download: (
      <>
        <path d="M12 3v11" />
        <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
        <path d="M4 20h16" />
      </>
    ),
    copy: (
      <>
        <rect x="9" y="9" width="11" height="11" rx="2" />
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
      </>
    ),
    refresh: (
      <>
        <path d="M20 12a8 8 0 1 1-2.3-5.7" />
        <path d="M20 3.5v4h-4" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3.5 2" />
      </>
    ),
    server: (
      <>
        <rect x="3.5" y="4" width="17" height="7" rx="2" />
        <rect x="3.5" y="13" width="17" height="7" rx="2" />
        <circle cx="7" cy="7.5" r="0.7" fill="currentColor" />
        <circle cx="7" cy="16.5" r="0.7" fill="currentColor" />
      </>
    ),
    report: (
      <>
        <path d="M5 21V10M12 21V4M19 21v-8" />
        <path d="M2.5 21h19" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}

function LogoMark() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="logo-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f0442e" />
          <stop offset="1" stopColor="#b3121f" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#logo-grad)" />
      <path
        d="M14 43a19 19 0 1 1 36 0"
        fill="none"
        stroke="#fff7ed"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <path d="M32 43 43.5 27" stroke="#f2c14e" strokeWidth="6" strokeLinecap="round" />
      <circle cx="32" cy="43" r="5" fill="#fff7ed" />
    </svg>
  );
}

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

/* Pratinjau tampilan laporan (ilustrasi, bukan hasil situs siapa pun).
   Pola kartu shine + glow ala komponen kartu uiverse, warna disesuaikan palet. */
function ReportPreview() {
  const bars = [
    ['Performa', 78, 'mid'],
    ['SEO', 92, 'good'],
    ['Keamanan', 64, 'mid'],
    ['Best Practices', 88, 'good'],
  ];
  return (
    <div className="preview" aria-hidden="true">
      <div className="preview-glow" />
      <div className="preview-card">
        <div className="preview-bar">
          <span className="win-dot red" />
          <span className="win-dot gold" />
          <span className="win-dot dim" />
          <span className="preview-url">laporan-audit</span>
          <span className="preview-tag">Pratinjau laporan</span>
        </div>
        <div className="preview-body">
          <div className="preview-ring">
            <svg viewBox="0 0 120 120">
              <circle className="ring-track" cx="60" cy="60" r="52" />
              <circle
                className="ring-value good"
                cx="60"
                cy="60"
                r="52"
                strokeDasharray={2 * Math.PI * 52}
                strokeDashoffset={(2 * Math.PI * 52) * (1 - 0.82)}
              />
            </svg>
            <div className="ring-center">
              <strong>82</strong>
              <span>Grade B</span>
            </div>
          </div>
          <div className="preview-bars">
            {bars.map(([label, value, cls]) => (
              <div key={label} className="preview-bar-row">
                <span>{label}</span>
                <div className="bar">
                  <span className={cls} style={{ width: `${value}%` }} />
                </div>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
        </div>
        <div className="preview-findings">
          <div className="preview-finding">
            <span className="badge pass">Lolos</span>
            <p>HTTPS aktif dan sertifikat valid</p>
          </div>
          <div className="preview-finding">
            <span className="badge warn">Peringatan</span>
            <p>Header keamanan belum lengkap</p>
          </div>
          <div className="preview-finding">
            <span className="badge pass">Lolos</span>
            <p>Open Graph terpasang rapi</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* Loader titik berputar ala komponen loader uiverse (dot spinner), warna palet kita. */
function DotSpinner() {
  return (
    <span className="dot-spinner" aria-hidden="true">
      {Array.from({ length: 8 }).map((_, i) => (
        <span key={i} className="dot-spinner-dot" style={{ transform: `rotate(${i * 45}deg)` }}>
          <span style={{ animationDelay: `${-0.875 + i * 0.125}s` }} />
        </span>
      ))}
    </span>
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
  const runningSteps = [
    ['Antri mesin GitHub', 'Permintaanmu masuk antrean mesin audit.'],
    ['Mesin bekerja membuka situsmu', 'Browser sungguhan membuka situs, mengambil screenshot, dan memeriksa puluhan hal.'],
    ['Laporan diterbitkan', 'Skor dan rekomendasi disusun jadi laporan yang bisa dibagikan.'],
  ];

  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="/" aria-label="Website Audit Pro">
            <LogoMark />
            <span>
              Website Audit <em>Pro</em>
            </span>
          </a>
          <nav className="topnav" aria-label="Navigasi halaman">
            <a href="#yang-diaudit">Yang Diaudit</a>
            <a href="#cara-kerja">Cara Kerja</a>
          </nav>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <p className="hero-badge">
              <span className="hero-badge-dot" aria-hidden="true" />
              Mesin audit di latar belakang
            </p>
            <h1>
              Seberapa <em>sehat</em> website kamu, sebenarnya?
            </h1>
            <p className="lead">
              Masukkan alamat website. Mesin audit membuka situsmu seperti pengunjung
              asli, lalu memberi skor performa, SEO, keamanan, dan best practices —
              lengkap dengan screenshot dan rekomendasi perbaikan.
            </p>

            <form className="audit-panel" onSubmit={startAudit} noValidate>
              <label htmlFor="url-input">Alamat website</label>
              <div className="input-group">
                <span className="input-icon">
                  <Icon name="globe" size={20} />
                </span>
                <input
                  id="url-input"
                  ref={inputRef}
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  autoCapitalize="none"
                  spellCheck="false"
                  placeholder="namadomain.com"
                  aria-describedby={error ? 'audit-error' : 'audit-hint'}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  disabled={phase === 'running'}
                />
                <button type="submit" className="cta" disabled={phase === 'running'}>
                  <span>{phase === 'running' ? 'Mengantre…' : 'Mulai Audit'}</span>
                  <Icon name="gauge" size={19} />
                </button>
              </div>
              <p id="audit-hint" className="form-hint">
                Tanpa https:// juga bisa. Hanya website publik yang dapat diaudit.
              </p>
              {error && (
                <div id="audit-error" className="alert" role="alert">
                  <Icon name="alert" size={18} />
                  <span>{error}</span>
                </div>
              )}
            </form>

            <ul className="trust-row">
              <li>
                <Icon name="user" size={17} /> Tanpa daftar
              </li>
              <li>
                <Icon name="share" size={17} /> Hasil bisa dibagikan
              </li>
              <li>
                <Icon name="file" size={17} /> Laporan PDF
              </li>
            </ul>
          </div>

          <ReportPreview />
        </section>

        {phase === 'running' && (
          <section className="panel running" aria-live="polite">
            <div className="running-head">
              <div className="running-title">
                <DotSpinner />
                <div>
                  <h2>Audit sedang berjalan</h2>
                  <p>Mesin bekerja di latar belakang — halaman ini memperbarui status otomatis.</p>
                </div>
              </div>
              <span className="timer">
                <Icon name="clock" size={16} /> {fmtElapsed(elapsed)}
              </span>
            </div>
            <div className="loader-bar" aria-hidden="true">
              <span style={{ width: `${((stepIndex + 1) / 3) * 100}%` }} />
            </div>
            <ol className="steps">
              {runningSteps.map(([label, desc], i) => (
                <li
                  key={label}
                  className={i < stepIndex ? 'done' : i === stepIndex ? 'active' : ''}
                >
                  <span className="step-marker" aria-hidden="true">
                    {i < stepIndex ? <Icon name="check" size={15} /> : i + 1}
                  </span>
                  <div>
                    <strong>{label}</strong>
                    <p>{desc}</p>
                  </div>
                  {i === stepIndex && <span className="pulse" aria-hidden="true" />}
                </li>
              ))}
            </ol>
            <p className="muted">
              Ada waktu antre sebelum mesin mulai, jadi prosesnya butuh beberapa menit —
              bukan instan. Link halaman ini bisa kamu simpan dan buka lagi nanti.
            </p>
            {jobId && <p className="job-id">ID Job: {jobId}</p>}
          </section>
        )}

        {phase === 'done' && report && (
          <section className="result">
            <div className="panel result-head">
              <Ring value={report.scores.overall} grade={report.scores.grade} />
              <div className="result-meta">
                <p className="result-kicker">Laporan selesai</p>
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
                    <Icon name="alert" size={18} />
                    <span>Situs tidak terjangkau saat diaudit: {report.error.message}</span>
                  </div>
                )}
                <div className="actions">
                  {assets.pdf && (
                    <a className="btn primary" href={assets.pdf} download>
                      <Icon name="download" size={17} /> Download PDF
                    </a>
                  )}
                  {assets.json && (
                    <a className="btn" href={assets.json} download>
                      <Icon name="file" size={17} /> Download JSON
                    </a>
                  )}
                  <button type="button" className="btn" onClick={copyLink}>
                    <Icon name="copy" size={17} />
                    {copied ? 'Link Tersalin' : 'Salin Link Hasil'}
                  </button>
                  <button type="button" className="btn ghost" onClick={reset}>
                    <Icon name="refresh" size={17} /> Audit Lagi
                  </button>
                </div>
              </div>
            </div>

            <div className="score-grid">
              {CATEGORIES.map(({ key, label, icon }) => (
                <article key={key} className="score-card">
                  <div className="score-card-head">
                    <span className="feature-icon">
                      <Icon name={icon} size={19} />
                    </span>
                    <h3>{label}</h3>
                    <div className={`score-num ${scoreClass(report.scores[key])}`}>
                      {report.scores[key]}
                    </div>
                  </div>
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
                      <div className="frame-bar" aria-hidden="true">
                        <span className="win-dot red" />
                        <span className="win-dot gold" />
                        <span className="win-dot dim" />
                      </div>
                      <img src={assets.desktop} alt="Screenshot tampilan desktop situs yang diaudit" loading="lazy" />
                      <figcaption>Desktop · 1440×900</figcaption>
                    </figure>
                  )}
                  {assets.mobile && (
                    <figure className="shot mobile">
                      <div className="phone-notch" aria-hidden="true" />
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

            {CATEGORIES.map(({ key, label, icon }) => {
              const items = (report.findings || []).filter((f) => f.category === key);
              if (!items.length) return null;
              const counts = items.reduce(
                (acc, f) => ({ ...acc, [f.status]: (acc[f.status] || 0) + 1 }),
                {},
              );
              return (
                <section key={key} className="panel">
                  <div className="panel-head">
                    <h2 className="panel-title">
                      <span className="feature-icon">
                        <Icon name={icon} size={18} />
                      </span>
                      {label}
                    </h2>
                    <p className="panel-counts">
                      {counts.pass || 0} lolos · {counts.warn || 0} peringatan · {counts.fail || 0} gagal
                    </p>
                  </div>
                  <div className="findings">
                    {items.map((f, i) => (
                      <article key={`${f.title}-${i}`} className={`finding ${f.status}`}>
                        <span className={`badge ${f.status}`}>
                          {STATUS_LABEL[f.status] || f.status}
                        </span>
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
              <section className="panel recommendations-panel">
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

        <section className="features" id="yang-diaudit">
          <div className="section-head">
            <h2>Yang diaudit mesin</h2>
            <p>Empat sisi yang menentukan apakah website kamu cepat, ditemukan, dan aman.</p>
          </div>
          <div className="feature-grid">
            {CATEGORIES.map(({ key, label, icon, checks }) => (
              <article key={key} className="feature-card">
                <span className="feature-icon large">
                  <Icon name={icon} size={24} />
                </span>
                <h3>{label}</h3>
                <ul>
                  {checks.map((check) => (
                    <li key={check}>
                      <Icon name="check" size={15} /> {check}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>

        <section className="how" id="cara-kerja">
          <div className="section-head">
            <h2>Cara kerja</h2>
            <p>Audit beratnya tidak jalan di browser kamu, tapi di mesin latar belakang.</p>
          </div>
          <div className="how-grid">
            <article>
              <span className="how-icon">
                <Icon name="globe" size={22} />
              </span>
              <span className="how-num">Langkah 1</span>
              <h3>Masukkan URL</h3>
              <p>Web ini mengirim permintaan audit ke mesin di latar belakang.</p>
            </article>
            <article>
              <span className="how-icon">
                <Icon name="server" size={22} />
              </span>
              <span className="how-num">Langkah 2</span>
              <h3>Mesin GitHub bekerja</h3>
              <p>
                GitHub Actions menjalankan browser sungguhan untuk membuka situsmu,
                mengambil screenshot desktop & HP, dan memeriksa puluhan hal. Karena
                antre dengan audit lain, prosesnya butuh waktu — bukan instan.
              </p>
            </article>
            <article>
              <span className="how-icon">
                <Icon name="report" size={22} />
              </span>
              <span className="how-num">Langkah 3</span>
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
        <p>Website Audit Pro — dibuat oleh Idin Iskandar, S.Kom</p>
      </footer>
    </div>
  );
}
