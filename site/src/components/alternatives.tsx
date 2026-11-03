import { Section, SectionHeading } from "@/components/section";
import { ALTERNATIVE_ROWS } from "@/lib/content";

export function Alternatives() {
  return (
    <Section id="compare" labelledBy="compare-heading">
      <SectionHeading
        id="compare-heading"
        eyebrow="Compare"
        title="Strivon compared to hosted reviewers"
        description="Each tool reviews pull requests. They differ in where the review runs and who holds the model keys."
      />
      <div className="mt-10 overflow-x-auto rounded-xl bg-surface shadow-card">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-line text-text-tertiary">
            <tr>
              <th className="px-5 py-3 font-medium">Tool</th>
              <th className="px-5 py-3 font-medium">Deployment</th>
              <th className="px-5 py-3 font-medium">Difference</th>
            </tr>
          </thead>
          <tbody>
            {ALTERNATIVE_ROWS.map((row) => (
              <tr key={row.tool} className="border-b border-line last:border-b-0">
                <td className="px-5 py-4 font-medium text-text">{row.tool}</td>
                <td className="px-5 py-4 text-text-secondary">{row.deployment}</td>
                <td className="px-5 py-4 text-text-secondary">{row.difference}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
