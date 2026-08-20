"use client";

import {
  AlertCircle,
  ArrowDownToLine,
  ArrowRight,
  Check,
  ChevronDown,
  ClipboardPaste,
  Clock3,
  Download,
  FileVideo2,
  History,
  Link2,
  LoaderCircle,
  Menu,
  Moon,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
  Zap,
} from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import { isSupportedXUrl } from "@/lib/x-url";

type VideoFormat = {
  quality: string;
  format: "mp4";
  url: string;
  width?: number;
  height?: number;
  bitrate?: number;
};

type VideoResult = {
  thumbnail: string;
  author: string;
  username: string;
  caption: string;
  duration: number | null;
  formats: VideoFormat[];
};

type RecentDownload = {
  id: string;
  thumbnail: string;
  author: string;
  username: string;
  caption: string;
  quality: string;
  url: string;
};

const faqItems = [
  {
    question: "Is XSave free?",
    answer:
      "Yes. You can process publicly accessible video links without creating an account.",
  },
  {
    question: "Do I need a Twitter/X account?",
    answer:
      "No account is required for publicly accessible posts. Just paste the post link and choose a quality.",
  },
  {
    question: "Where are downloaded videos saved?",
    answer:
      "Your browser saves them to its normal Downloads location, unless you have chosen a different download folder.",
  },
  {
    question: "Can I download private Twitter/X videos?",
    answer:
      "No. XSave only supports publicly accessible media that you are permitted to download.",
  },
  {
    question: "Does XSave store downloaded videos?",
    answer:
      "No. Media is resolved and streamed temporarily for your request rather than being permanently stored by XSave.",
  },
];

const errorMessages: Record<string, string> = {
  INVALID_URL: "That doesn't look like a valid Twitter/X link.",
  NO_VIDEO: "We couldn't find a downloadable video in this post.",
  NO_DOWNLOADABLE_VIDEO: "We couldn't find a downloadable video in this post.",
  NOT_PUBLIC: "This content isn't publicly accessible.",
  NOT_FOUND: "This content isn't publicly accessible.",
  RATE_LIMITED: "Too many requests. Please wait a moment and try again.",
  PROCESSING_ERROR:
    "Something went wrong while processing this link. Please try again.",
};

function formatDuration(value: number | null) {
  if (!value || !Number.isFinite(value)) return null;
  const totalSeconds = Math.max(0, Math.round(value));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function isRecentDownload(value: unknown): value is RecentDownload {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    typeof item.thumbnail === "string" &&
    typeof item.author === "string" &&
    typeof item.username === "string" &&
    typeof item.caption === "string" &&
    typeof item.quality === "string" &&
    typeof item.url === "string" &&
    item.url.startsWith("/api/file?")
  );
}

export function XSaveApp() {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<VideoResult | null>(null);
  const [recent, setRecent] = useState<RecentDownload[]>([]);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pasteStatus, setPasteStatus] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const storedTheme = localStorage.getItem("xsave-theme");
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const nextTheme = storedTheme === "dark" || storedTheme === "light"
      ? storedTheme
      : prefersDark
        ? "dark"
        : "light";
    document.documentElement.dataset.theme = nextTheme;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(nextTheme);

    try {
      const saved = JSON.parse(localStorage.getItem("xsave-recent") ?? "[]") as unknown;
      if (Array.isArray(saved)) {
        setRecent(saved.filter(isRecentDownload).slice(0, 4));
      }
    } catch {
      localStorage.removeItem("xsave-recent");
    }
  }, []);

  function toggleTheme() {
    const nextTheme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nextTheme;
    localStorage.setItem("xsave-theme", nextTheme);
    setTheme(nextTheme);
  }

  async function pasteFromClipboard() {
    setPasteStatus("");
    try {
      const text = await navigator.clipboard.readText();
      setUrl(text.trim());
      setError("");
      setPasteStatus("Link pasted");
      inputRef.current?.focus();
    } catch {
      setPasteStatus("Press and hold to paste your link");
      inputRef.current?.focus();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanUrl = url.trim();
    const honeypot = String(new FormData(event.currentTarget).get("website") ?? "");
    setPasteStatus("");

    if (!isSupportedXUrl(cleanUrl)) {
      setResult(null);
      setError(errorMessages.INVALID_URL);
      inputRef.current?.focus();
      return;
    }

    setError("");
    setResult(null);
    setLoading(true);

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 18_000);

    try {
      const response = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: cleanUrl, website: honeypot }),
        signal: controller.signal,
      });
      const payload = (await response.json()) as {
        success?: boolean;
        video?: VideoResult;
        error?: { code?: string };
      };

      if (!response.ok || !payload.success || !payload.video) {
        const code = payload.error?.code ?? "PROCESSING_ERROR";
        setError(errorMessages[code] ?? errorMessages.PROCESSING_ERROR);
        return;
      }

      setResult(payload.video);
      window.setTimeout(() => {
        resultRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 80);
    } catch {
      setError(errorMessages.PROCESSING_ERROR);
    } finally {
      window.clearTimeout(timeout);
      setLoading(false);
    }
  }

  function rememberDownload(format: VideoFormat) {
    if (!result) return;
    const item: RecentDownload = {
      id: format.url,
      thumbnail: result.thumbnail,
      author: result.author,
      username: result.username,
      caption: result.caption,
      quality: format.quality,
      url: format.url,
    };
    const next = [item, ...recent.filter((entry) => entry.url !== item.url)].slice(0, 4);
    setRecent(next);
    localStorage.setItem("xsave-recent", JSON.stringify(next));
  }

  function closeMobileMenu() {
    setMobileMenuOpen(false);
  }

  return (
    <main className="site-shell" id="top">
      <header className="site-header">
        <div className="header-inner">
          <a className="brand" href="#top" aria-label="XSave home">
            <span className="brand-mark" aria-hidden="true">X</span>
            <span>XSave</span>
          </a>

          <nav className="desktop-nav" aria-label="Primary navigation">
            <a href="#top">Home</a>
            <a href="#how-it-works">How It Works</a>
            <a href="#faq">FAQ</a>
            <a href="/privacy">Privacy</a>
          </nav>

          <div className="header-actions">
            <button
              className="icon-button"
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            >
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <a className="header-download" href="#download">
              Download <ArrowDownToLine size={15} />
            </a>
            <button
              className="mobile-menu-button"
              type="button"
              onClick={() => setMobileMenuOpen((open) => !open)}
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
        {mobileMenuOpen && (
          <nav className="mobile-nav" aria-label="Mobile navigation">
            <a href="#top" onClick={closeMobileMenu}>Home</a>
            <a href="#how-it-works" onClick={closeMobileMenu}>How It Works</a>
            <a href="#faq" onClick={closeMobileMenu}>FAQ</a>
            <a href="/privacy" onClick={closeMobileMenu}>Privacy</a>
          </nav>
        )}
      </header>

      <section className="hero-section">
        <div className="hero-orb hero-orb-one" aria-hidden="true" />
        <div className="hero-orb hero-orb-two" aria-hidden="true" />
        <div className="hero-grid" aria-hidden="true" />
        <div className="hero-content">
          <div className="eyebrow"><Sparkles size={13} /> The simple way to save public X videos</div>
          <h1>Download Twitter/X videos <span>in seconds.</span></h1>
          <p className="hero-copy">
            Paste a Twitter/X post link and download the video directly to your
            device. No account required.
          </p>

          <form className="download-panel" id="download" onSubmit={handleSubmit} noValidate>
            <label htmlFor="tweet-url">Twitter/X post link</label>
            <input
              className="bot-field"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
            />
            <div className={`download-form ${error ? "has-error" : ""}`}>
              <div className="input-wrap">
                <Link2 className="input-leading-icon" size={19} aria-hidden="true" />
                <input
                  ref={inputRef}
                  id="tweet-url"
                  type="url"
                  value={url}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    if (error) setError("");
                  }}
                  placeholder="Paste a Twitter/X video link here…"
                  autoComplete="url"
                  inputMode="url"
                  aria-describedby={error ? "url-error" : "copyright-note"}
                  aria-invalid={Boolean(error)}
                />
                <button
                  className="paste-button"
                  type="button"
                  onClick={pasteFromClipboard}
                  aria-label="Paste link from clipboard"
                >
                  <ClipboardPaste size={14} /> <span>Paste</span>
                </button>
              </div>
              <button className="download-button" type="submit" disabled={loading}>
                {loading ? (
                  <><LoaderCircle className="spin" size={18} /> Finding your video…</>
                ) : (
                  <>Download Video <ArrowDownToLine size={18} /></>
                )}
              </button>
            </div>
            <div className="form-meta">
              <p className="responsible-note" id="copyright-note">
                <ShieldCheck size={13} /> Download only content you own or have permission to save.
              </p>
              {pasteStatus && <span className="paste-status" role="status">{pasteStatus}</span>}
            </div>
            {error && (
              <div className="form-error" id="url-error" role="alert">
                <AlertCircle size={17} />
                <span>{error}</span>
                <button type="button" onClick={() => setError("")} aria-label="Dismiss error"><X size={15} /></button>
              </div>
            )}
          </form>

          <div className="trust-row" aria-label="Service benefits">
            <span><Check size={14} /> Free</span><i />
            <span><Zap size={14} /> Fast</span><i />
            <span><ShieldCheck size={14} /> No Sign Up</span>
          </div>

          <div className="supported-example">
            <span>Works with</span>
            <code>https://x.com/username/status/123456789</code>
          </div>
        </div>
      </section>

      <section className={`processing-result ${loading || result ? "is-visible" : ""}`} aria-live="polite">
        {loading && (
          <div className="loading-card" role="status">
            <div className="loading-visual skeleton-shimmer"><Play size={24} /></div>
            <div className="loading-copy">
              <span className="skeleton-line line-short" />
              <span className="skeleton-line line-long" />
              <span className="skeleton-line line-medium" />
              <div className="loading-label"><LoaderCircle className="spin" size={16} /> Finding your video…</div>
            </div>
          </div>
        )}

        {result && (
          <div className="result-card" ref={resultRef}>
            <div className="video-preview">
              {result.thumbnail ? (
                // The thumbnail is an already-optimized X CDN rendition.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={result.thumbnail} alt={`Video preview from ${result.author || result.username}`} loading="lazy" referrerPolicy="no-referrer" />
              ) : (
                <FileVideo2 size={42} />
              )}
              <span className="preview-play" aria-hidden="true"><Play size={18} fill="currentColor" /></span>
              {formatDuration(result.duration) && (
                <span className="duration-badge"><Clock3 size={12} /> {formatDuration(result.duration)}</span>
              )}
            </div>

            <div className="result-body">
              <div className="result-status"><Check size={13} /> Video found</div>
              <div className="author-row">
                <div className="author-avatar" aria-hidden="true">{(result.author || result.username || "X").charAt(0).toUpperCase()}</div>
                <div><strong>{result.author || "X user"}</strong><span>@{result.username || "unknown"}</span></div>
              </div>
              {result.caption && <p className="result-caption">{result.caption}</p>}

              <div className="quality-heading">
                <div><span>Video quality</span><small>MP4 format</small></div>
                <span>{result.formats.length} {result.formats.length === 1 ? "option" : "options"}</span>
              </div>
              <div className="quality-list">
                {result.formats.map((format, index) => (
                  <div className="quality-row" key={`${format.quality}-${format.bitrate ?? index}`}>
                    <div className="quality-name">
                      <FileVideo2 size={18} />
                      <div><strong>{result.formats.length === 1 ? "Download MP4" : format.quality}</strong><span>{format.format.toUpperCase()} · {Number.parseInt(format.quality, 10) >= 720 ? "HD" : "SD"}</span></div>
                    </div>
                    <a className="quality-download" href={format.url} onClick={() => rememberDownload(format)} download>
                      <Download size={16} /> Download
                    </a>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {recent.length > 0 && (
        <section className="recent-section" aria-labelledby="recent-heading">
          <div className="section-heading compact-heading">
            <div><span className="section-kicker"><History size={13} /> On this device</span><h2 id="recent-heading">Recent downloads</h2></div>
            <button type="button" onClick={() => { setRecent([]); localStorage.removeItem("xsave-recent"); }}>Clear</button>
          </div>
          <div className="recent-grid">
            {recent.map((item) => (
              <article className="recent-card" key={item.id}>
                <div className="recent-thumb">
                  {item.thumbnail ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  ) : <FileVideo2 size={23} />}
                </div>
                <div className="recent-copy"><strong>{item.author || `@${item.username}`}</strong><span>{item.quality} · MP4</span></div>
                <a href={item.url} download aria-label={`Download ${item.quality} again`}><RotateCcw size={16} /></a>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="how-section" id="how-it-works">
        <div className="section-heading">
          <div>
            <span className="section-kicker"><Sparkles size={13} /> Three simple steps</span>
            <h2>From post to download,<br /><em>without the fuss.</em></h2>
          </div>
          <p>No installs, no account, and no complicated controls. XSave keeps the path from link to file refreshingly short.</p>
        </div>

        <div className="steps-grid">
          <article className="step-card featured-step">
            <div className="step-number">01</div>
            <div className="step-icon"><Link2 size={23} /></div>
            <h3>Copy the link</h3>
            <p>Open Twitter/X and copy the link to a public post containing a video.</p>
            <div className="step-demo copy-demo"><span>x.com/creator/status/…</span><ClipboardPaste size={16} /></div>
          </article>
          <article className="step-card">
            <div className="step-number">02</div>
            <div className="step-icon"><Search size={23} /></div>
            <h3>Paste it</h3>
            <p>Drop the URL into XSave. We validate it before looking for public media.</p>
            <div className="step-demo analyze-demo"><LoaderCircle size={16} /><span>Analyzing link</span><i /><i /><i /></div>
          </article>
          <article className="step-card">
            <div className="step-number">03</div>
            <div className="step-icon"><ArrowDownToLine size={23} /></div>
            <h3>Download</h3>
            <p>Choose the available video quality and save the MP4 to your device.</p>
            <div className="step-demo done-demo"><Check size={16} /><span>1080p ready</span><ArrowRight size={16} /></div>
          </article>
        </div>
      </section>

      <section className="promise-section">
        <div className="promise-copy">
          <span className="section-kicker light-kicker"><ShieldCheck size={13} /> Built around privacy</span>
          <h2>Your link goes in.<br />Your video comes out.</h2>
          <p>No user profiles or cloud library. Submitted URLs are processed only to complete your request, and recent items stay in your browser.</p>
          <a href="/privacy">Read our privacy approach <ArrowRight size={15} /></a>
        </div>
        <div className="promise-list">
          <div><span><Check size={15} /></span><div><strong>No account required</strong><p>Use XSave without creating a profile or sharing an email.</p></div></div>
          <div><span><Check size={15} /></span><div><strong>No permanent media storage</strong><p>Public media is resolved and streamed for the requested download.</p></div></div>
          <div><span><Check size={15} /></span><div><strong>Public posts only</strong><p>Private and restricted content is never bypassed.</p></div></div>
        </div>
      </section>

      <section className="faq-section" id="faq">
        <div className="faq-heading">
          <span className="section-kicker"><span className="kicker-dot" /> Good to know</span>
          <h2>Questions, answered.</h2>
          <p>Everything you need to know before saving a public X video.</p>
        </div>
        <div className="faq-list">
          {faqItems.map((item, index) => (
            <details key={item.question} open={index === 0}>
              <summary><span>{item.question}</span><ChevronDown size={19} /></summary>
              <p>{item.answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="final-cta">
        <div className="final-cta-icon"><ArrowDownToLine size={28} /></div>
        <div><span>Ready when you are</span><h2>Got a video link?</h2><p>Paste it above and your download is just a click away.</p></div>
        <a href="#download">Download a video <ArrowRight size={16} /></a>
      </section>

      <footer className="site-footer">
        <div className="footer-main">
          <div className="footer-brand"><a className="brand" href="#top"><span className="brand-mark" aria-hidden="true">X</span><span>XSave</span></a><p>A fast, focused downloader for publicly accessible Twitter/X videos.</p></div>
          <div className="footer-links"><strong>Product</strong><a href="#top">Home</a><a href="#how-it-works">How It Works</a><a href="#faq">FAQ</a></div>
          <div className="footer-links"><strong>Legal</strong><a href="/privacy">Privacy</a><a href="#copyright-note">Responsible Use</a></div>
        </div>
        <div className="footer-bottom"><span>© {new Date().getFullYear()} XSave</span><span>Not affiliated with X Corp.</span></div>
      </footer>
    </main>
  );
}
