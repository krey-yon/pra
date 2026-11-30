import { ArrowUpRight } from "@/components/vitrum-icons";
import { ButtonLink } from "@/components/button";
import { CopyButton } from "@/components/copy-button";
import { HeroAnatomy } from "@/components/hero-anatomy";
import { HERO_CTA_NOTE, HERO_SUPPORT, SETUP_PROMPT } from "@/lib/content";

export function Hero() {
  return (
    <section aria-labelledby="hero-heading" className="product-hero hero-layout">
      <div className="hero-copy">
        <div className="hero-eyebrow">[00] SYSTEM OVERVIEW // AGENTIC CODE REVIEW</div>
        <h1 id="hero-heading" className="hero-title">
          Every pull request.
          <br />
          <span className="text-accent-text">Your agent on it.</span>
        </h1>
        <p className="hero-support">{HERO_SUPPORT}</p>
        <div className="hero-actions">
          <ButtonLink href="#usage" className="h-11 px-5" trailingIcon={<ArrowUpRight className="size-4" />}>
            Deploy your agent
          </ButtonLink>
          <CopyButton text={SETUP_PROMPT} label="Copy setup prompt" variant="secondary" iconAfter />
        </div>
        <p className="hero-footnote">{HERO_CTA_NOTE}</p>
      </div>
      <div className="hero-workspace-wrap">
        <HeroAnatomy />
      </div>
    </section>
  );
}
