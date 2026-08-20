import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, LockKeyhole, ShieldCheck } from "lucide-react";

export const metadata: Metadata = {
  title: "Privacy — XSave",
  description:
    "How XSave processes submitted links, download history, and publicly accessible media.",
};

export default function PrivacyPage() {
  return (
    <main className="privacy-page">
      <header className="privacy-header">
        <div className="privacy-header-inner">
          <Link className="brand" href="/" aria-label="XSave home">
            <span className="brand-mark" aria-hidden="true">X</span>
            <span>XSave</span>
          </Link>
          <Link className="privacy-back" href="/">
            <ArrowLeft size={15} /> Back to downloader
          </Link>
        </div>
      </header>

      <article className="privacy-content">
        <span className="section-kicker"><LockKeyhole size={13} /> Plain-language privacy</span>
        <h1>Privacy, kept simple.</h1>
        <p className="privacy-lead">
          XSave is designed to do one job without asking you to create an
          account or build a permanent download library.
        </p>

        <section className="privacy-block">
          <h2>No account required</h2>
          <p>
            You do not need to register, sign in, or provide an email address
            to process a publicly accessible Twitter/X post link.
          </p>
        </section>

        <section className="privacy-block">
          <h2>How submitted links are processed</h2>
          <p>
            A URL you submit is sent to XSave&apos;s server so its post ID can be
            validated and public media metadata can be resolved. The submitted
            URL may be held temporarily for the time needed to complete that
            request. XSave does not use the field to visit arbitrary websites.
          </p>
        </section>

        <section className="privacy-block">
          <h2>Video storage</h2>
          <p>
            XSave is designed to resolve and stream media temporarily rather
            than permanently storing downloaded videos. The file is delivered
            through your browser to your normal Downloads location.
          </p>
        </section>

        <section className="privacy-block">
          <h2>Recent downloads</h2>
          <p>
            If you use the recent downloads feature, a small list is saved in
            local browser storage on your device. It is not an XSave account
            history, and you can clear it from the homepage at any time.
          </p>
        </section>

        <section className="privacy-block">
          <h2>What we do not do</h2>
          <ul>
            <li>We do not sell submitted URLs or local download history.</li>
            <li>We do not ask for your Twitter/X password, cookies, or tokens.</li>
            <li>We do not bypass private accounts, paywalls, DRM, or access controls.</li>
            <li>We do not intentionally keep a permanent copy of downloaded media.</li>
          </ul>
        </section>

        <section className="privacy-block">
          <h2>Operational safeguards</h2>
          <p>
            Limited technical request data may be processed to prevent abuse,
            enforce request limits, diagnose failures, and keep the service
            secure. Retention should be kept only as long as operationally
            necessary.
          </p>
        </section>

        <div className="privacy-notice">
          <ShieldCheck size={20} />
          <div>
            <strong>Responsible use matters</strong>
            <p>
              Download only content you own or have permission to save. Respect
              copyright, platform terms, and the rights of content creators.
            </p>
          </div>
        </div>
      </article>
    </main>
  );
}
