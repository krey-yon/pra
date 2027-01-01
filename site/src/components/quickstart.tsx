import type { ReactNode } from "react";
import { ButtonLink } from "@/components/button";
import { CopyButton } from "@/components/copy-button";
import { Section, SectionHeading } from "@/components/section";
import { ChevronRight } from "@/components/vitrum-icons";
import {
  APP_FIELDS,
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
        meta="DOCKER + GITHUB APP"
        title="Three steps from a fresh machine to a review"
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

      <ol className="mt-6 grid border border-line lg:grid-cols-3">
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
            <ul className="grid gap-1.5 font-mono text-xs">
              {SLASH_COMMANDS.map((cmd) => (
                <li
                  key={cmd}
                  className="border border-line bg-surface px-2.5 py-1.5 font-medium text-accent-text"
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
