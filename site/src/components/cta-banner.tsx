import { ButtonLink } from "@/components/button";
import { ArrowUpRight, GitPullRequest, Server, KeyRound } from "@/components/vitrum-icons";
import { ClosingAnatomy } from "@/components/closing-anatomy";

export function CtaBanner() {
  return (
    <section aria-labelledby="cta-heading" className="closing-cta">
      <div className="closing-inner">
        <div className="closing-copy">
          <p className="closing-eyebrow">[07] READY TO DEPLOY // YOUR INFRASTRUCTURE</p>
          <h2 id="cta-heading">
            Your next PR.
            <br />
            <span>Already on it.</span>
          </h2>
          <p className="closing-description">
            Give every pull request an agentic review pass with repository memory and reflection gating—hosted directly on your infrastructure.
          </p>
          <div className="closing-actions">
            <ButtonLink href="#usage" trailingIcon={<ArrowUpRight className="size-4" />}>
              Deploy your agent
            </ButtonLink>
            <a className="closing-text-link" href="#examples">
              Inspect commands <ArrowUpRight className="size-3.5" />
            </a>
          </div>
        </div>
        <ClosingAnatomy />
        <div className="closing-benefits">
          <div>
            <Server />
            <span>HOSTED ON YOUR INFRASTRUCTURE</span>
          </div>
          <div>
            <KeyRound />
            <span>17 AI PROVIDERS + CUSTOM HTTPS</span>
          </div>
          <div>
            <GitPullRequest />
            <span>$0 PER SEAT · POSTGRES + CADDY</span>
          </div>
        </div>
      </div>
    </section>
  );
}
