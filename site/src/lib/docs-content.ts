export const DOCS_NAV = [
  { id: "install", label: "Install & First Account" },
  { id: "github-app", label: "GitHub App Setup" },
  { id: "providers", label: "Model Providers" },
  { id: "domains", label: "Domains & HTTPS" },
  { id: "commands", label: "PR Slash Commands" },
] as const;

export const INSTALL_COMMANDS = {
  production: "bash scripts/install.sh",
  trial: "bash scripts/try-strivon.sh",
  trialStatus: "bash scripts/try-strivon.sh status",
  prodStatus: "bash scripts/install.sh status",
  manage: `bash scripts/install.sh status
bash scripts/install.sh logs
bash scripts/install.sh stop
bash scripts/install.sh --port 7444
bash scripts/install.sh --bind 127.0.0.1 --no-proxy`,
  tunnel: "ssh -N -L 7334:127.0.0.1:7334 USER@VM",
} as const;

export const GITHUB_DUMMY_EXAMPLE = [
  {
    field: "GitHub App name",
    value: "acme-strivon-reviewer",
    note: "Any unique name on GitHub (dummy example).",
    mono: true,
  },
  {
    field: "Description",
    value: "Automated self-hosted pull request reviewer powered by Strivon.",
    note: "Shown to users installing your App.",
    mono: false,
  },
  {
    field: "Homepage URL",
    value: "https://reviews.acme-corp.example",
    note: "Your public Strivon domain or organization URL.",
    mono: true,
  },
  {
    field: "Webhook URL",
    value: "https://reviews.acme-corp.example/webhooks",
    note: "Copy the exact Webhook URL shown in Strivon's GitHub step.",
    mono: true,
  },
  {
    field: "Webhook secret",
    value: "whsec_example_9f3c7a1b8e2d406a...",
    note: "Click Show & copy secret in Strivon and paste it into GitHub.",
    mono: true,
  },
  {
    field: "Repository permissions",
    value: "Contents: Read-only · Issues: Read and write · Pull requests: Read and write",
    note: "GitHub automatically marks Metadata: Read-only as Mandatory.",
    mono: false,
  },
  {
    field: "Subscribe to events",
    value: "Issue comment · Pull request",
    note: "Checkboxes appear after selecting Issues and Pull requests permissions.",
    mono: false,
  },
  {
    field: "App ID & Private key (.pem)",
    value: "App ID: 987654 · Credentials → Key pairs → New key",
    note: "Download the .pem file and paste both App ID and key contents into Strivon.",
    mono: false,
  },
] as const;

export type GithubAppGuideStep = {
  readonly step: string;
  readonly title: string;
  readonly summary: string;
  readonly exampleLabel: string;
  readonly exampleValue: string;
  readonly bullets: readonly string[];
  readonly image: string;
  readonly alt: string;
  readonly caption: string;
};

export const GITHUB_APP_GUIDE_STEPS: readonly GithubAppGuideStep[] = [
  {
    step: "2.1",
    title: "Register a new GitHub App",
    summary:
      "Open GitHub Developer Settings → GitHub Apps → New GitHub App (github.com/settings/apps/new) and enter a unique name, description, and homepage URL.",
    exampleLabel: "Example values",
    exampleValue:
      "Name: acme-strivon-reviewer  |  Homepage URL: https://reviews.acme-corp.example",
    bullets: [
      "Leave Identifying and authorizing users (Redirect URI / OAuth) empty unless you separately need user OAuth.",
      "Leave Setup URL optional — Strivon verifies installations directly using your App ID and private key.",
    ],
    image: "/docs/github-app/01-create-app-basics.png",
    alt: "GitHub Create GitHub App page showing GitHub App name, Description, and Homepage URL fields",
    caption: "Top of the Create GitHub App form on GitHub.",
  },
  {
    step: "2.2",
    title: "Configure the Webhook URL and secret",
    summary:
      "In the Webhook section, keep Active checked so GitHub delivers pull request events to your Strivon instance.",
    exampleLabel: "Dummy webhook config",
    exampleValue:
      "Webhook URL: https://reviews.acme-corp.example/webhooks  |  Secret: <copied from Strivon>",
    bullets: [
      "Copy the Webhook URL directly from Strivon's Step 1 GitHub connection card.",
      "Click Show & copy secret in Strivon and paste it into GitHub's Secret field so HMAC signatures match.",
    ],
    image: "/docs/github-app/02-webhook.png",
    alt: "GitHub App Webhook section with Active checked, Webhook URL input, and Secret input",
    caption: "Webhook section with Active enabled, Webhook URL, and Secret.",
  },
  {
    step: "2.3",
    title: "Grant Contents and Issues permissions",
    summary:
      "Expand Permissions → Repository permissions. Set Contents to Read-only so Strivon can read diffs and files, and set Issues to Read and write so it can reply to PR conversation threads and commands.",
    exampleLabel: "Required access",
    exampleValue: "Contents: Read-only  |  Issues: Read and write",
    bullets: [
      "Contents: Read-only lets Strivon inspect changed files and context on the branch.",
      "Issues: Read and write enables conversation comments and /help, /describe, and /ask replies.",
    ],
    image: "/docs/github-app/03-permissions-contents-issues.png",
    alt: "GitHub Repository permissions showing Contents set to Read-only and Issues set to Read and write",
    caption: "Repository permissions with Contents (Read-only) and Issues (Read and write) selected.",
  },
  {
    step: "2.4",
    title: "Grant Pull requests permission",
    summary:
      "Scroll further down in Repository permissions and set Pull requests to Read and write so Strivon can post inline review comments and review summaries.",
    exampleLabel: "Required access",
    exampleValue: "Pull requests: Read and write  (Metadata: Read-only is Mandatory)",
    bullets: [
      "GitHub automatically marks Metadata: Read-only as Mandatory once any repository permission is selected.",
      "Keep all other repository, organization, and account permissions set to No access.",
    ],
    image: "/docs/github-app/04-permissions-pull-requests.png",
    alt: "GitHub Repository permissions showing Metadata Mandatory Read-only and Pull requests set to Read and write",
    caption: "Pull requests set to Read and write alongside mandatory Metadata.",
  },
  {
    step: "2.5",
    title: "Subscribe to pull_request and issue_comment events",
    summary:
      "Once Pull requests and Issues permissions are selected, GitHub reveals the corresponding webhook event checkboxes under Subscribe to events.",
    exampleLabel: "Events to check",
    exampleValue: "Check: Issue comment  +  Pull request",
    bullets: [
      "Pull request triggers automatic reviews when pull requests are opened or synchronized.",
      "Issue comment triggers slash commands such as /review, /describe, /ask, and /help.",
    ],
    image: "/docs/github-app/05-subscribe-to-events.png",
    alt: "GitHub Subscribe to events section with Issue comment and Pull request checkboxes checked",
    caption: "Subscribe to events with Issue comment and Pull request checked.",
  },
  {
    step: "2.6",
    title: "Generate a .pem private key and install the App",
    summary:
      "Click Create GitHub App at the bottom of the form. On the new App's settings page, open Credentials → Key pairs in the left sidebar and click New key to download the .pem file.",
    exampleLabel: "Paste into Strivon",
    exampleValue: "App ID (from General) + full -----BEGIN RSA PRIVATE KEY----- .pem contents",
    bullets: [
      "Also open Install App in the left sidebar and install the App on your account or selected repositories.",
      "Paste the numeric App ID and the full .pem key into Strivon, then click Verify & continue.",
    ],
    image: "/docs/github-app/06-private-key-generation.png",
    alt: "GitHub App Credentials Key pairs page showing the New key button for generating a private key",
    caption: "Credentials → Key pairs page where New key downloads your .pem private key.",
  },
] as const;

export const SUPPORTED_PROVIDERS = [
  "OpenAI",
  "Anthropic",
  "Google Gemini",
  "OpenRouter",
  "DeepSeek",
  "Groq",
  "xAI",
  "Cerebras",
  "Together AI",
  "Fireworks AI",
  "NVIDIA",
  "Hugging Face",
  "Moonshot AI",
  "MiniMax",
  "Z.AI",
  "Baseten",
  "OpenCode",
  "Custom HTTPS endpoint",
] as const;

export const CUSTOM_ENDPOINT_PROTOCOLS = [
  "OpenAI Chat Completions",
  "OpenAI Responses",
  "Anthropic Messages",
  "Google Generative AI",
] as const;

export const DOCS_COMMAND_REFERENCE = [
  {
    command: "/review",
    description: "Run an agentic ReAct review (incremental on subsequent pushes; use /review full for the entire PR).",
  },
  {
    command: "/improve",
    description: "Focus the review pass on targeted code improvements, refactorings, and concrete fixes.",
  },
  {
    command: "/describe",
    description: "Generate or refresh the pull request summary, change type tags, and file walkthrough.",
  },
  {
    command: "/ask <question>",
    description: "Ask a question in the PR conversation or inline on a review comment thread.",
  },
  {
    command: "/remember <rule>",
    description: "Save a repository convention or team rule into PostgreSQL memory for future reviews.",
  },
  {
    command: "/forget <rule>",
    description: "Remove a previously saved memory entry or pattern from repository memory.",
  },
  {
    command: "/cancel",
    description: "Cancel queued or running Strivon executions on the current pull request.",
  },
] as const;
