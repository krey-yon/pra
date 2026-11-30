import type { Metadata } from "next";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Eyebrow } from "@/components/section";

export const metadata: Metadata = {
  title: "Terms of Use | Strivon",
  description: "Open-source licensing and self-hosted terms of use for Strivon.",
};

export default function TermsPage() {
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
              <Eyebrow>Terms of Use</Eyebrow>
              <h1 className="mt-4 text-[clamp(2rem,3.6vw,3rem)] font-medium leading-[1.08] tracking-[-0.03em] text-text">
                Open-source software provided as-is.
              </h1>
              <p className="mt-4 text-base leading-relaxed text-text-secondary sm:text-lead">
                Last updated December 2026. Strivon is open-source software distributed under the ISC License.
              </p>
            </div>

            <div className="space-y-8 rounded-lg border border-line bg-surface-raised p-6 sm:p-8 shadow-ring">
              <section className="space-y-2.5">
                <h2 className="text-lg font-medium text-text">1. License</h2>
                <p className="text-sm leading-relaxed text-text-secondary">
                  You may inspect, modify, self-host, and redistribute the Strivon codebase in accordance with the ISC License included in the repository.
                </p>
              </section>

              <section className="space-y-2.5">
                <h2 className="text-lg font-medium text-text">2. Self-hosted responsibility</h2>
                <p className="text-sm leading-relaxed text-text-secondary">
                  You are responsible for securing your deployment host, rotating your GitHub App private keys and webhook secrets, enforcing TLS, and reviewing AI-generated pull request feedback before merging changes into production codebases.
                </p>
              </section>

              <section className="space-y-2.5">
                <h2 className="text-lg font-medium text-text">3. No warranty</h2>
                <p className="text-sm leading-relaxed text-text-secondary">
                  The software and documentation are provided &ldquo;as is&rdquo;, without warranty of any kind, express or implied, including merchantability, fitness for a particular purpose, or non-infringement.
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
