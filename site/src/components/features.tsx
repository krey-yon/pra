import { ChevronRight, Gauge, GitPullRequest, MessageSquare, ScanSearch, Server } from "@/components/vitrum-icons";
import { ButtonLink } from "@/components/button";
import { Section, SectionTitle } from "@/components/section";
import { DOCS_URL, FEATURES } from "@/lib/content";

const STEP_ICONS = [Server, GitPullRequest, ScanSearch, MessageSquare, Gauge] as const;

export function Features() {
  return (
    <Section id="features" labelledBy="features-heading">
      <div className="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionTitle id="features-heading" eyebrow="How it works">
            How a pull request gets its first pass
          </SectionTitle>
          <p className="mt-4 max-w-[52ch] text-base leading-relaxed text-text-secondary sm:text-lead">
            Deploy once. After that, every pull request goes through the same five steps, and all
            of the output appears in GitHub.
          </p>
          <div className="mt-8">
            <ButtonLink
              href={DOCS_URL}
              variant="secondary"
              trailingIcon={<ChevronRight className="size-4 text-text-tertiary" />}
            >
              Read the install guide
            </ButtonLink>
          </div>
        </div>

        <ol>
          {FEATURES.map((feature, index) => {
            const Icon = STEP_ICONS[index % STEP_ICONS.length];
            const last = index === FEATURES.length - 1;
            return (
              <li
                key={feature.title}
                className="relative grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-5 pb-10 last:pb-0 sm:gap-x-6"
              >
                {last ? null : (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-12 bottom-0 left-[1.375rem] w-px -translate-x-1/2 bg-line"
                  />
                )}
                <span className="grid size-11 place-items-center rounded-full sky-tint text-accent-text shadow-soft">
                  <Icon className="size-5" />
                </span>
                <div className="min-w-0 pt-1.5">
                  <p className="tabular text-xs font-medium text-text-tertiary">Step {index + 1}</p>
                  <h3 className="mt-1 text-lg leading-snug font-medium text-text sm:text-xl">
                    {feature.title}
                  </h3>
                  <p className="mt-2 text-ui leading-relaxed text-text-secondary">{feature.detail}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </Section>
  );
}
