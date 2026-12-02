# Strivon PR Comment UX & Component Selection Matrix

This document defines how Strivon composes GitHub pull request comments so every comment looks cohesive, avoids visual noise, and works identically for **public HTTPS self-hosted instances** and **local/private deployments**.

## 1. Component Selection Matrix

| PR Situation | Verdict Visual | `mdxcn` Figures | Collapsible Details | Inline Finding Cards |
| :--- | :--- | :--- | :--- | :--- |
| **Trivial** (`<= 3` files, `0` findings, `<= 60` churn, no security/concurrency risk) | Compact status line | `0` | None | None |
| **Standard** (`review` / `improve`) | `mdxcn` `[ MERGE SIGNAL ]` bar + Grade (`A+`–`F`) | Max `2` (`MERGE SIGNAL` + `VERIFICATION`) | Verification Matrix (`asciiCheck`) + overflow files (`>8`) | Severity (`P0`/`P1`/`P2`) + category + `Prompt To Fix With AI` + Claude/Codex links |
| **High-Risk** (`high` finding, `>=8` files, security/concurrency, or `>=350` churn) | Self-hosted dark/light SVG Verdict Card (`/visuals/verdict.svg`) if public HTTPS; otherwise `mdxcn` `[ MERGE SIGNAL ]` (never both) | Max `2` | Verification Matrix + overflow files | Same compact card (`<= 54` col width, no `mdxcn` inside diff threads) |
| **`/describe`** | `Proposed PR description` | `MODULE TREE` (`>=5` files) | None | None |
| **`/diagram [focus]`** | GitDiagram-style Mermaid (`subgraph`, shapes, `click` blob URLs) | `MODULE TREE` (`<=68` cols) | Clickable `Source Links` index table | None |

## 2. Deterministic Merge Signal & File Grading Rubric

Grades (`A+` through `F`) are computed deterministically in `src/runtime/merge-signal.ts` from verified findings, diff churn, risk tags, and test presence:

- **A+ / A**: `0` findings, low/bounded churn, tests updated when logic changed.
- **B+ / B / B-**: `0` high findings, minor `low`/`medium` issues or missing test assertions.
- **C+ / C**: `>=2` `medium` findings or unverified cross-module contract changes.
- **D**: `>=1` `high` finding outside sensitive security/auth paths.
- **F**: `>=1` `high` finding on security/auth/data-integrity paths.

## 3. Self-Hosted Assets & Trigger Security

- **GitHub Camo Proxy Rule**: GitHub strips inline `<svg>` tags and cannot reach `localhost` or private IPs. `isPublicCamoReachableUrl(publicBaseUrl)` gates all `<img>` / `<picture>` tags; when unreachable, comments automatically degrade to pure GitHub Flavored Markdown + `mdxcn` ASCII.
- **Fix in Claude / Fix in Codex**: Uses direct HTTPS URLs (`https://claude.ai/code?...` and `https://chatgpt.com/codex?...`) capped under 1,480 chars with `redactSecrets` applied—working for 100% of self-hosters without a SaaS relay.
- **Signed Trigger Buttons (`Re-review`, `Improve`, `Describe`, `Diagram`)**: Links point to `/actions/trigger?token=...` signed with HMAC-SHA256 (`72h` expiry, PR `headSha` pinned, random nonce). `GET` renders a confirmation `<form method="POST">` with a short-lived CSRF proof (`signConfirmProof`), preventing link-preview bots from firing LLM runs; `POST` deduplicates by nonce via `strivon.webhook_delivery`.
- **60,000-Char Byte Guard**: `enforceGitHubCommentBudget()` trims collapsed `<details>` blocks first and always preserves the trailing `<!-- strivon:run:... -->` reconciliation marker.
