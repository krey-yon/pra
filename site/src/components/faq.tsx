"use client";

import { useState } from "react";
import { Section, SectionHeading } from "@/components/section";
import { FAQ_ITEMS } from "@/lib/content";

export function Faq() {
  const [active, setActive] = useState(0);
  const current = FAQ_ITEMS[active] ?? FAQ_ITEMS[0];

  return (
    <Section id="faq" labelledBy="faq-heading">
      <SectionHeading
        id="faq-heading"
        eyebrow="[05] DEPLOYMENT FAQ"
        meta="INDEX READER"
        title="Questions teams ask before they deploy"
        description="Select a topic on the left to inspect architecture, security, and hosting details."
      />

      <div className="mt-6 grid border border-line lg:grid-cols-2">
        <div
          role="tablist"
          aria-label="Frequently asked questions"
          className="divide-y divide-line border-b border-line lg:border-r lg:border-b-0"
        >
          {FAQ_ITEMS.map((item, index) => {
            const isSelected = index === active;
            return (
              <button
                key={item.question}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActive(index)}
                className={`flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-3.5 text-left text-sm transition-colors ${
                  isSelected
                    ? "bg-accent-soft font-semibold text-accent-text"
                    : "bg-surface font-medium text-text hover:bg-bg"
                }`}
              >
                <span>{item.question}</span>
                <span className="shrink-0 font-mono text-xs" aria-hidden="true">
                  &rarr;
                </span>
              </button>
            );
          })}
        </div>

        <div
          role="tabpanel"
          aria-live="polite"
          className="flex flex-col justify-between gap-6 bg-bg p-6"
        >
          <div>
            <p className="font-mono text-[11px] tracking-wider text-accent-text uppercase">
              ENTRY 0{active + 1} / 0{FAQ_ITEMS.length}
            </p>
            <h3 className="mt-2 text-lg font-semibold text-text">{current.question}</h3>
            <p className="mt-3 text-sm leading-relaxed text-text-secondary sm:text-ui">
              {current.answer}
            </p>
          </div>
          <a
            href="mailto:hello@strivon.dev"
            className="inline-flex w-fit items-center gap-2 font-mono text-xs font-medium text-accent-text hover:underline"
          >
            Missing a question? Email hello@strivon.dev &rarr;
          </a>
        </div>
      </div>
    </Section>
  );
}
