import { ChevronRight } from "@/components/vitrum-icons";
import { ButtonLink } from "@/components/button";
import { CopyButton } from "@/components/copy-button";
import { Section, SectionHeading } from "@/components/section";
import {
  APP_FIELDS,
  COMPOSE_SNIPPET,
  DOCS_URL,
  ENV_SNIPPET,
  QUICKSTART_INTRO,
  QUICKSTART_STEPS,
  SLASH_COMMANDS,
} from "@/lib/content";

const [STEP_ONE, STEP_TWO, STEP_THREE] = QUICKSTART_STEPS;

export function Quickstart() {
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
        <li className="flex flex-col justify-between gap-4 border-b border-line p-5 lg:border-r lg:border-b-0">
          <div>
            <span className="font-mono text-[11px] font-semibold tracking-wider text-accent-text uppercase">
              STEP {STEP_ONE.n}
            </span>
            <h3 className="mt-1.5 text-base font-semibold text-text">{STEP_ONE.title}</h3>
            <p className="mt-2 text-xs leading-relaxed text-text-secondary sm:text-sm">
              {STEP_ONE.body}
            </p>
          </div>
          <dl className="divide-y divide-dashed divide-line border border-line bg-bg px-3.5 py-1.5 font-mono text-xs">
            {APP_FIELDS.map((field) => (
              <div key={field.label} className="py-2">
                <dt className="text-[10px] tracking-wider text-text-tertiary uppercase">
                  {field.label}
                </dt>
                <dd
                  className={
                    field.mono
                      ? "mt-0.5 break-all text-accent-text"
                      : "mt-0.5 leading-relaxed text-text"
                  }
                >
                  {field.value}
                </dd>
              </div>
            ))}
          </dl>
        </li>

        <li className="flex flex-col justify-between gap-4 border-b border-line p-5 lg:border-r lg:border-b-0">
          <div>
            <span className="font-mono text-[11px] font-semibold tracking-wider text-accent-text uppercase">
              STEP {STEP_TWO.n}
            </span>
            <h3 className="mt-1.5 text-base font-semibold text-text">{STEP_TWO.title}</h3>
            <p className="mt-2 text-xs leading-relaxed text-text-secondary sm:text-sm">
              {STEP_TWO.body}
            </p>
          </div>
          <div className="space-y-3">
            <div className="border border-line bg-bg p-3">
              <div className="flex items-center justify-between gap-2 pb-2">
                <span className="font-mono text-[10px] tracking-wider text-text-tertiary uppercase">
                  Terminal
                </span>
                <CopyButton text="bash scripts/install.sh" label="Copy" variant="ghost" />
              </div>
              <pre className="overflow-x-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-text">
                {COMPOSE_SNIPPET}
              </pre>
            </div>
            <pre className="overflow-x-auto border border-line bg-bg p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-text-secondary">
              {ENV_SNIPPET}
            </pre>
          </div>
        </li>

        <li className="flex flex-col justify-between gap-4 p-5">
          <div>
            <span className="font-mono text-[11px] font-semibold tracking-wider text-accent-text uppercase">
              STEP {STEP_THREE.n}
            </span>
            <h3 className="mt-1.5 text-base font-semibold text-text">{STEP_THREE.title}</h3>
            <p className="mt-2 text-xs leading-relaxed text-text-secondary sm:text-sm">
              {STEP_THREE.body}
            </p>
          </div>
          <div className="border border-line bg-bg p-3.5">
            <p className="mb-2.5 font-mono text-[10px] tracking-wider text-text-tertiary uppercase">
              Supported PR &amp; Thread Commands
            </p>
            <ul className="grid gap-1.5 font-mono text-xs">
              {SLASH_COMMANDS.map((command) => (
                <li
                  key={command}
                  className="border border-line bg-surface px-2.5 py-1.5 font-medium text-accent-text"
                >
                  {command}
                </li>
              ))}
            </ul>
          </div>
        </li>
      </ol>
    </Section>
  );
}
