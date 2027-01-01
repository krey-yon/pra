import type { ReactNode } from "react";
import { ButtonLink } from "@/components/button";
import { CopyButton } from "@/components/copy-button";
import { Section, SectionHeading } from "@/components/section";
import { ChevronRight } from "@/components/vitrum-icons";
import {
  ACTION_SNIPPET,
  APP_FIELDS,
  CLI_SNIPPET,
  COMPOSE_SNIPPET,
  DOCS_URL,
  ENV_SNIPPET,
  QUICKSTART_INTRO,
  QUICKSTART_STEPS,
  SLASH_COMMANDS,
} from "@/lib/content";

function StepCard({
  stepNumber,
  title,
  description,
  withDivider,
  children,
}: {
  readonly stepNumber: string;
  readonly title: string;
  readonly description: string;
  readonly withDivider: boolean;
  readonly children: ReactNode;
}) {
  const borderClasses = withDivider
    ? "border-b border-line lg:border-b-0 lg:border-r"
    : "";
  return (
    <li className={`flex flex-col justify-between gap-4 p-5 ${borderClasses}`}>
      <div>
        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-accent-text">
          STEP {stepNumber}
        </span>
        <h3 className="mt-1.5 text-base font-semibold text-text">{title}</h3>
        <p className="mt-2 text-xs leading-relaxed text-text-secondary sm:text-sm">
          {description}
        </p>
      </div>
      {children}
    </li>
  );
}

export function Quickstart() {
  const [appStep, deployStep, commandStep] = QUICKSTART_STEPS;

  return (
    <Section id="usage" labelledBy="usage-heading">
      <SectionHeading
        id="usage-heading"
        eyebrow="[06] QUICKSTART"
        meta="ACTION · CLI · DOCKER & PAAS"
        title="Start in 30 seconds — or self-host the full stack"
        description={QUICKSTART_INTRO}
        action={
          <ButtonLink
            href={DOCS_URL}
            variant="secondary"
            trailingIcon={<ChevronRight className="size-4 text-text-tertiary" />}
          >
            Open full docs
          </ButtonLink>
        }
      />

      <div className="mt-6 grid border border-line lg:grid-cols-2">
        <div className="flex flex-col justify-between gap-3 border-b border-line bg-bg p-5 lg:border-r lg:border-b-0">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-accent-text">
                FAST PATH 01 · GITHUB ACTION (NO SERVER)
              </span>
              <CopyButton text={ACTION_SNIPPET} label="Copy YAML" variant="ghost" />
            </div>
            <p className="mt-1 text-xs leading-relaxed text-text-secondary">
              Posts deduplicated inline PR comments, writes <code className="font-mono">$GITHUB_STEP_SUMMARY</code>,
              exports SARIF 2.1.0, and enforces <code className="font-mono">max-cost-usd</code>.
            </p>
          </div>
          <pre className="overflow-x-auto whitespace-pre border border-line bg-surface p-3 font-mono text-[11.5px] leading-relaxed text-text">
            {ACTION_SNIPPET}
          </pre>
        </div>

        <div className="flex flex-col justify-between gap-3 bg-bg p-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-accent-text">
                FAST PATH 02 · LOCAL CLI (NO DATABASE)
              </span>
              <CopyButton text={CLI_SNIPPET} label="Copy CLI" variant="ghost" />
            </div>
            <p className="mt-1 text-xs leading-relaxed text-text-secondary">
              Review staged or branch diffs locally, adjudicate external SARIF alerts, or run in
              GitLab CI &amp; Bitbucket Pipelines templates (<code className="font-mono">deploy/ci/</code>).
            </p>
          </div>
          <pre className="overflow-x-auto whitespace-pre border border-line bg-surface p-3 font-mono text-[11.5px] leading-relaxed text-text">
            {CLI_SNIPPET}
          </pre>
        </div>
      </div>

      <p className="mt-6 font-mono text-[11px] font-semibold uppercase tracking-wider text-text-tertiary">
        FULL SELF-HOSTED PLATFORM · DOCKER + POSTGRESQL 16 + ADMIN CONSOLE (OR RAILWAY / RENDER / FLY.IO / COOLIFY)
      </p>

      <ol className="mt-2.5 grid border border-line lg:grid-cols-3">
        <StepCard
          stepNumber={appStep.n}
          title={appStep.title}
          description={appStep.body}
          withDivider
        >
          <dl className="divide-y divide-dashed divide-line border border-line bg-bg px-3.5 py-1.5 font-mono text-xs">
            {APP_FIELDS.map((entry) => (
              <div key={entry.label} className="py-2">
                <dt className="text-[10px] uppercase tracking-wider text-text-tertiary">
                  {entry.label}
                </dt>
                <dd
                  className={
                    entry.mono
                      ? "mt-0.5 break-all text-accent-text"
                      : "mt-0.5 leading-relaxed text-text"
                  }
                >
                  {entry.value}
                </dd>
              </div>
            ))}
          </dl>
        </StepCard>

        <StepCard
          stepNumber={deployStep.n}
          title={deployStep.title}
          description={deployStep.body}
          withDivider
        >
          <div className="space-y-3">
            <div className="border border-line bg-bg p-3">
              <div className="flex items-center justify-between gap-2 pb-2">
                <span className="font-mono text-[10px] uppercase tracking-wider text-text-tertiary">
                  Terminal
                </span>
                <CopyButton text="bash scripts/install.sh" label="Copy" variant="ghost" />
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-text">
                {COMPOSE_SNIPPET}
              </pre>
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap border border-line bg-bg p-3 font-mono text-[11.5px] leading-relaxed text-text-secondary">
              {ENV_SNIPPET}
            </pre>
          </div>
        </StepCard>

        <StepCard
          stepNumber={commandStep.n}
          title={commandStep.title}
          description={commandStep.body}
          withDivider={false}
        >
          <div className="border border-line bg-bg p-3.5">
            <p className="mb-2.5 font-mono text-[10px] uppercase tracking-wider text-text-tertiary">
              Supported PR &amp; Thread Commands
            </p>
            <ul className="grid grid-cols-1 gap-1.5 font-mono text-xs sm:grid-cols-2 lg:grid-cols-1">
              {SLASH_COMMANDS.map((cmd) => (
                <li
                  key={cmd}
                  className="border border-line bg-surface px-2.5 py-1 font-medium text-accent-text"
                >
                  {cmd}
                </li>
              ))}
            </ul>
          </div>
        </StepCard>
      </ol>
    </Section>
  );
}
