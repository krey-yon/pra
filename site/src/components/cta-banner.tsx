import { ButtonLink } from "@/components/button";
import { ArrowUpRight, GitPullRequest, Server, KeyRound } from "@/components/vitrum-icons";
import { ClosingAnatomy } from "@/components/closing-anatomy";

export function CtaBanner() {
  return (
    <section aria-labelledby="cta-heading" className="closing-cta">
      <div className="closing-inner">
        <div className="closing-copy">
          <p className="closing-eyebrow">[07] READY TO RUN // ACTION · CLI · SELF-HOSTED</p>
          <h2 id="cta-heading">
            Your next PR.
            <br />
            <span>Already verified.</span>
          </h2>
          <p className="closing-description">
            Run Strivon in 30 seconds as a GitHub Action or CLI, or self-host the full platform with
            repository memory, Check Runs, SARIF, and local models—under a permissive ISC license.
          </p>
          <div className="closing-actions">
            <ButtonLink href="#usage" trailingIcon={<ArrowUpRight className="size-4" />}>
              Get started
            </ButtonLink>
            <a className="closing-text-link" href="/docs">
              Read full docs <ArrowUpRight className="size-3.5" />
            </a>
          </div>
        </div>
        <ClosingAnatomy />
        <div className="closing-benefits">
          <div>
            <Server />
            <span>ACTION, CLI, DOCKER &amp; PAAS</span>
          </div>
          <div>
            <KeyRound />
            <span>17+ PROVIDERS, OLLAMA &amp; GHES</span>
          </div>
          <div>
            <GitPullRequest />
            <span>ISC LICENSE · $0 PER SEAT</span>
          </div>
        </div>
      </div>
    </section>
  );
}
