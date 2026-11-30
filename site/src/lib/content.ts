export const PRODUCT_NAME = "Strivon";
export const SITE_ORIGIN = "https://strivon.dev";
export const DOCS_URL = "/docs";

export const HERO_HEADING = "Strivon: Every pull request gets a reviewer you host";
export const HERO_HEADING_PILL = "reviewer";
export const HERO_SUPPORT =
  "Strivon is a GitHub App that runs on your servers. It reviews each pull request, writes the description, and answers questions in the thread.";
export const HERO_CTA_NOTE = "No per-seat fee. You pay for your own hosting and model usage.";
export const HERO_FIGURE_CAPTION =
  "Webhooks queue in arrival order. A worker claims one job at a time, so each pull request is reviewed once. Drag the figure to change the arrival rate.";

export const FEATURES = [
  {
    title: "Deploy once on servers you control",
    detail:
      "Install Strivon next to the rest of your stack. The GitHub App key and your model keys stay in your environment.",
  },
  {
    title: "A pull request opens",
    detail:
      "Strivon starts a review when the pull request opens, or when someone approves it, depending on your settings. It adds a reaction so the author knows work has started.",
  },
  {
    title: "It reads the diff",
    detail:
      "Strivon checks the changed code for bugs and correctness problems. When the diff touches risky APIs, it runs a security pass too.",
  },
  {
    title: "Findings land on the changed lines",
    detail:
      "Each finding is an inline comment on the line it is about, with a summary in the conversation. Comment /describe, /ask, or /triage for more.",
  },
  {
    title: "Large changes get a partial review",
    detail:
      "When a diff is too big to read in full, Strivon reviews what it can and lists the files it skipped.",
  },
] as const;

export const PRICING_PLANS = [
  {
    title: "Strivon costs nothing per seat",
    price: "$0 per developer",
    detail: "Adding a fiftieth developer adds nothing to the Strivon bill.",
  },
  {
    title: "You pay your own vendors",
    price: "Hosting and model usage",
    detail: "You pay for the server, the Postgres database, and the model provider.",
  },
  {
    title: "Your network, your provider",
    price: "No third-party data path",
    detail: "Review traffic goes only to the model provider you configure.",
  },
] as const;

export const FAQ_ITEMS = [
  {
    question: "What is Strivon?",
    answer:
      "A GitHub App you run on your own servers. You connect GitHub and a model provider, and it posts reviews, descriptions, and answers on your pull requests.",
  },
  {
    question: "Is Strivon a self-hosted alternative to CodeRabbit?",
    answer:
      "Yes. It reviews pull requests, comments on changed lines, writes summaries, and answers commands in GitHub. CodeRabbit runs on its servers. Strivon runs on yours, with your credentials and model keys.",
  },
  {
    question: "How does Strivon compare to Greptile?",
    answer:
      "Greptile is a cloud reviewer that indexes whole repositories. Strivon reads each pull request from its branch and diff, on your servers, with the model provider you choose.",
  },
  {
    question: "Does Strivon replace Cursor Bugbot?",
    answer:
      "Bugbot runs inside the Cursor ecosystem. Strivon reviews GitHub pull requests on your own servers with your own model keys, with no editor requirement.",
  },
  {
    question: "Which models does Strivon support?",
    answer:
      "OpenAI, Anthropic, Google, DeepSeek, OpenRouter, Groq, and more. You set the provider and its API key on the machine that runs reviews.",
  },
  {
    question: "Does Strivon only work with GitHub?",
    answer: "Yes, for now. GitLab and Bitbucket are not supported.",
  },
  {
    question: "Where should I host Strivon?",
    answer:
      "On a VPS you control, with HTTPS in front of the web process. Hetzner, Hostinger, and DigitalOcean all work. Dokploy or Coolify can handle the domain and the certificate.",
  },
] as const;

export const QUICKSTART_HEADING = "Installation";
export const QUICKSTART_INTRO =
  "You need Docker, a GitHub App, and one model provider key. Start the stack, open the printed setup link, and finish onboarding in the web console.";

export const QUICKSTART_STEPS = [
  {
    n: "01",
    title: "Create a GitHub App",
    body: "Register the App, generate a .pem private key, and install it on a test repository. If you install it on selected repositories only, include that one.",
  },
  {
    n: "02",
    title: "Run the installer and open the console",
    body: "Start Strivon with one command, open the single-use #setup=... link printed in your terminal, and paste your GitHub App credentials and AI provider key in the web console.",
  },
  {
    n: "03",
    title: "Open a pull request and comment /help",
    body: "Comment /help as a repository owner, member, or collaborator. Strivon ignores commands from other accounts.",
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
    value: "Pull request, Issue comment",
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
# 2. Add GitHub App ID, Webhook Secret & .pem key
# 3. Save an AI provider key & enable repositories`;

export const SLASH_COMMANDS = [
  "/review",
  "/describe",
  "/verify",
  "/cancel",
  "/ask …",
  "/triage",
  "/triage preview",
  "/triage all",
  "/help",
] as const;

export const ALTERNATIVE_ROWS = [
  {
    tool: "Strivon",
    deployment: "Self-hosted",
    difference: "You run the reviewer, hold the model keys, and pick the provider.",
  },
  {
    tool: "CodeRabbit",
    deployment: "Cloud SaaS, self-host on enterprise plans",
    difference: "Subscription pricing. Review data goes through their servers.",
  },
  {
    tool: "Greptile",
    deployment: "Cloud SaaS, self-host option",
    difference: "Indexes the whole repository for cross-file context.",
  },
  {
    tool: "Cursor Bugbot",
    deployment: "Cloud, inside the Cursor ecosystem",
    difference: "Bug-focused review that needs Cursor.",
  },
  {
    tool: "Macroscope",
    deployment: "Cloud SaaS",
    difference: "Hosted GitHub review with a managed pipeline.",
  },
] as const;

export const SETUP_PROMPT = `Deploy Strivon (https://strivon.dev) for self-hosted GitHub pull request reviews.
Use Docker Compose, point a GitHub App webhook at /webhooks, and use my own model provider key.`;
