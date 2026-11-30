import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Eyebrow } from "@/components/section";

export const metadata: Metadata = {
  title: "Privacy Policy | Strivon",
  description:
    "How the Strivon marketing website and self-hosted pull request agent handle telemetry, credentials, and code.",
};

export default function PrivacyPage() {
  return (
    <div className="page-frame">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <Header />
      <main id="main-content">
        <section className="px-6 pt-14 pb-16 sm:pt-20 sm:pb-24">
          <div className="mx-auto max-w-3xl space-y-10">
            <div>
              <Eyebrow>Privacy Policy</Eyebrow>
              <h1 className="mt-4 text-[clamp(2rem,3.6vw,3rem)] font-medium leading-[1.08] tracking-[-0.03em] text-text">
                Your code stays on your infrastructure.
              </h1>
              <p className="mt-4 text-base leading-relaxed text-text-secondary sm:text-lead">
                Last updated December 2026. This policy covers both the public Strivon documentation site (
                <span className="font-mono text-sm text-text">strivon.dev</span>) and the open-source Strivon server you deploy yourself.
              </p>
            </div>

            <div className="space-y-8 rounded-lg border border-line bg-surface-raised p-6 sm:p-8 shadow-ring">
              <section className="space-y-2.5">
                <h2 className="text-lg font-medium text-text">1. Self-hosted Strivon instances</h2>
                <p className="text-sm leading-relaxed text-text-secondary">
                  When you run Strivon on your own server or workstation, repository clones, pull request diffs, webhook payloads, GitHub App private keys, and AI provider API keys remain inside your own Docker containers and PostgreSQL database. Strivon maintainers never receive your source code, credentials, or review output.
                </p>
              </section>

              <section className="space-y-2.5">
                <h2 className="text-lg font-medium text-text">2. Third-party services you configure</h2>
                <p className="text-sm leading-relaxed text-text-secondary">
                  Your self-hosted instance communicates directly with GitHub (to read diffs and post pull request reviews) and with whichever AI model provider or custom OpenAI/Anthropic-compatible endpoint you configure in your admin console. Data sent to those providers is governed by your agreements with them.
                </p>
              </section>

              <section className="space-y-2.5">
                <h2 className="text-lg font-medium text-text">3. Public website analytics</h2>
                <p className="text-sm leading-relaxed text-text-secondary">
                  The public <span className="font-mono text-text">strivon.dev</span> marketing and documentation site uses cookie-free Umami web analytics solely to understand aggregate page visits and referral counts. No advertising trackers or personal profiles are used.
                </p>
              </section>

              <section className="space-y-2.5">
                <h2 className="text-lg font-medium text-text">4. Security reports & contact</h2>
                <p className="text-sm leading-relaxed text-text-secondary">
                  To report a vulnerability privately, use GitHub Security Advisories on{" "}
                  <a
                    href="https://github.com/krey-yon/pra/security/advisories/new"
                    className="underline decoration-line underline-offset-4 hover:text-text"
                    target="_blank"
                    rel="noreferrer"
                  >
                    github.com/krey-yon/pra
                  </a>
                  . Return to the{" "}
                  <Link href="/docs" className="underline decoration-line underline-offset-4 hover:text-text">
                    documentation
                  </Link>{" "}
                  for self-hosting hardening guidance.
                </p>
              </section>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
