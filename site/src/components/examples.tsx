"use client";

import { useState } from "react";
import { Section, SectionHeading } from "@/components/section";

const CASES = [
  {
    tab: "Review",
    command: "/review",
    title: "Findings on the lines that changed",
    description:
      "Separate passes check correctness, security, quality, and tests. A final pass drops duplicates and weak findings before anything is posted.",
    bullets: [
      "Each finding is an inline comment, with a summary in the conversation",
      "Runs when the pull request opens or is approved, or when you comment /review",
      "P0 to P2 findings fail the Strivon Review check. P3 findings do not",
      "Small docs-only pull requests get a shorter check instead of a full review",
    ],
    mock: {
      heading: "Strivon review",
      body: "Concurrent reads can both miss the lock and overwrite each other in src/config.ts.",
      rows: [
        { tone: "high", line: "src/config.ts:84", text: "Race on the shared settings map." },
        { tone: "medium", line: "src/worker.ts:41", text: "Shutdown path lacks a drained-queue test." },
      ],
    },
  },
  {
    tab: "Describe",
    command: "/describe",
    title: "A readable summary in the pull request body",
    description:
      "Strivon fills an empty description with a change type, summary bullets, a diagram, and a file walkthrough.",
    bullets: [
      "Runs when a pull request opens, or when you comment /describe",
      "FEATURE_TITLE_REWRITE also lets it rewrite the title",
      "FEATURE_DESCRIBE=off turns it off",
    ],
    mock: {
      heading: "PR description",
      body: "Moves environment settings into one reader, so every worker sees the same values.",
      rows: [
        { tone: "info", line: "Type", text: "Refactor, configuration" },
        { tone: "info", line: "Files", text: "src/config.ts, src/worker.ts, tests/settings.test.ts" },
      ],
    },
  },
  {
    tab: "Ask",
    command: "/ask",
    title: "Answers in the same thread",
    description:
      "Comment /ask and a question, or mention the App, and Strivon answers in the same thread.",
    bullets: [
      "The answer cites the lines it is based on",
      "It can see the CI status of the latest commit",
      "Strivon redacts secrets before it posts a reply",
    ],
    mock: {
      heading: "/ask why is the lock needed?",
      body: "Without it, two workers can both read a missing key and write different values. The lock serializes that path.",
      rows: [
        { tone: "info", line: "Evidence", text: "src/config.ts:71-92" },
        { tone: "info", line: "CI", text: "all checks pass on abc123" },
      ],
    },
  },
  {
    tab: "Triage",
    command: "/triage",
    title: "Fix earlier findings and push the result",
    description:
      "Preview the fixes as a diff, then apply them. /triage on its own applies fixes without a preview.",
    bullets: [
      "/triage preview shows the diff and pushes nothing",
      "/triage all applies the previewed fixes to the same commit",
      "Each finding is marked fixed or dismissed",
      "A dismissed finding comes with a suggested rule so it does not come back",
    ],
    mock: {
      heading: "Triage report",
      body: "1 fixed, 1 dismissed. Preview ready for /triage all.",
      rows: [
        { tone: "high", line: "fixed", text: "Added the settings lock before dual writes." },
        { tone: "medium", line: "dismissed", text: "Test coverage gap kept as a follow-up." },
      ],
    },
  },
] as const;

export function Examples() {
  const [active, setActive] = useState(0);
  const current = CASES[active];

  return (
    <Section id="examples" labelledBy="examples-heading">
      <SectionHeading
        id="examples-heading"
        eyebrow="Examples"
        title="What Strivon posts on a pull request"
        description="Four commands. Each answer appears in the pull request thread."
      />

      <div className="mt-10 tabs-shell">
        <div className="flex gap-1 overflow-x-auto scrollbar-none" role="tablist" aria-label="Examples">
          {CASES.map((item, index) => (
            <button
              key={item.tab}
              type="button"
              role="tab"
              aria-selected={index === active}
              className={`tabs-tab btn h-10 shrink-0 px-4 font-medium ${
                index === active
                  ? "bg-surface text-text shadow-soft"
                  : "bg-transparent text-text-secondary"
              }`}
              onClick={() => setActive(index)}
            >
              {item.tab}
            </button>
          ))}
        </div>

        <div className="tabs-panel grid gap-6 p-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-10 lg:p-6">
          <div>
            <code className="chip font-mono font-medium text-accent-text">{current.command}</code>
            <h3 className="mt-4 text-xl font-medium tracking-[-0.015em] text-text">{current.title}</h3>
            <p className="mt-3 text-ui leading-relaxed text-text-secondary">{current.description}</p>
            <ul className="mt-5 space-y-2.5">
              {current.bullets.map((bullet) => (
                <li key={bullet} className="flex gap-2.5 text-sm leading-relaxed text-text-secondary">
                  <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-accent-solid" />
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="tabs-media window overflow-hidden bg-surface p-4 text-left">
            <p className="text-ui font-semibold text-text">{current.mock.heading}</p>
            <p className="mt-2 text-sm leading-relaxed text-text-secondary">{current.mock.body}</p>
            <div className="mt-4 space-y-2">
              {current.mock.rows.map((row) => (
                <div key={row.line} className="rounded-md bg-surface-raised px-3 py-2 shadow-ring">
                  <p className="text-meta font-medium text-accent-text">
                    {row.tone} · {row.line}
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">{row.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Section>
  );
}
