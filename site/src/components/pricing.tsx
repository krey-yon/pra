import { Section, SectionHeading } from "@/components/section";
import { PRICING_PLANS } from "@/lib/content";

export function Pricing() {
  return (
    <Section id="pricing" labelledBy="pricing-heading">
      <SectionHeading
        id="pricing-heading"
        eyebrow="[03] COST & LICENSE"
        meta="PERMISSIVE ISC · ZERO SEAT FEES"
        title="$0 · No per-seat fee. No AGPL."
        description="Bring your own API keys or local GPUs, cap spend per run, and scale seats without licensing overhead."
      />

      <div className="tco-band mt-6 grid items-center gap-6 lg:grid-cols-[240px_1fr]">
        <div className="border border-wash-strong bg-gradient-to-br from-surface to-wash-mid p-6 text-center">
          <p className="tabular text-6xl leading-none font-semibold tracking-[-0.05em] text-accent-text">
            $0
          </p>
          <p className="mt-2 font-mono text-xs tracking-wider text-text-secondary uppercase">
            PER SEAT / FOREVER
          </p>
        </div>

        <ul className="grid gap-2.5">
          {PRICING_PLANS.map((plan) => (
            <li
              key={plan.title}
              className="grid gap-2 border border-line bg-surface px-4.5 py-3.5 sm:grid-cols-[175px_1fr] sm:items-center sm:gap-4"
            >
              <code className="font-mono text-xs font-medium text-accent-text">{plan.price}</code>
              <div>
                <h3 className="text-sm font-semibold text-text">{plan.title}</h3>
                <p className="mt-0.5 text-xs leading-relaxed text-text-secondary sm:text-sm">
                  {plan.detail}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}
