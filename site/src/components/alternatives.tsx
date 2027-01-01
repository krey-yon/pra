import { Section, SectionHeading } from "@/components/section";
import { ALTERNATIVE_ROWS } from "@/lib/content";

export function Alternatives() {
  return (
    <Section id="compare" labelledBy="compare-heading">
      <SectionHeading
        id="compare-heading"
        eyebrow="[04] ARCHITECTURE MATRIX"
        meta="LICENSE, DEPLOYMENT & KEYS"
        title="Strivon compared to OSS & hosted reviewers"
        description="Honest architectural tradeoffs across licensing, where code runs, and who owns keys and memory."
      />

      <div className="mt-6 overflow-x-auto border border-line">
        <table className="min-w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line bg-bg font-mono text-[11px] tracking-wider text-text-tertiary uppercase">
              <th className="border-r border-line px-4 py-3 font-medium">Tool</th>
              <th className="border-r border-line px-4 py-3 font-medium">License</th>
              <th className="border-r border-line px-4 py-3 font-medium">Deployment</th>
              <th className="px-4 py-3 font-medium">Key Difference</th>
            </tr>
          </thead>
          <tbody>
            {ALTERNATIVE_ROWS.map((row, index) => {
              const isStrivon = index === 0;
              return (
                <tr
                  key={row.tool}
                  className={`border-b border-line last:border-b-0 ${
                    isStrivon ? "bg-accent-soft" : "bg-surface"
                  }`}
                >
                  <td
                    className={`border-r border-line px-4 py-3.5 font-medium ${
                      isStrivon ? "font-mono text-accent-text" : "text-text"
                    }`}
                  >
                    {row.tool}
                  </td>
                  <td className="border-r border-line px-4 py-3.5 font-mono text-xs text-text-secondary">
                    {row.license}
                  </td>
                  <td className="border-r border-line px-4 py-3.5 text-text-secondary">
                    {row.deployment}
                  </td>
                  <td className="px-4 py-3.5 text-text-secondary">{row.difference}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
