export const PRODUCT_NAME = "Strivon";
export const SITE_ORIGIN = "https://strivon.dev";
export const DOCS_URL = "/docs";

export const HERO_HEADING = "Strivon: Every pull request gets an agentic reviewer you host";
export const HERO_HEADING_PILL = "agentic reviewer";
export const HERO_SUPPORT =
  "Self-hosted GitHub pull request review agent with a ReAct diff engine, repository memory, and a verification gate before any comment posts.";
export const HERO_CTA_NOTE = "No seat fees. 17 AI providers + custom endpoints. PostgreSQL + Caddy.";
export const HERO_FIGURE_CAPTION =
  "Signed webhooks queue durably in Postgres via pg-boss, run through bounded ReAct inspection, and clear an adversarial reflection gate.";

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
    title: "Deploy once on servers you control",
    detail:
      "Install Strivon with Docker, PostgreSQL, and bundled Caddy HTTPS. Finish setup via a single-use #setup=... link; GitHub App and model keys stay encrypted on your machine.",
    traceLabel: "STEP 01 / 05 · HOST ISOLATION",
    trace: `runtime:
  queue: postgresql (pg-boss)
  proxy: caddy auto-https
  credentials: encrypted_local_vault
network:
  outbound: configured_model_provider_only`,
  },
  {
    n: "02",
    title: "Webhooks filter noise before tokens spend",
    detail:
      "Signed pull_request and comment events enqueue a durable run. Lockfiles, build artifacts, and vendored paths are stripped deterministically, grouping large diffs into cohesive review bundles.",
    traceLabel: "STEP 02 / 05 · DETERMINISTIC INTAKE",
    trace: `event: pull_request.opened
admission:
  hmac_sha256: verified
  noise_filter: lockfiles, dist/, snapshots excluded
  bundles: ["core-config", "worker-lifecycle"]`,
  },
  {
    n: "03",
    title: "Agentic ReAct inspection + repo memory",
    detail:
      "Inspects explicit line-numbered hunks, reads full files and callers via read-only GitHub API tools, and loads .strivon.yml, AGENTS.md, CLAUDE.md, plus prior team memory.",
    traceLabel: "STEP 03 / 05 · BOUNDED REACT LOOP",
    trace: `tools_readonly:
  - readFile("src/config.ts", 60, 120)
  - searchCode("settingsLock")
memory_loaded:
  rules: [".strivon.yml", "AGENTS.md"]
  learned: ["Serialize shared cache writes"]`,
  },
  {
    n: "04",
    title: "Verification & adversarial reflection gate",
    detail:
      "Before publishing, findings are checked against valid diff hunks, deduplicated against prior PR threads, and pruned by a reflection pass so weak claims never post.",
    traceLabel: "STEP 04 / 05 · VERIFICATION GATE",
    trace: `candidates: 4 -> verified: 2
checks:
  - hunk_anchor: src/config.ts:84 (valid)
  - dedupe_prior_comments: passed
  - reflection_confidence: 0.91 -> POST_INLINE`,
  },
  {
    n: "05",
    title: "In-thread replies & durable team learning",
    detail:
      "Reply inline to ask follow-up questions, use /improve for targeted fixes, or tell Strivon /remember and /forget so conventions persist across future commits.",
    traceLabel: "STEP 05 / 05 · CROSS-RUN MEMORY",
    trace: `thread_reply:
  trigger: "@strivon /remember Always enforce org_id"
  persisted_to: postgres.agent_memory
next_pr:
  rule_recalled: true`,
  },
] as const;

export const PRICING_PLANS = [
  {
    title: "Strivon costs nothing per seat",
    price: "$0 per developer",
    detail: "Adding a fiftieth developer or an entire org adds nothing to the Strivon bill.",
  },
  {
    title: "You pay your own vendors",
    price: "Hosting + model usage",
    detail: "You pay only for your VPS, PostgreSQL storage, and the AI tokens your PRs use.",
  },
  {
    title: "Your network, your provider",
    price: "Direct data path",
    detail: "Review traffic flows straight from your host to your configured model provider.",
  },
] as const;

export const FAQ_ITEMS = [
  {
    question: "What is Strivon?",
    answer:
      "A self-hosted GitHub App review agent. You deploy it on your own infrastructure, connect 1 of 17+ AI providers or custom endpoints, and get verified inline reviews, summaries, and thread answers.",
  },
  {
    question: "How does Strivon reduce noisy AI comments?",
    answer:
      "Every finding must anchor to a valid line-numbered hunk, clear deduplication against existing PR comments and memory, and survive an adversarial reflection pass before posting.",
  },
  {
    question: "Is Strivon a self-hosted alternative to CodeRabbit?",
    answer:
      "Yes. It reviews pull requests, comments inline on changed lines, summarizes PRs, and responds to commands in GitHub—without routing source code or credentials through third-party SaaS servers.",
  },
  {
    question: "How does repository memory work?",
    answer:
      "Strivon loads .strivon.yml, .strivon/rules.md, AGENTS.md, and CLAUDE.md from the base branch, and persists team conventions or dismissed finding rules in PostgreSQL via /remember, /forget, and review-thread dismissals.",
  },
  {
    question: "Which AI providers and endpoints are supported?",
    answer:
      "17 built-in providers—including OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, Groq, xAI, Cerebras, Together, Fireworks—plus custom OpenAI- or Anthropic-compatible HTTPS endpoints.",
  },
  {
    question: "Does Strivon replace Cursor Bugbot or Greptile?",
    answer:
      "Bugbot ties into Cursor's editor ecosystem and Greptile indexes repos in the cloud. Strivon inspects diffs and cross-file context directly via read-only GitHub API tools on your own server.",
  },
  {
    question: "Where should I host Strivon?",
    answer:
      "On any Docker host with HTTPS (Hetzner, DigitalOcean, AWS, or an internal VM). Strivon ships with PostgreSQL and bundled Caddy TLS, or sits behind Dokploy, Coolify, or your own reverse proxy.",
  },
] as const;

export const QUICKSTART_HEADING = "Installation";
export const QUICKSTART_INTRO =
  "Requires Docker, a GitHub App, and one AI provider key. Start the stack, open the printed #setup=... claim link, and finish onboarding in the web console.";

export const QUICKSTART_STEPS = [
  {
    n: "01",
    title: "Create a GitHub App",
    body: "Register the App, generate a .pem private key, and install it on target repositories.",
  },
  {
    n: "02",
    title: "Run the installer and open the console",
    body: "Run bash scripts/install.sh (or try-strivon.sh locally), open the single-use #setup=... URL, and save your credentials in the console.",
  },
  {
    n: "03",
    title: "Open a PR or comment a command",
    body: "Reviews run automatically on open/push, or comment /review, /improve, /describe, /ask, or /remember as a collaborator.",
  },
] as const;

export const APP_FIELDS = [
  { label: "Webhook URL", value: "https://your-host/webhooks", mono: true },
  {
    label: "Permissions",
    value: "Contents (Read-only), Pull requests (Read & write), Issues (Read & write)",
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

# Or run an isolated local Docker trial on localhost:7334
bash scripts/try-strivon.sh`;

export const ENV_SNIPPET = `# Printed once by the installer:
http://127.0.0.1:7334/#setup=<private-token>

# Configure in the Strivon Console:
# 1. Create admin account
# 2. Save GitHub App ID, Webhook Secret & .pem key
# 3. Choose 1 of 17 providers (or custom HTTPS) & enable repos`;

export const SLASH_COMMANDS = [
  "/review",
  "/review full",
  "/improve",
  "/describe",
  "/ask <question>",
  "/remember <rule>",
  "/forget <rule>",
  "/cancel",
] as const;

export const ALTERNATIVE_ROWS = [
  {
    tool: "Strivon",
    deployment: "Self-hosted (Docker + Postgres)",
    difference: "You own the runtime, hold your keys, recall repo memory, and pay $0 per seat.",
  },
  {
    tool: "CodeRabbit",
    deployment: "Cloud SaaS, self-host on enterprise plans",
    difference: "Per-seat subscription pricing. Review traffic runs through vendor servers.",
  },
  {
    tool: "Greptile",
    deployment: "Cloud SaaS, self-host option",
    difference: "Hosted whole-repository indexing pipeline.",
  },
  {
    tool: "Cursor Bugbot",
    deployment: "Cloud, inside the Cursor ecosystem",
    difference: "Bug-focused review tied to Cursor accounts.",
  },
  {
    tool: "Macroscope",
    deployment: "Cloud SaaS",
    difference: "Hosted GitHub review with a managed SaaS pipeline.",
  },
] as const;

export const SETUP_PROMPT = `Deploy Strivon (https://strivon.dev) for self-hosted agentic GitHub PR reviews.
Run bash scripts/install.sh, point a GitHub App webhook at /webhooks, and connect your AI provider key.`;
