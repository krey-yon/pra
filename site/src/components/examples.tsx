"use client";

import { useState } from "react";
import { Section, SectionHeading } from "@/components/section";

const CASES = [
  {
    tab: "/review",
    command: "/review · /review full",
    title: "Verified findings anchored to changed lines",
    description:
      "Line-numbered diff hunks pass through symbol-impact expansion and a bounded ReAct loop. Before posting, findings clear citation verification, reflection, optional consensus, and Check Run gating.",
    bullets: [
      "Skips lockfiles, generated artifacts, drafts, and bot PRs before LLM spend",
      "Redacts secrets and strips invisible Unicode/bidi controls pre-LLM",
      "Includes Prompt To Fix With AI toggles & Fix in Claude / Codex links",
      "Deduplicates comments on re-push and emits Strivon Review Check Runs",
    ],
    mock: {
      heading: "Strivon review · Grade B+",
      body: "Concurrent reads can miss the settings lock in src/config.ts; verified against hunk lines.",
      rows: [
        { tone: "high", line: "src/config.ts:84", text: "Race on the shared settings cache before mutex acquisition." },
        { tone: "medium", line: "migrations/0026.sql:2", text: "CREATE INDEX without CONCURRENTLY locks table writes." },
      ],
    },
  },
  {
    tab: "/diagram",
    command: "/diagram [focus]",
    title: "Mermaid architecture graphs with source links",
    description:
      "Generate a GitDiagram-style Mermaid flow diagram and mdxcn module tree mapping how the pull request connects across modules, with clickable file links.",
    bullets: [
      "Focus on a subsystem with /diagram auth or /diagram worker",
      "Renders Mermaid graphs directly inside GitHub PR comments",
      "Pairs diagrams with an ASCII module tree and source blob links",
    ],
    mock: {
      heading: "PR Architecture Diagram",
      body: "Maps webhook intake through fenced queue execution to the verifier gate.",
      rows: [
        { tone: "mermaid", line: "Flow", text: "Webhook -> Admission -> pg-boss -> ReAct -> Verifier -> Review" },
        { tone: "links", line: "Files", text: "src/execution/admission.ts · src/runtime/verifier.ts" },
      ],
    },
  },
  {
    tab: "/checks",
    command: "/checks [focus]",
    title: "Automated CI failure diagnosis",
    description:
      "When a GitHub Actions workflow fails, Strivon reads check annotations and tail-sliced Actions logs to explain the concrete root cause and suggest a minimal fix.",
    bullets: [
      "Runs automatically on failed workflow_run events or via /checks",
      "Cross-references failing log tails against the current PR diff",
      "Frames CI logs inside untrusted envelopes to block prompt injection",
    ],
    mock: {
      heading: "CI Failure Diagnosis",
      body: "typecheck-and-lint failed in src/cli/review.ts after introducing a new optional flag.",
      rows: [
        { tone: "root_cause", line: "src/cli/review.ts:128", text: "Missing null guard on parsed timeout before AbortSignal.timeout()." },
        { tone: "fix", line: "Suggestion", text: "Validate integer range 1..3600 in parsePositiveTimeoutSeconds." },
      ],
    },
  },
  {
    tab: "/improve",
    command: "/improve",
    title: "Targeted reliability fixes on demand",
    description:
      "Run /improve to focus Strivon on concrete reliability improvements, edge-case hardening, and committable suggestion blocks scoped strictly to the PR diff.",
    bullets: [
      "Enforces conventions from .strivon.yml, AGENTS.md, CLAUDE.md & Cursor/Copilot rules",
      "Respects team memory saved with /remember and /dismiss",
      "Skips stylistic nitpicks that fail the reflection confidence check",
    ],
    mock: {
      heading: "Strivon improve",
      body: "Suggested fix keeps hunk numbering monotonic across multi-file patches.",
      rows: [
        { tone: "suggestion", line: "src/runtime/line-anchor.ts:62", text: "Guard start_line < line before emitting multi-line review anchor." },
        { tone: "info", line: "src/runtime/line-anchor.test.ts:19", text: "Add boundary test for single-line replacement ranges." },
      ],
    },
  },
  {
    tab: "/describe",
    command: "/describe",
    title: "Structured summary & change walkthrough",
    description:
      "Generates a scannable PR overview with change classification, Important Files Changed grades, risk tags, and walkthrough blocks.",
    bullets: [
      "Runs on pull request open or whenever you comment /describe",
      "Supports sticky comment updates or fenced PR body mode",
      "Configurable per repository in .strivon.yml",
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
    title: "Cited answers in conversation or inline threads",
    description:
      "Comment /ask in the PR conversation—or reply directly on any inline review comment—and Strivon answers with exact file lines and repository context.",
    bullets: [
      "Cites exact file ranges from read-only repository inspection",
      "Works in both top-level PR comments and nested review threads",
      "Redacts matched secret patterns before sending context to models",
    ],
    mock: {
      heading: "/ask why is the lock needed here?",
      body: "Two concurrent workers can read a cold key simultaneously and overwrite initialized state. Serializing initialization prevents torn updates.",
      rows: [
        { tone: "info", line: "Evidence", text: "src/config.ts:71-92" },
        { tone: "info", line: "Thread", text: "Replied inline on src/config.ts:84" },
      ],
    },
  },
  {
    tab: "/remember",
    command: "/remember · /forget · /dismiss",
    title: "Persistent team memory & multi-tool rules",
    description:
      "Teach Strivon codebase conventions once using /remember, remove rules with /forget, or record false_positive vs wontfix feedback with /dismiss.",
    bullets: [
      "Persists rules in PostgreSQL (path-scoped memory & finding lifecycle)",
      "Auto-loads AGENTS.md, CLAUDE.md, .github/copilot-instructions.md, .cursorrules & .cursor/rules/*.mdc",
      "Recalls relevant rules across future commits and pull requests",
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
