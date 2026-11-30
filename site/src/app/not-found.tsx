import type { Metadata } from "next";
import { ButtonLink } from "@/components/button";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Eyebrow } from "@/components/section";

export const metadata: Metadata = {
  title: "Page not found | Strivon",
  description: "The requested Strivon page could not be found.",
};

export default function NotFound() {
  return (
    <div className="page-frame">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <Header />
      <main id="main-content" className="px-6 py-24 sm:py-32">
        <div className="mx-auto max-w-2xl rounded-lg border border-line bg-surface-raised p-8 sm:p-10 shadow-ring">
          <Eyebrow>404 · Not found</Eyebrow>
          <h1 className="mt-4 text-[clamp(1.75rem,3vw,2.5rem)] font-medium leading-[1.12] tracking-[-0.03em] text-text">
            That page does not exist.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-text-secondary">
            Check the URL or head back to the installation walkthrough and self-hosting docs.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <ButtonLink href="/" variant="primary">
              Back to home
            </ButtonLink>
            <ButtonLink href="/docs" variant="secondary">
              Read documentation
            </ButtonLink>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
