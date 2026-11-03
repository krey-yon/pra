import { ArrowUpRight, GitPullRequest } from "@/components/vitrum-icons";
import { ButtonLink } from "@/components/button";
import { CopyButton } from "@/components/copy-button";
import { HeroAnatomy } from "@/components/hero-anatomy";
import { SETUP_PROMPT } from "@/lib/content";

export function Hero() {
  return (
    <section aria-labelledby="hero-heading" className="product-hero hero-layout">
      <div className="hero-copy">
        <div className="hero-eyebrow"><GitPullRequest className="size-4" /> Self-hosted AI code review</div>
        <h1 id="hero-heading" className="hero-title">Every pull request.<br /><span className="text-accent-text">Your agent on it.</span></h1>
        <p className="hero-support">Catch bugs. Understand changes. Ship with confidence. A review agent that runs on your infrastructure.</p>
        <div className="hero-actions">
          <ButtonLink href="#usage" className="h-12 px-6" trailingIcon={<ArrowUpRight className="size-4" />}>Deploy your agent</ButtonLink>
          <CopyButton text={SETUP_PROMPT} label="Copy setup" variant="secondary" iconAfter />
        </div>
        <p className="hero-footnote">No seat fees. Your models. Your keys.</p>
      </div>
      <div className="hero-workspace-wrap"><HeroAnatomy /></div>
    </section>
  );
}
