import type { ReactNode } from "react";
import { ButtonLink } from "@/components/button";
import { Section, SectionHeading } from "@/components/section";
import {
  APP_FIELDS,
  COMPOSE_SNIPPET,
  DOCS_URL,
  ENV_SNIPPET,
  QUICKSTART_HEADING,
  QUICKSTART_INTRO,
  QUICKSTART_STEPS,
  SLASH_COMMANDS,
} from "@/lib/content";
import { ChevronRight } from "@/components/vitrum-icons";

const [STEP_ONE, STEP_TWO, STEP_THREE] = QUICKSTART_STEPS;

function Step({
  n,
  title,
  body,
  children,
}: {
  readonly n: string;
  readonly title: string;
  readonly body: string;
  readonly children: ReactNode;
}) {
  return (
    <li className="grid gap-6 card p-6 sm:p-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-12">
      <div>
        <p className="tabular inline-flex h-7 -rotate-2 items-center rounded-full sky-tint px-2.5 text-xs font-semibold whitespace-nowrap text-accent-text shadow-soft">
          Step {n}
        </p>
        <h3 className="mt-4 text-xl font-medium tracking-[-0.015em] text-text">{title}</h3>
        <p className="mt-3 text-ui leading-relaxed text-text-secondary">{body}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </li>
  );
}

function CodeBlock({ label, code }: { readonly label: string; readonly code: string }) {
  return (
    <div className="overflow-hidden rounded-md bg-surface-raised shadow-ring">
      <div className="flex items-center justify-between border-b border-line px-4 py-2">
        <p className="text-xs font-medium text-text-tertiary">{label}</p>
      </div>
      <pre className="overflow-x-auto px-4 py-3 font-mono text-sm leading-relaxed text-text whitespace-pre-wrap">
        {code}
      </pre>
    </div>
  );
}

export function Quickstart() {
  return (
    <Section id="usage" labelledBy="usage-heading">
      <SectionHeading
        id="usage-heading"
        eyebrow={QUICKSTART_HEADING}
        title="Three steps from a fresh machine to a review"
        description={QUICKSTART_INTRO}
        action={
          <ButtonLink
            href={DOCS_URL}
            variant="secondary"
            trailingIcon={<ChevronRight className="size-4 text-text-tertiary" />}
          >
            Open the guide
          </ButtonLink>
        }
      />

      <ol className="mt-10 space-y-4 sm:mt-12">
        <Step n={STEP_ONE.n} title={STEP_ONE.title} body={STEP_ONE.body}>
          <dl className="divide-y divide-line rounded-md bg-surface-raised px-5 shadow-ring">
            {APP_FIELDS.map((field) => (
              <div
                key={field.label}
                className="grid gap-1 py-4 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4"
              >
                <dt className="text-xs font-medium text-text-tertiary sm:pt-0.5">{field.label}</dt>
                <dd
                  className={
                    field.mono
                      ? "font-mono text-sm break-words text-accent-text"
                      : "text-sm leading-relaxed text-text-secondary"
                  }
                >
                  {field.value}
                </dd>
              </div>
            ))}
          </dl>
        </Step>

        <Step n={STEP_TWO.n} title={STEP_TWO.title} body={STEP_TWO.body}>
          <div className="space-y-4">
            <CodeBlock label="Terminal" code={COMPOSE_SNIPPET} />
            <div>
              <p className="mb-2 text-xs font-medium text-text-tertiary">Console onboarding</p>
              <CodeBlock label="Setup link" code={ENV_SNIPPET} />
            </div>
          </div>
        </Step>

        <Step n={STEP_THREE.n} title={STEP_THREE.title} body={STEP_THREE.body}>
          <ul className="flex flex-wrap gap-2">
            {SLASH_COMMANDS.map((command) => (
              <li key={command}>
                <code className="chip font-mono font-medium text-accent-text">{command}</code>
              </li>
            ))}
          </ul>
        </Step>
      </ol>
    </Section>
  );
}
