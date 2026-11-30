import { ButtonLink } from "@/components/button";
import { ArrowUpRight, GitPullRequest, Server, KeyRound } from "@/components/vitrum-icons";
import { ClosingAnatomy } from "@/components/closing-anatomy";

export function CtaBanner() {
  return (
    <section aria-labelledby="cta-heading" className="closing-cta">
      <div className="closing-inner">
        <div className="closing-copy">
          <p className="closing-eyebrow">YOUR CODE. YOUR INFRASTRUCTURE.</p>
          <h2 id="cta-heading">Your next PR.<br /><span>Already on it.</span></h2>
          <p className="closing-description">Give every pull request a second set of eyes. Run Strivon on your servers, with the models you choose.</p>
          <div className="closing-actions">
            <ButtonLink href="#usage" trailingIcon={<ArrowUpRight className="size-4" />}>Deploy your agent</ButtonLink>
            <a className="closing-text-link" href="#examples">Explore the commands <ArrowUpRight className="size-4" /></a>
          </div>
        </div>
        <ClosingAnatomy />
        <div className="closing-benefits">
          <div><Server /><span>Your infrastructure</span></div>
          <div><KeyRound /><span>Your model keys</span></div>
          <div><GitPullRequest /><span>No per-seat fees</span></div>
        </div>
      </div>
    </section>
  );
}
