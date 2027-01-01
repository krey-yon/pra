import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ButtonLink } from "@/components/button";
import { CopyButton } from "@/components/copy-button";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Eyebrow } from "@/components/section";
import {
  ArrowUpRight,
  GitBranch,
  KeyRound,
  MessageSquare,
  Server,
  ShieldCheck,
  Terminal,
} from "@/components/vitrum-icons";
import {
  CUSTOM_ENDPOINT_PROTOCOLS,
  DOCS_ACTION_YAML,
  DOCS_CLI_SNIPPET,
  DOCS_COMMAND_REFERENCE,
  DOCS_NAV,
  DOCS_POLICY_YAML,
  GITHUB_APP_GUIDE_STEPS,
  GITHUB_DUMMY_EXAMPLE,
  INSTALL_COMMANDS,
  INSTRUCTION_FILES,
  SUPPORTED_PROVIDERS,
} from "@/lib/docs-content";

export const metadata: Metadata = {
  title: "Documentation | Strivon",
  description:
    "Strivon GitHub Action, local CLI, SARIF 2.1.0, self-hosted Docker/PaaS install, GitHub App setup, local Ollama/vLLM, GHES, .strivon.yml policy, security architecture, and PR slash commands.",
};

function CodeSnippet({
  label,
  code,
  copyLabel,
}: {
  readonly label: string;
  readonly code: string;
  readonly copyLabel?: string;
}) {
  return (
    <div className="overflow-hidden rounded-md bg-surface-raised shadow-ring">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
        <span className="text-xs font-medium text-text-tertiary">{label}</span>
        {copyLabel ? <CopyButton text={code} label={copyLabel} variant="ghost" /> : null}
      </div>
      <pre className="overflow-x-auto whitespace-pre px-4 py-3 font-mono text-sm leading-relaxed text-text">
        {code}
      </pre>
    </div>
  );
}

function SectionHeader({
  id,
  eyebrow,
  title,
  description,
}: {
  readonly id: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly description: string;
}) {
  return (
    <div className="max-w-3xl">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2
        id={id}
        className="mt-4 text-[clamp(1.625rem,2.8vw,2.25rem)] font-medium leading-[1.15] tracking-[-0.025em] text-text"
      >
        {title}
      </h2>
      <p className="mt-3 text-base leading-relaxed text-text-secondary sm:text-lead">
        {description}
      </p>
    </div>
  );
}

export default function DocsPage() {
  return (
    <div className="page-frame">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <Header />

      <main id="main-content">
        <section aria-labelledby="docs-hero-heading" className="sky-rise border-b border-line/70">
          <div className="container-x py-14 sm:py-18 lg:py-20">
            <Eyebrow>Documentation · ISC License</Eyebrow>
            <div className="mt-5 grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-end">
              <div>
                <h1
                  id="docs-hero-heading"
                  className="max-w-3xl text-[clamp(2rem,4vw,3.125rem)] font-medium leading-[1.08] tracking-[-0.03em] text-text"
                >
                  Run Strivon in CI, locally, or self-hosted from zero to live reviews.
                </h1>
                <p className="mt-4 max-w-[60ch] text-base leading-relaxed text-text-secondary sm:text-lead">
                  Use the zero-server GitHub Action or local CLI in seconds, or launch the full
                  Docker + PostgreSQL + Admin Console stack with bundled Caddy HTTPS, local
                  Ollama/vLLM support, and GHES compatibility.
                </p>
                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <ButtonLink
                    href="#action-cli"
                    trailingIcon={<ArrowUpRight className="size-4" />}
                  >
                    Action &amp; CLI quickstart
                  </ButtonLink>
                  <ButtonLink href="#install" variant="secondary">
                    Self-host install
                  </ButtonLink>
                </div>
              </div>

              <aside className="card p-5">
                <p className="text-xs font-medium tracking-wide text-text-tertiary uppercase">
                  Choose your runtime
                </p>
                <ul className="mt-3 space-y-2.5 text-sm text-text-secondary">
                  <li className="flex items-start gap-2.5">
                    <Terminal className="mt-0.5 size-4 shrink-0 text-accent-text" />
                    <span>Action / CLI: Node.js ≥ 24.22.2, zero database needed</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Server className="mt-0.5 size-4 shrink-0 text-accent-text" />
                    <span>Self-hosted: Docker + Compose v2.24.4+ (or Railway / Render / Fly.io)</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <KeyRound className="mt-0.5 size-4 shrink-0 text-accent-text" />
                    <span>17+ API-key providers, local Ollama/vLLM, or custom endpoints</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <GitBranch className="mt-0.5 size-4 shrink-0 text-accent-text" />
                    <span>GitHub.com and GitHub Enterprise Server (via GITHUB_API_URL)</span>
                  </li>
                </ul>
              </aside>
            </div>

            <nav
              aria-label="Documentation sections"
              className="mt-10 flex flex-wrap gap-2 lg:hidden"
            >
              {DOCS_NAV.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  className="chip font-medium text-text-secondary transition-colors hover:bg-surface hover:text-text"
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </div>
        </section>

        <div className="container-x py-12 sm:py-16 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-12">
          <aside className="hidden lg:block">
            <div className="sticky top-24 space-y-6">
              <nav aria-label="On this page" className="card p-4">
                <p className="px-2.5 text-xs font-medium tracking-wide text-text-tertiary uppercase">
                  On this page
                </p>
                <ul className="mt-2.5 space-y-1">
                  {DOCS_NAV.map((item) => (
                    <li key={item.id}>
                      <a
                        href={`#${item.id}`}
                        className="block rounded-sm px-2.5 py-1.5 text-sm text-text-secondary transition-colors hover:bg-surface-hover hover:text-text"
                      >
                        {item.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>

              <div className="rounded-lg bg-wash-soft p-4 shadow-ring">
                <p className="text-xs font-semibold text-accent-text">First-run tip</p>
                <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
                  For self-hosted installs, always open the complete{" "}
                  <code className="text-accent-text">#setup=…</code> URL printed by the installer.
                  For local Ollama/vLLM, set{" "}
                  <code className="text-accent-text">STRIVON_ALLOW_LOCAL_MODELS=true</code>.
                </p>
              </div>
            </div>
          </aside>

          <div className="min-w-0 space-y-20">
            {/* 0. GitHub Action & Local CLI */}
            <section id="action-cli" aria-labelledby="action-cli-heading" className="scroll-mt-24">
              <SectionHeader
                id="action-cli-heading"
                eyebrow="Fast path · Zero server"
                title="GitHub Action & local CLI"
                description="Run Strivon's full review engine against any git diff without PostgreSQL or webhooks. Post deduplicated inline PR comments, export SARIF 2.1.0, write $GITHUB_STEP_SUMMARY, and cap spend with max-cost-usd."
              />

              <div className="mt-8 grid gap-4 lg:grid-cols-2">
                <CodeSnippet
                  label=".github/workflows/strivon-review.yml"
                  code={DOCS_ACTION_YAML}
                  copyLabel="Copy YAML"
                />
                <CodeSnippet
                  label="Local CLI (src/cli/review.ts)"
                  code={DOCS_CLI_SNIPPET}
                  copyLabel="Copy CLI"
                />
              </div>

              <div className="mt-6 grid gap-4 md:grid-cols-3">
                <div className="card p-5">
                  <p className="font-mono text-xs font-medium text-accent-text">Outputs &amp; Summary</p>
                  <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                    Writes <code>findings-count</code>, <code>high-count</code>, <code>verdict</code>,{" "}
                    <code>decision</code>, <code>cost-usd</code>, and <code>sarif-path</code> to{" "}
                    <code>$GITHUB_OUTPUT</code> plus a Markdown report to{" "}
                    <code>$GITHUB_STEP_SUMMARY</code>.
                  </p>
                </div>
                <div className="card p-5">
                  <p className="font-mono text-xs font-medium text-accent-text">Dedupe &amp; 422 Safety</p>
                  <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                    Re-pushes skip duplicate inline comments via fingerprint markers and fall back to
                    summary-only if GitHub rejects an inline anchor with HTTP 422.
                  </p>
                </div>
                <div className="card p-5">
                  <p className="font-mono text-xs font-medium text-accent-text">Other CI Platforms</p>
                  <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                    Starter templates for GitLab CI and Bitbucket Pipelines live in{" "}
                    <code>deploy/ci/</code>, emitting JSON and SARIF artifacts.
                  </p>
                </div>
              </div>
            </section>

            {/* 1. Install & First Account */}
            <section id="install" aria-labelledby="install-heading" className="scroll-mt-24">
              <SectionHeader
                id="install-heading"
                eyebrow="Step 1 · Deploy"
                title="Self-host with Docker, Caddy, or PaaS"
                description="Run the installer on a Linux server for production with bundled Caddy HTTPS, launch an isolated local trial, or deploy with starter templates for Railway, Render, Fly.io, and Coolify."
              />

              <div className="mt-8 grid gap-4 md:grid-cols-2">
                <div className="card flex flex-col justify-between p-6">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="chip font-medium text-accent-text">Production server</span>
                      <span className="font-mono text-xs text-text-tertiary">Ports 80 / 443 / 7224</span>
                    </div>
                    <h3 className="mt-4 text-lg font-medium text-text">
                      Full server install with Caddy HTTPS
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                      Generates private database, webhook, encryption, and bootstrap secrets in{" "}
                      <code>.strivon/</code>, runs PostgreSQL migrations (<code>0001</code>–
                      <code>0025</code>), starts web and worker services, and starts Caddy.
                    </p>
                  </div>
                  <div className="mt-5 space-y-3">
                    <CodeSnippet
                      label="Production"
                      code={INSTALL_COMMANDS.production}
                      copyLabel="Copy"
                    />
                    <CodeSnippet label="Get signup link later" code={INSTALL_COMMANDS.prodStatus} />
                  </div>
                </div>

                <div className="card flex flex-col justify-between p-6">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="chip font-medium text-text-secondary">Local evaluation</span>
                      <span className="font-mono text-xs text-text-tertiary">localhost:7334</span>
                    </div>
                    <h3 className="mt-4 text-lg font-medium text-text">
                      Isolated trial on loopback
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                      Uses an isolated <code>strivon-trial</code> Compose project and{" "}
                      <code>.strivon-trial/</code> directory so you can test onboarding locally
                      without touching production data or ports 80/443.
                    </p>
                  </div>
                  <div className="mt-5 space-y-3">
                    <CodeSnippet
                      label="Local trial"
                      code={INSTALL_COMMANDS.trial}
                      copyLabel="Copy"
                    />
                    <CodeSnippet
                      label="Get private signup link"
                      code={INSTALL_COMMANDS.trialStatus}
                    />
                  </div>
                </div>
              </div>

              <div className="mt-6 rounded-lg bg-wash-soft p-5 shadow-ring">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="mt-0.5 size-5 shrink-0 text-accent-text" />
                  <div className="min-w-0 text-sm leading-relaxed text-text-secondary">
                    <p className="font-medium text-text">
                      PaaS starter manifests &amp; first-run claim link
                    </p>
                    <p className="mt-1">
                      Deploying on Coolify, Railway, Render, or Fly.io? Use{" "}
                      <code>docker-compose.paas.yml</code>, <code>railway.json</code>,{" "}
                      <code>render.yaml</code>, or <code>fly.toml</code> (with{" "}
                      <code>ROLE=all</code> and <code>AUTO_MIGRATE=true</code>). On first boot,
                      open the full <code>#setup=…</code> URL to issue a 10-minute claim cookie and
                      create the owner account.
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-6 grid gap-4 md:grid-cols-2">
                <CodeSnippet
                  label="Common lifecycle flags"
                  code={INSTALL_COMMANDS.manage}
                  copyLabel="Copy"
                />
                <div className="card p-5">
                  <h3 className="flex items-center gap-2 text-base font-medium text-text">
                    <Terminal className="size-4 text-accent-text" />
                    Remote VM evaluation via SSH tunnel
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                    If you run the local trial on a remote VM, forward port 7334 from your laptop
                    and open the printed localhost setup URL while the tunnel stays open:
                  </p>
                  <div className="mt-4">
                    <CodeSnippet
                      label="Laptop terminal"
                      code={INSTALL_COMMANDS.tunnel}
                      copyLabel="Copy"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* 2. Create GitHub App */}
            <section id="github-app" aria-labelledby="github-app-heading" className="scroll-mt-24">
              <SectionHeader
                id="github-app-heading"
                eyebrow="Step 2 · GitHub App"
                title="Create and connect your GitHub App"
                description="Strivon uses a GitHub App owned by you. Follow the screenshots below using your instance's Webhook URL and secret—dummy example values are shown so you can adapt them cleanly."
              />

              <div className="mt-8 overflow-hidden card">
                <div className="border-b border-line bg-surface-raised px-6 py-4">
                  <h3 className="text-sm font-medium text-text">
                    Example GitHub App configuration (dummy values)
                  </h3>
                  <p className="mt-0.5 text-xs text-text-secondary">
                    Replace <code>acme-strivon-reviewer</code> and{" "}
                    <code>reviews.acme-corp.example</code> with your own App name and domain.
                  </p>
                </div>
                <dl className="divide-y divide-line px-6">
                  {GITHUB_DUMMY_EXAMPLE.map((row) => (
                    <div
                      key={row.field}
                      className="grid gap-1.5 py-4 sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-6"
                    >
                      <dt className="text-xs font-medium text-text-tertiary sm:pt-0.5">
                        {row.field}
                      </dt>
                      <dd className="min-w-0">
                        <p
                          className={
                            row.mono
                              ? "font-mono text-sm break-words text-accent-text"
                              : "text-sm font-medium text-text"
                          }
                        >
                          {row.value}
                        </p>
                        <p className="mt-0.5 text-xs text-text-secondary">{row.note}</p>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <ol className="mt-8 space-y-6">
                {GITHUB_APP_GUIDE_STEPS.map((item) => (
                  <li key={item.step} className="card overflow-hidden p-5 sm:p-7">
                    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:items-start lg:gap-8">
                      <div>
                        <p className="tabular inline-flex h-7 -rotate-2 items-center rounded-full sky-tint px-2.5 text-xs font-semibold text-accent-text shadow-soft">
                          Step {item.step}
                        </p>
                        <h3 className="mt-4 text-xl font-medium tracking-[-0.015em] text-text">
                          {item.title}
                        </h3>
                        <p className="mt-2.5 text-sm leading-relaxed text-text-secondary">
                          {item.summary}
                        </p>

                        <div className="mt-4 rounded-md bg-surface-raised p-3.5 shadow-ring">
                          <p className="text-xs font-medium text-text-tertiary">
                            {item.exampleLabel}
                          </p>
                          <p className="mt-1 font-mono text-xs leading-relaxed break-words text-accent-text">
                            {item.exampleValue}
                          </p>
                        </div>

                        <ul className="mt-4 space-y-2 text-sm text-text-secondary">
                          {item.bullets.map((bullet) => (
                            <li key={bullet} className="flex items-start gap-2">
                              <span
                                aria-hidden="true"
                                className="mt-2 size-1.5 shrink-0 rounded-full bg-accent-solid"
                              />
                              <span>{bullet}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <figure className="wash rounded-lg p-3 sm:p-4">
                        <div className="overflow-hidden rounded-md bg-surface shadow-card">
                          <Image
                            src={item.image}
                            alt={item.alt}
                            width={1024}
                            height={917}
                            className="h-auto w-full object-cover"
                          />
                        </div>
                        <figcaption className="mt-2.5 px-1 text-xs font-medium text-text-secondary">
                          {item.caption}
                        </figcaption>
                      </figure>
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            {/* 3. Model Providers, Local Models & GHES */}
            <section id="providers" aria-labelledby="providers-heading" className="scroll-mt-24">
              <SectionHeader
                id="providers-heading"
                eyebrow="Step 3 · AI Models & GHES"
                title="Connect cloud providers, local Ollama/vLLM, or GHES"
                description="Strivon encrypts API keys with AES-256-GCM inside PostgreSQL and tests every model connection before saving. Use local loopback endpoints safely via explicit opt-in."
              />

              <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
                <div className="card p-6">
                  <h3 className="text-base font-medium text-text">
                    17+ built-in providers, local presets &amp; custom endpoints
                  </h3>
                  <p className="mt-1.5 text-sm text-text-secondary">
                    Store multiple tested connections and switch the active model in{" "}
                    <strong>Settings → Models</strong> without restarting the worker.
                  </p>
                  <ul className="mt-4 flex flex-wrap gap-2">
                    {SUPPORTED_PROVIDERS.map((provider) => (
                      <li key={provider}>
                        <span className="chip inline-block font-medium text-text">{provider}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="card p-6">
                  <h3 className="text-base font-medium text-text">Local models &amp; GHES env vars</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
                    Protocols supported on custom endpoints:
                  </p>
                  <ul className="mt-3 space-y-1.5 text-sm text-text-secondary">
                    {CUSTOM_ENDPOINT_PROTOCOLS.map((protocol) => (
                      <li key={protocol} className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="size-1.5 rounded-full bg-accent-solid"
                        />
                        <span>{protocol}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-4 text-xs leading-relaxed text-text-tertiary">
                    Local Ollama/vLLM: set <code>STRIVON_ALLOW_LOCAL_MODELS=true</code> (or{" "}
                    <code>STRIVON_ALLOW_PRIVATE_MODEL_HOSTS</code>). Cloud metadata IPs stay
                    blocked. GitHub Enterprise Server: set <code>GITHUB_API_URL</code> (e.g.,{" "}
                    <code>https://ghe.example.com/api/v3</code>).
                  </p>
                </div>
              </div>
            </section>

            {/* 4. Domains & HTTPS */}
            <section id="domains" aria-labelledby="domains-heading" className="scroll-mt-24">
              <SectionHeader
                id="domains-heading"
                eyebrow="Step 4 · Networking"
                title="Domains, DNS verification, and bundled HTTPS"
                description="GitHub webhooks require a reachable public HTTPS URL for live reviews. Strivon includes a Caddy proxy on ports 80 and 443 with on-demand TLS."
              />

              <div className="mt-8 grid gap-4 md:grid-cols-3">
                <div className="card p-6">
                  <p className="font-mono text-xs font-medium text-accent-text">01 · DNS</p>
                  <h3 className="mt-2 text-base font-medium text-text">Point A / AAAA records</h3>
                  <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                    At your DNS provider, point your domain (for example{" "}
                    <code>reviews.acme-corp.example</code>) to your server&apos;s public IPv4/IPv6
                    address.
                  </p>
                </div>

                <div className="card p-6">
                  <p className="font-mono text-xs font-medium text-accent-text">02 · Settings</p>
                  <h3 className="mt-2 text-base font-medium text-text">Save up to 10 hostnames</h3>
                  <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                    Open <strong>Settings → Domains</strong>, save your primary HTTPS URL and server
                    IP, and run <strong>Check DNS</strong> to verify resolution.
                  </p>
                </div>

                <div className="card p-6">
                  <p className="font-mono text-xs font-medium text-accent-text">03 · TLS</p>
                  <h3 className="mt-2 text-base font-medium text-text">Automatic certificates</h3>
                  <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                    Allow ports 80 and 443 through your firewall for Caddy, or pass{" "}
                    <code>--no-proxy</code> if an existing reverse proxy forwards to port 7224.
                  </p>
                </div>
              </div>
            </section>

            {/* 5. Policy, Rules & Security */}
            <section id="policy" aria-labelledby="policy-heading" className="scroll-mt-24">
              <SectionHeader
                id="policy-heading"
                eyebrow="Step 5 · Policy & Security"
                title="Configure .strivon.yml, multi-tool rules & hygiene gates"
                description="All policies and instruction files are loaded from the trusted base branch—never from the PR head—and validated against schema/strivon.schema.json."
              />

              <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                <CodeSnippet label=".strivon.yml" code={DOCS_POLICY_YAML} copyLabel="Copy YAML" />
                <div className="card p-6">
                  <h3 className="text-base font-medium text-text">Auto-loaded rule files</h3>
                  <p className="mt-1.5 text-sm text-text-secondary">
                    Strivon merges existing repository conventions automatically:
                  </p>
                  <ul className="mt-4 flex flex-wrap gap-2">
                    {INSTRUCTION_FILES.map((file) => (
                      <li key={file}>
                        <code className="chip inline-block font-mono text-xs text-accent-text">
                          {file}
                        </code>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-5 text-xs leading-relaxed text-text-tertiary">
                    <strong>Security defaults:</strong> Pre-LLM secret redaction (
                    <code>redact_secrets: true</code>), invisible Unicode &amp; bidi stripping,
                    untrusted XML-style envelopes, SSRF DNS pinning, non-root container user{" "}
                    <code>pra</code>, and a 12-case adversarial prompt-injection corpus in{" "}
                    <code>eval/adversarial.ts</code>.
                  </p>
                </div>
              </div>
            </section>

            {/* 6. PR Commands */}
            <section id="commands" aria-labelledby="commands-heading" className="scroll-mt-24">
              <SectionHeader
                id="commands-heading"
                eyebrow="Step 6 · In GitHub"
                title="Pull request slash commands"
                description="Comment any of these commands on a pull request as a repository owner, member, or collaborator. Strivon ignores commands from external accounts."
              />

              <div className="mt-8 overflow-hidden card">
                <dl className="divide-y divide-line px-6">
                  {DOCS_COMMAND_REFERENCE.map((item) => (
                    <div
                      key={item.command}
                      className="grid gap-1.5 py-4 sm:grid-cols-[13rem_minmax(0,1fr)] sm:items-center sm:gap-6"
                    >
                      <dt>
                        <code className="chip inline-block font-mono font-medium text-accent-text">
                          {item.command}
                        </code>
                      </dt>
                      <dd className="text-sm leading-relaxed text-text-secondary">
                        {item.description}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-wash-soft p-6 shadow-ring">
                <div className="flex items-start gap-3">
                  <MessageSquare className="mt-0.5 size-5 shrink-0 text-accent-text" />
                  <div>
                    <p className="text-base font-medium text-text">
                      Ready to test on your first pull request?
                    </p>
                    <p className="mt-0.5 text-sm text-text-secondary">
                      Open a PR on an enabled repository or comment <code>/review</code> or{" "}
                      <code>/diagram</code> to verify webhook delivery.
                    </p>
                  </div>
                </div>
                <Link href="/" className="btn btn-secondary">
                  Back to overview
                </Link>
              </div>
            </section>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
