import type { ReactNode } from "react";

type SectionProps = {
  readonly id: string;
  readonly labelledBy: string;
  readonly className?: string;
  readonly children: ReactNode;
};

export function Section({ id, labelledBy, className, children }: SectionProps) {
  return (
    <section id={id} aria-labelledby={labelledBy} className={`dossier-band scroll-mt-16 ${className ?? ""}`}>
      {children}
    </section>
  );
}

export function Eyebrow({
  children,
  meta,
}: {
  readonly children: ReactNode;
  readonly meta?: string;
}) {
  return (
    <div className="dossier-kicker">
      <p>{children}</p>
      {meta ? <span className="dossier-kicker-meta hidden sm:inline">{meta}</span> : null}
    </div>
  );
}

type SectionTitleProps = {
  readonly id: string;
  readonly eyebrow: string;
  readonly meta?: string;
  readonly figure?: ReactNode;
  readonly children: ReactNode;
};

export function SectionTitle({ id, eyebrow, meta, figure, children }: SectionTitleProps) {
  return (
    <>
      <Eyebrow meta={meta}>{eyebrow}</Eyebrow>
      {figure}
      <h2
        id={id}
        className="text-[clamp(1.65rem,2.7vw,2.2rem)] font-semibold leading-[1.15] tracking-[-0.025em] text-text"
      >
        {children}
      </h2>
    </>
  );
}

type SectionHeadingProps = {
  readonly id: string;
  readonly eyebrow: string;
  readonly meta?: string;
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
};

export function SectionHeading({
  id,
  eyebrow,
  meta,
  title,
  description,
  action,
}: SectionHeadingProps) {
  return (
    <div>
      <Eyebrow meta={meta}>{eyebrow}</Eyebrow>
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-10">
        <div className="max-w-2xl">
          <h2
            id={id}
            className="text-[clamp(1.65rem,2.7vw,2.2rem)] font-semibold leading-[1.15] tracking-[-0.025em] text-text"
          >
            {title}
          </h2>
          {description ? (
            <p className="mt-2 max-w-[60ch] text-sm leading-relaxed text-text-secondary sm:text-ui">
              {description}
            </p>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    </div>
  );
}
