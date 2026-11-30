"use client";

import { useState } from "react";
import { Section, SectionHeading } from "@/components/section";

const CASES = [
  {
    tab: "/review",
    command: "/review",
    title: "Verified findings anchored to changed lines",
    description:
      "Line-numbered diff hunks pass through a bounded ReAct loop with read-only repo tools. Before posting, a verification gate checks anchors and runs an adversarial reflection pass.",
    bullets: [
      "Deterministic noise filter skips lockfiles and generated assets",
      "Reads full files, callers, and directory trees before commenting",
      "Deduplicates against existing PR comments and prior review threads",
      "Runs automatically on PR open/push or on demand via /review",
    ],
    mock: {
      heading: "Strivon review",
      body: "Concurrent reads can miss the settings lock in src/config.ts; guarded and verified against hunk lines.",
      rows: [
        { tone: "high", line: "src/config.ts:84", text: "Race on the shared settings cache before mutex acquisition." },
        { tone: "medium", line: "src/worker.ts:41", text: "Graceful shutdown path lacks a drained-queue test case." },
      ],
    },
  },
  {
    tab: "/improve",
    command: "/improve",
    title: "Targeted code improvements on demand",
    description:
      "Run /improve to focus Strivon on concrete code quality, edge-case hardening, and maintainability suggestions scoped strictly to the PR diff.",
    bullets: [
      "Enforces repository conventions from .strivon.yml and AGENTS.md",
      "Respects memory rules saved with /remember or dismissed threads",
      "Skips stylistic nitpicks that fail the reflection confidence check",
    ],
    mock: {
      heading: "Strivon improve",
      body: "Suggested simplification in src/runtime/prompt.ts keeps hunk numbering monotonic across multi-file patches.",
      rows: [
        { tone: "suggestion", line: "src/runtime/prompt.ts:62", text: "Extract shared anchor validator helper for review & describe." },
        { tone: "info", line: "tests/prompt.test.ts:19", text: "Add boundary assertion for zero-context diff headers." },
      ],
    },
  },
  {
    tab: "/describe",
    command: "/describe",
    title: "Structured summary in the pull request body",
    description:
      "Populates pull request descriptions with a concise summary, change type classification, risk notes, and a grouped file walkthrough.",
    bullets: [
      "Runs on pull request open or whenever you comment /describe",
      "Can refresh the pull request title when policy enables title rewrite",
      "Configurable per repository via the web console",
    ],
    mock: {
      heading: "PR description",
      body: "Consolidates environment configuration into a single validated reader so workers see uniform defaults.",
      rows: [
        { tone: "info", line: "Type", text: "Refactor · configuration & worker startup" },
        { tone: "info", line: "Files", text: "src/config.ts, src/worker.ts, tests/settings.test.ts" },
      ],
    },
  },
  {
    tab: "/ask",
    command: "/ask <question>",
    title: "Direct answers in the thread or inline comment",
    description:
      "Comment /ask in the PR conversation—or reply directly on any inline review comment—and Strivon answers with cited diff lines and repository context.",
    bullets: [
      "Cites exact file ranges and commit context from read-only inspection",
      "Works both in top-level PR comments and nested review threads",
      "Redacts matched secret patterns before posting any reply",
    ],
    mock: {
      heading: "/ask why is the lock needed here?",
      body: "Two concurrent workers can read a cold key simultaneously and overwrite initialized state. Serializing the read-init path prevents torn updates.",
      rows: [
        { tone: "info", line: "Evidence", text: "src/config.ts:71-92" },
        { tone: "info", line: "Thread", text: "Replied inline on src/config.ts:84" },
      ],
    },
  },
  {
    tab: "/remember",
    command: "/remember · /forget",
    title: "Persistent team memory in PostgreSQL",
    description:
      "Teach Strivon codebase conventions once using /remember or /forget, or simply dismiss a noisy inline review comment to record a lasting rule.",
    bullets: [
      "Persists rules in PostgreSQL (migrations/0005_agent_memory.sql)",
      "Automatically merges base-branch .strivon.yml, AGENTS.md, and CLAUDE.md",
      "Recalls relevant rules on future commits and pull requests",
    ],
    mock: {
      heading: "Repository memory updated",
      body: "Saved convention to cross-run Postgres memory for acme/api.",
      rows: [
        { tone: "remember", line: "/remember", text: "Always scope tenant queries with org_id in repository methods." },
        { tone: "info", line: "Status", text: "Active across future /review and /improve passes" },
      ],
    },
  },
] as const;

export function Examples() {
  const [active, setActive] = useState(0);
  const current = CASES[active] ?? CASES[0];

  return (
    <Section id="examples" labelledBy="examples-heading">
      <SectionHeading
        id="examples-heading"
        eyebrow="[02] SLASH COMMAND SPEC"
        meta="GITHUB PR INTERFACE"
        title="What Strivon posts on a pull request"
        description="Comment a command in any PR conversation or reply directly inside a review thread."
      />

      <div className="mt-6">
        <div
          className="inline-flex max-w-full overflow-x-auto border border-b-0 border-line bg-bg scrollbar-none"
          role="tablist"
          aria-label="Slash commands"
        >
          {CASES.map((item, index) => {
            const isSelected = index === active;
            return (
              <button
                key={item.tab}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActive(index)}
                className={`shrink-0 cursor-pointer border-r border-line px-4 py-2 font-mono text-xs last:border-r-0 transition-colors ${
                  isSelected
                    ? "bg-text font-medium text-on-accent"
                    : "bg-transparent text-text-secondary hover:bg-surface hover:text-text"
                }`}
              >
                {item.tab}
              </button>
            );
          })}
        </div>

        <div className="grid border border-line border-t-2 border-t-text bg-surface lg:grid-cols-2">
          <div className="border-b border-line p-6 lg:border-r lg:border-b-0">
            <code className="inline-block border border-wash-strong bg-accent-soft px-2 py-0.5 font-mono text-xs text-accent-text">
              {current.command}
            </code>
            <h3 className="mt-3 text-lg font-semibold text-text">{current.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-text-secondary">
              {current.description}
            </p>
            <ul className="mt-4 divide-y divide-dashed divide-line border-t border-dashed border-line font-mono text-xs text-text-secondary">
              {current.bullets.map((bullet) => (
                <li key={bullet} className="py-2">
                  * {bullet}
                </li>
              ))}
            </ul>
          </div>

          <div className="bg-bg p-6">
            <div className="border border-line bg-surface p-5">
              <p className="font-mono text-sm font-semibold text-text">{current.mock.heading}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
                {current.mock.body}
              </p>
              <div className="mt-4 divide-y divide-line border-t border-line">
                {current.mock.rows.map((row) => (
                  <div key={row.line} className="pt-3 mt-3 first:mt-0 first:border-t-0 first:pt-0">
                    <code className="block font-mono text-xs font-medium text-accent-text">
                      {row.tone} · {row.line}
                    </code>
                    <p className="mt-0.5 text-sm text-text-secondary">{row.text}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </Section>
  );
}
