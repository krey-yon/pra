export const PRODUCT_NAME = "Strivon";
export const SITE_ORIGIN = "https://strivon.dev";
export const DOCS_URL = "/docs";
export const GITHUB_REPO_URL = "https://github.com/krey-yon/pra";

export const HERO_HEADING = "Strivon: Every pull request gets an agentic reviewer you own";
export const HERO_HEADING_PILL = "agentic reviewer";
export const HERO_SUPPORT =
  "Open-source (ISC) PR review agent that inspects callers, verifies citations before posting, remembers team conventions, and runs anywhere — GitHub Action, local CLI, or self-hosted Docker & PostgreSQL.";
export const HERO_CTA_NOTE =
  "ISC licensed · $0 per seat · 17+ AI providers + Ollama/vLLM · GitHub & GHES.";
export const HERO_FIGURE_CAPTION =
  "Signed webhooks, Action runs, or CLI diffs pass deterministic hygiene gates, symbol-impact expansion, bounded ReAct inspection, and an evidence-gated verifier before posting.";

export type PipelineStep = {
  readonly n: string;
  readonly title: string;
  readonly detail: string;
  readonly traceLabel: string;
  readonly trace: string;
};

export const FEATURES: readonly PipelineStep[] = [
  {
    n: "01",
    title: "Run anywhere: Action, CLI, or self-hosted",
    detail:
      "Start with a zero-server composite GitHub Action or local CLI, or deploy Docker + PostgreSQL + Caddy (plus Railway, Render, Fly.io, and Coolify templates) with AES-256-GCM encrypted credentials and GHES support.",
    traceLabel: "STEP 01 / 05 · DEPLOYMENT MODES",
    trace: `modes:
  action: krey-yon/pra@main (comments + SARIF + outputs)
  cli: node src/cli/review.ts --staged | --base
  server: docker + postgres 16 + caddy (or PaaS)
security:
  license: ISC (permissive, no AGPL)
  vault: aes-256-gcm + pinned-dns SSRF guard`,
  },
  {
    n: "02",
    title: "Deterministic intake, hygiene & noise filtering",
    detail:
      "Skips drafts, bots, lockfiles (incl. uv/flake/pdm/mix), and generated artifacts before spending a token. Runs zero-token PR hygiene checks—including opt-in SQL migration locking DDL detection—and bundles large diffs with checkpointing.",
    traceLabel: "STEP 02 / 05 · ADMISSION & HYGIENE",
    trace: `event: pull_request.opened
admission:
  hmac_sha256: verified
  skipped: ["uv.lock", "*.pb.go", "dist/*"]
hygiene:
  lockfile_sync: pass
  migration_safety: checked (zero LLM tokens)
bundles: ["auth-flow", "migrations"]`,
  },
  {
    n: "03",
    title: "Symbol impact, hunk expansion & team rules",
    detail:
      "Maps modified symbols to cross-file callers and expands enclosing scope before Turn 1. Runs bounded ReAct inspection with read-only tools and loads base-branch .strivon.yml, AGENTS.md, CLAUDE.md, .github/copilot-instructions.md, .cursorrules, and .cursor/rules/*.mdc.",
    traceLabel: "STEP 03 / 05 · CONTEXT & REACT LOOP",
    trace: `prepass:
  symbol_impact: 3 callers in src/api/
  hunk_expansion: asymmetric enclosing scope
rules_loaded (baseSha):
  - .strivon.yml (strictness: balanced)
  - AGENTS.md, CLAUDE.md
  - .github/copilot-instructions.md
  - .cursor/rules/*.mdc`,
  },
  {
    n: "04",
    title: "Sanitization, verifier gate & consensus",
    detail:
      "Redacts high-confidence secrets and strips invisible Unicode/bidi controls before LLM calls. Verifies line anchors and citations deterministically, adjudicates external SARIF alerts, and runs adversarial reflection plus optional multi-pass consensus.",
    traceLabel: "STEP 04 / 05 · SAFETY & VERIFICATION",
    trace: `pre_llm_sanitize:
  redact_secrets: active (keys, tokens, PEM)
  invisible_unicode: stripped (tags, bidi, zw)
gate:
  candidates: 5 -> verified: 2
  consensus_passes: 2 (configurable)
  anchor_check: src/config.ts:84 (valid)`,
  },
  {
    n: "05",
    title: "Rich PR UX, Check Runs & durable memory",
    detail:
      "Posts deduplicated inline comments with Merge Signal grades, /diagram Mermaid graphs, Fix in Claude / Codex links, Check Run merge gates, SARIF 2.1.0 export, CI failure diagnosis (/checks), and cross-PR memory via /remember, /forget, and /dismiss.",
    traceLabel: "STEP 05 / 05 · PR UX & LEARNING",
    trace: `published:
  check_run: "Strivon Review" (fail_on: high)
  sarif_export: strivon.sarif (v2.1.0)
  fix_links: Claude / Codex + AI prompt toggle
memory:
  command: /remember Always scope queries by org_id
  persisted_to: postgres.agent_memory`,
  },
] as const;

export const PRICING_PLANS = [
  {
    title: "Permissive ISC license — $0 per seat",
    price: "ISC · $0 / seat",
    detail:
      "No AGPL copyleft, no core feature gating, and no seat tax as your team grows from 5 to 500 engineers.",
  },
  {
    title: "BYOK + local models + cost caps",
    price: "Tokens or local GPU",
    detail:
      "Bring OpenAI, Anthropic, Gemini, DeepSeek, or local Ollama/vLLM keys. Enforce --max-cost-usd in CI and spend caps/fallback chains in PostgreSQL.",
  },
  {
    title: "Direct data path on your infra",
    price: "Zero SaaS middleman",
    detail:
      "Code flows directly from your runner or server to your chosen provider with pre-LLM secret redaction and pinned-DNS SSRF protection.",
  },
] as const;

export const FAQ_ITEMS = [
  {
    question: "Can I run Strivon without deploying a server?",
    answer:
      "Yes. Use the composite GitHub Action (krey-yon/pra@main) for zero-server PR review comments, $GITHUB_STEP_SUMMARY reports, Action outputs, cost caps, and SARIF 2.1.0 export—or run the local CLI (node src/cli/review.ts) against staged or branch diffs.",
  },
  {
    question: "What license does Strivon use?",
    answer:
      "Strivon is permissively licensed under ISC—no AGPL copyleft obligations, no per-seat license fees, and no feature-gating of core review or self-hosting capabilities.",
  },
  {
    question: "How does Strivon reduce noisy AI comments?",
    answer:
      "Findings pass deterministic line-anchor checking, duplicate suppression (including fingerprint markers on Action re-pushes), citation verification, adversarial reflection requiring a concrete trigger path, and optional multi-pass consensus (consensus_passes) tuned by strictness: quiet | balanced | thorough.",
  },
  {
    question: "Which rule files and conventions are loaded automatically?",
    answer:
      "From the trusted base branch, Strivon loads .strivon.yml (plus owner .github/.strivon.yml), AGENTS.md, CLAUDE.md, .strivon/rules.md, .github/copilot-instructions.md, .cursorrules, .strivon/rules/*.md, and glob-scoped .cursor/rules/*.mdc—alongside PostgreSQL memory from /remember, /forget, and /dismiss.",
  },
  {
    question: "Are local models (Ollama/vLLM) and GitHub Enterprise Server supported?",
    answer:
      "Yes. Ollama and vLLM presets are built in—set STRIVON_ALLOW_LOCAL_MODELS=true (or STRIVON_ALLOW_PRIVATE_MODEL_HOSTS) to opt in while keeping cloud metadata IPs blocked. For GHES, set GITHUB_API_URL (or STRIVON_GITHUB_API_URL) to your HTTPS API origin.",
  },
  {
    question: "How does Strivon handle secrets and prompt injection?",
    answer:
      "Credentials stored in the Console are encrypted with AES-256-GCM. Before LLM calls, redactSecrets scrubs high-confidence keys, tokens, PostgreSQL URLs, and PEM blocks by default (opt out via redact_secrets: false), stripInvisibleUnicode removes hidden tag/bidi controls, and untrusted inputs are wrapped in strict envelopes tested against a 12-case adversarial eval corpus.",
  },
  {
    question: "Where should I self-host Strivon?",
    answer:
      "On any Docker host with HTTPS (scripts/install.sh bundles PostgreSQL 16 + Caddy auto-TLS), locally via scripts/try-strivon.sh, or on Coolify, Railway (railway.json), Render (render.yaml), Fly.io (fly.toml), or behind your existing reverse proxy.",
  },
  {
    question: "Are your eval scores live benchmarks?",
    answer:
      "No—we label them transparently. eval/baseline.json is an offline deterministic fixture CI gate (20 core + 12 adversarial cases) checking regression safety. Live-model benchmarks use the same harness (including the Martian adapter) with your own MODEL_API_KEY.",
  },
] as const;

export const QUICKSTART_HEADING = "Installation";
export const QUICKSTART_INTRO =
  "Try Strivon in 30 seconds via GitHub Action or local CLI, or self-host the full Docker + PostgreSQL + Admin Console stack with bundled Caddy HTTPS.";

export const QUICKSTART_STEPS = [
  {
    n: "01",
    title: "Create a GitHub App",
    body: "Register the App with read-only Contents and read/write Pull requests + Issues (optional Checks for merge gates), download the .pem key, and install it on target repos.",
  },
  {
    n: "02",
    title: "Run the installer and open the console",
    body: "Run bash scripts/install.sh (or try-strivon.sh locally, or use railway.json / render.yaml / fly.toml), open the printed #setup=... URL, and save your credentials.",
  },
  {
    n: "03",
    title: "Open a PR or comment a command",
    body: "Reviews run automatically on open/push with Check Runs, incremental diffs, and PR hygiene gates—or invoke /review, /improve, /describe, /diagram, /checks, /ask, or /remember.",
  },
] as const;

export const ACTION_SNIPPET = `- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- uses: krey-yon/pra@main
  with:
    base: origin/\${{ github.base_ref }}
    model-provider: openai
    model-id: gpt-5-mini
    model-api-key: \${{ secrets.MODEL_API_KEY }}
    github-token: \${{ secrets.GITHUB_TOKEN }}
    post-review: "true"
    sarif-output: strivon.sarif
    max-cost-usd: "0.50"`;

export const CLI_SNIPPET = `# Review staged changes (zero DB, zero server)
node src/cli/review.ts review --cwd . --staged

# CI gate with SARIF 2.1.0 export & cost ceiling
node src/cli/review.ts ci --cwd . --base origin/main \\
  --fail-on high --sarif-out strivon.sarif --max-cost-usd 0.50 --json`;

export const APP_FIELDS = [
  { label: "Webhook URL", value: "https://your-host/webhooks", mono: true },
  {
    label: "Permissions",
    value: "Contents (Read), Pull requests (Write), Issues (Write), Checks (Write, optional)",
    mono: false,
  },
  {
    label: "Subscribe to",
    value: "Pull request, Issue comment, Pull request review comment",
    mono: false,
  },
] as const;

export const COMPOSE_SNIPPET = `# Production self-host setup (Docker + Postgres + Caddy)
bash scripts/install.sh

# Isolated local Docker trial on localhost:7334
bash scripts/try-strivon.sh`;

export const ENV_SNIPPET = `# Printed once by the installer:
http://127.0.0.1:7334/#setup=<private-token>

# Optional env vars:
# STRIVON_ALLOW_LOCAL_MODELS=true   # Ollama / vLLM
# GITHUB_API_URL=https://ghe.example.com/api/v3`;

export const SLASH_COMMANDS = [
  "/review",
  "/review full",
  "/improve",
  "/describe",
  "/diagram [focus]",
  "/checks [focus]",
  "/ask <question>",
  "/remember <rule>",
  "/forget <rule>",
  "/dismiss <reason>",
  "/cancel",
] as const;

export const ALTERNATIVE_ROWS = [
  {
    tool: "Strivon",
    license: "ISC (Permissive)",
    deployment: "GitHub Action · Local CLI · Self-hosted Docker + Postgres",
    difference:
      "Symbol impact + verifier + consensus, cross-PR memory, SARIF, GHES, Ollama/vLLM, and $0/seat.",
  },
  {
    tool: "The-PR-Agent",
    license: "Apache 2.0",
    deployment: "Action · CLI · Self-hosted webhooks",
    difference: "Wide Git-host coverage; lighter diff-only pass without durable queue or Admin UI.",
  },
  {
    tool: "Kodus AI",
    license: "AGPL-3.0",
    deployment: "Self-hosted platform · Cloud",
    difference: "Full platform & rules UI, but AGPL-licensed and much heavier multi-service footprint.",
  },
  {
    tool: "CodeRabbit",
    license: "Proprietary",
    deployment: "Cloud SaaS (enterprise self-host)",
    difference: "Per-seat subscription pricing; code transits vendor infrastructure.",
  },
  {
    tool: "Greptile / Cursor Bugbot",
    license: "Proprietary",
    deployment: "Cloud SaaS",
    difference: "Hosted indexing or editor-tied reviews without BYOK self-hosting or local models.",
  },
] as const;

export const SETUP_PROMPT = `Deploy or run Strivon (https://strivon.dev, https://github.com/krey-yon/pra):
- Zero-server GitHub Action: use krey-yon/pra@main with post-review: "true", github-token, and sarif-output: strivon.sarif
- Self-hosted Docker + Postgres + Caddy: run bash scripts/install.sh (set STRIVON_ALLOW_LOCAL_MODELS=true for Ollama/vLLM)`;
