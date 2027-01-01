"use client";

import { useState } from "react";
import { ChevronRight } from "@/components/vitrum-icons";
import { ButtonLink } from "@/components/button";
import { Section, SectionHeading } from "@/components/section";
import { DOCS_URL, FEATURES } from "@/lib/content";

export function Features() {
  const [active, setActive] = useState(0);
  const current = FEATURES[active] ?? FEATURES[0];

  return (
    <Section id="features" labelledBy="features-heading">
      <SectionHeading
        id="features-heading"
        eyebrow="[01] EXECUTION PIPELINE"
        meta="HYGIENE -> SYMBOL IMPACT -> REACT -> VERIFIER"
        title="How every pull request gets verified"
        description="Run in CI, locally, or on your own server. Every diff clears deterministic hygiene gates, symbol-impact context expansion, secret/Unicode sanitization, and evidence verification before anything posts."
        action={
          <ButtonLink
            href={DOCS_URL}
            variant="secondary"
            trailingIcon={<ChevronRight className="size-4 text-text-tertiary" />}
          >
            Read install guide
          </ButtonLink>
        }
      />

      <div className="mt-7 grid items-start gap-7 lg:grid-cols-[1.15fr_0.85fr]">
        <ol className="border-t border-line">
          {FEATURES.map((feature, index) => {
            const isSelected = index === active;
            return (
              <li key={feature.n} className="border-b border-line">
                <button
                  type="button"
                  onClick={() => setActive(index)}
                  aria-pressed={isSelected}
                  className={`grid w-full cursor-pointer grid-cols-[2.5rem_minmax(0,1fr)] gap-3 px-3 py-4 text-left transition-colors ${
                    isSelected ? "bg-accent-soft" : "bg-surface hover:bg-bg"
                  }`}
                >
                  <span className="pt-0.5 font-mono text-xs font-semibold text-accent-text">
                    {feature.n}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-text sm:text-ui">
                      {feature.title}
                    </span>
                    <span className="mt-1 block text-xs leading-relaxed text-text-secondary sm:text-sm">
                      {feature.detail}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <aside
          aria-live="polite"
          className="border border-text bg-text p-5 font-mono text-xs text-bg lg:sticky lg:top-24"
        >
          <div className="flex items-center justify-between gap-2 border-b border-white/15 pb-2.5 text-[11px] text-wash-strong">
            <span>RUNTIME TRACE</span>
            <span>{current.traceLabel}</span>
          </div>
          <pre className="mt-3 overflow-x-auto leading-relaxed whitespace-pre-wrap text-bg">
            {current.trace}
          </pre>
        </aside>
      </div>
    </Section>
  );
}
