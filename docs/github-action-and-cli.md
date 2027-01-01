# GitHub Action & Local CLI Guide

Strivon's review engine runs without PostgreSQL, webhooks, or a deployed server via the composite GitHub Action (`action.yml`) and the local CLI (`src/cli/review.ts`).

---

## GitHub Action (`action.yml`)

Add the workflow below to `.github/workflows/strivon-review.yml` on your repository:

```yaml
name: Strivon PR Review

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: write

jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - name: Run Strivon
        id: strivon
        uses: krey-yon/pra@main
        with:
          base: origin/${{ github.base_ref }}
          model-provider: openai
          model-id: gpt-5-mini
          model-api-key: ${{ secrets.MODEL_API_KEY }}
          github-token: ${{ secrets.GITHUB_TOKEN }}
          post-review: "true"
          fail-on: high
          sarif-output: strivon.sarif
          max-cost-usd: "0.50"
          timeout-seconds: "180"
```

### Inputs

| Input | Default | Description |
| :--- | :--- | :--- |
| `base` | `origin/main` | Base git ref to diff against (use `fetch-depth: 0`) |
| `fail-on` | `high` | Minimum severity that fails CI (`none`, `low`, `medium`, `high`) |
| `model-provider` | *(required)* | Provider ID (e.g., `openai`, `anthropic`, `google`, `deepseek`, `ollama`, `custom`) |
| `model-id` | *(required)* | Model ID |
| `model-api-key` | `""` | Provider API key via GitHub Actions secrets |
| `model-base-url` | `""` | Custom or local model endpoint URL |
| `github-token` | `""` | Token used to post PR review comments when `post-review: "true"` |
| `post-review` | `"false"` | Posts deduplicated inline comments + summary comment; falls back to summary-only on HTTP 422 |
| `sarif-output` | `""` | Optional file path for exporting a SARIF 2.1.0 report |
| `max-cost-usd` | `""` | Optional spend ceiling in USD; exits non-zero when known run spend exceeds it |
| `timeout-seconds` | `"180"` | Execution timeout (`1`–`3600` seconds) |
| `github-api-url` | `""` | Override API origin for GitHub Enterprise Server (defaults to `GITHUB_API_URL`) |

### Outputs

| Output | Description |
| :--- | :--- |
| `findings-count` | Total reported findings |
| `high-count` / `medium-count` / `low-count` | Counts by severity |
| `verdict` | Computed Check Run conclusion (`success`, `failure`, `action_required`, `neutral`) |
| `decision` | Computed decision (`approve`, `request_changes`, `comment`) |
| `partial` | `"true"` when diff or context budgets truncated coverage |
| `cost-usd` | Observed run spend in USD when model pricing is known |
| `sarif-path` | Resolved path to the generated SARIF file, when requested |

The action automatically caches `$GITHUB_ACTION_PATH/node_modules` keyed on `package-lock.json` via `actions/cache@v4`, extracts the PR number from `GITHUB_EVENT_PATH` when `post-review: "true"`, and appends a Markdown report to `$GITHUB_STEP_SUMMARY`.

### Uploading SARIF to GitHub Code Scanning

```yaml
- uses: github/codeql-action/upload-sarif@v3
  if: always() && steps.strivon.outputs.sarif-path != ''
  with:
    sarif_file: ${{ steps.strivon.outputs.sarif-path }}
```

### Deduplication & Safe Fallback on Re-Push

When `--post` runs, `src/cli/local-scm.ts` fetches existing PR review comments and skips duplicates matching either an embedded `<!-- strivon:fp:<hash> -->` fingerprint marker or `(path, line, title)`. If GitHub rejects inline anchors with HTTP `422`, Strivon retries once with the summary body alone instead of losing the review.

---

## Local CLI (`src/cli/review.ts`)

Requires Node.js `>= 24.22.2` and `npm ci` inside a checkout of `krey-yon/pra`:

```sh
export MODEL_PROVIDER=openai
export MODEL_ID=gpt-5-mini
export MODEL_API_KEY=...

# Review staged changes locally (read-only)
node src/cli/review.ts review --cwd /path/to/repo --staged

# CI gate against merge base with JSON + SARIF 2.1.0 export
node src/cli/review.ts ci --cwd /path/to/repo --base origin/main --fail-on high --sarif-out strivon.sarif --json

# Adjudicate external scanner alerts (Semgrep/CodeQL/etc.) against the diff
node src/cli/review.ts ci --cwd /path/to/repo --base origin/main --sarif semgrep.sarif

# Post review comments back to GitHub (or GHES via GITHUB_API_URL)
GITHUB_TOKEN=... GITHUB_REPOSITORY=org/repo GITHUB_PR_NUMBER=42 \
  node src/cli/review.ts ci --cwd /path/to/repo --base origin/main --post
```

### Supported CLI Flags

- `--staged` / `--base <ref>` — Select staged changes or diff against a base git ref (mutually exclusive).
- `--cwd <path>` — Target repository directory.
- `--fail-on <none|low|medium|high>` — Exit `1` when findings meet or exceed severity (`ci` defaults to `high`).
- `--sarif <path>` — Load and adjudicate external SARIF alerts (repeatable).
- `--sarif-out <path>` — Write Strivon findings as SARIF 2.1.0 JSON.
- `--timeout <seconds>` — Request deadline (`1`–`3600`, or `STRIVON_TIMEOUT_SECONDS`).
- `--max-cost-usd <amount>` — Non-negative spend ceiling (or `STRIVON_MAX_COST_USD`).
- `--provider <id>` / `--model <id>` — Override `MODEL_PROVIDER` / `MODEL_ID`.
- `--post` — Publish review comments to GitHub (requires `--base`, `GITHUB_TOKEN`, `GITHUB_REPOSITORY`, `GITHUB_PR_NUMBER`).
- `--json` — Emit structured JSON instead of formatted text.

For custom models outside the built-in catalog, set `MODEL_BASE_URL`, `MODEL_API`, `MODEL_CONTEXT_WINDOW`, and `MODEL_MAX_TOKENS`.

---

## Other CI Systems

Starter templates calling `src/cli/review.ts ci` with SARIF + JSON artifacts:

- **GitLab CI:** [`deploy/ci/gitlab-ci.yml`](../deploy/ci/gitlab-ci.yml)
- **Bitbucket Pipelines:** [`deploy/ci/bitbucket-pipelines.yml`](../deploy/ci/bitbucket-pipelines.yml)
