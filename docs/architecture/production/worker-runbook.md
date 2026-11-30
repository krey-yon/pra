# Durable worker and live review runtime

Implemented 2026-11-30: signed delivery → durable inbox/outbox → pg-boss consumers → persisted logical run → bounded model generation → fenced publication intent → GitHub acknowledgement. Model/SCM ports also support offline end-to-end validation without external credentials.

This is an execution milestone, not a complete production product. Admin authentication/onboarding, live operator UI, Copilot/OAuth, model discovery/fallback policy, context indexing, durable monetary quotas, and operator resolution of permanently ambiguous publications remain later tracked work.

## Host configuration

Keep the default host secret directory private (0700). Run `npm run init:secrets` to create the database/webhook secrets if this is a new install; never rotate an existing database volume by regenerating files. Supply two additional files from your own host secret manager:

- `github_app_private_key`: GitHub App RSA private key, at least 2048 bits.
- `model_api_key`: the selected model provider's API credential.

Each is mounted read-only into the nonroot worker. For file-backed local Compose secrets, ensure the files are readable by the container user while keeping the host parent directory inaccessible to other users (same private-directory/read-only-file pattern as the initializer). Do not put secrets into the repository, image, public worker env file or CLI arguments.

Copy `config/worker.env.example` to a host-controlled public configuration file. Set `GITHUB_APP_ID`, `MODEL_PROVIDER` and the exact `MODEL_ID`. Core provider IDs: `openai`, `anthropic`, `google`, `openrouter`, `deepseek`; `custom` supports an explicitly configured compatible endpoint. A catalog entry is not proof your account can use a model.

Known models reuse the installed Pi 1.4.0 metadata. For an unknown/custom model, also supply `MODEL_BASE_URL`, `MODEL_API`, `MODEL_CONTEXT_WINDOW`, and `MODEL_MAX_TOKENS`. Protocols: `openai-completions`, `openai-responses`, `anthropic-messages`, `google-generative-ai`. No context limit is guessed and no credential/model has a production default. Endpoints require HTTPS except explicit loopback local serving. Origin policy here is host-controlled; no browser can submit arbitrary endpoints.

```sh
export STRIVON_SECRETS_DIR="$PWD/.secrets"
export STRIVON_WORKER_ENV_FILE=/absolute/path/to/worker.env
docker compose --profile execution -f docker-compose.yml -f docker-compose.worker.yml up --build -d
```

The base Compose file keeps the worker opt-in so a missing GitHub/model credential cannot be mistaken for a working reviewer. Startup validates configuration, RSA key, schema and queue registration before `worker_ready`. A syntactically valid credential still needs a controlled live smoke to prove entitlement; this change did not perform paid-provider or live GitHub calls.

Configure your own GitHub App webhook at the reverse-proxied `/webhooks`, with the same mounted webhook secret. Grant the least required read access to PR/content/metadata and write access to PR reviews/issues comments; install only on intended repositories. The adapter obtains short-lived installation tokens restricted to the requested repository and checks manual-command actors' effective permissions. Host TLS/proxy setup stays external.

## Actual command behavior

- Automatic review: opened/reopened PRs; synchronize only with `FEATURE_REVIEW_CADENCE=every_push`. `FEATURE_REVIEW=manual` disables automatic reviews. Logical identity deduplicates equivalent automatic runs at the same head.
- `/review`: explicit complete command in a new PR issue comment, actor must have write/maintain/admin permission. Bounded structured generation validates findings against added diff lines; publishes a commit-pinned GitHub review with inline findings.
- `/describe`: genuine model-generated **proposed description posted as a comment**, with reviewed commit and run marker. It does not replace the human PR body: GitHub body updates here have no supported compare-and-swap guarantee, so silently overwriting concurrent edits is unacceptable. This deliberately supersedes plan 19's automatic managed-body write until a safe apply workflow is available.
- `/ask question`: real bounded model answer from current PR patches and trusted-base instructions, posted as a comment. No shell/tool execution or PR mutation capability in the generator.
- Forks and drafts are held. Manual commands do not bypass fork trust. Durable maintainer-approval UX remains future work; no fabricated approval inference is enabled.
- Unsupported commands, edited comments, non-PR comments and bot actors do not create executable work. Triage/verify/title-rewrite stubs remain unadvertised.

Context is bounded GitHub patch data plus bounded AGENTS.md/CLAUDE.md from the immutable base SHA. Missing/large/binary/omitted context is marked partial. This is not yet full repository indexing or a claim of Greptile review quality.

## Recovery semantics

Outbox dispatch is leased and recoverable independently of queue retention. Consumer acknowledgement and logical runs commit together; duplicate deliveries/jobs do not duplicate a logical review. Fair, durable recovery reservations prevent old reconciling runs from starving new work.

Runs have expiring owner tokens and monotonically increasing fences. Generation has a total elapsed deadline, bounded context/output and at most three durable attempts. Generated output persists before publication, so publication recovery does not repeat inference. This is not yet a cost-reservation ledger or configured cross-provider fallback.

A stable App-authored marker identifies each remote publication. Proven-unsent preflight failures release the gate under the current fence and preserve output. A potentially issued request with a lost response becomes `reconciling`; existing remote markers can complete it without posting again. Absence alone cannot prove an old remote request will never land, so an unresolved outcome continues to block successor writes for that PR. There is no unsafe automatic resend/unblock. An operator adjudication workflow is a remaining release gate.

Permission/fork/current-head checks run before inference and again before publication. A local database fence cannot revoke a remote request already in flight; preserve the architecture's explicit remote-race limitation.

## Verification

The implementation's final full-suite run passed 439 tests across 177 files with PostgreSQL enabled. This includes 12 store integration tests and queue-backed signed-webhook tests using fake SCM/model ports. Offline runtime tests exercise real prompt packing/schema validation/usage normalization and mocked GitHub HTTP behavior, including unsafe inputs and preflight/write error distinction. TypeScript and application/script lint pass. No credentialed external provider/GitHub smoke has been claimed.

```sh
TEST_DATABASE_URL='postgres://test-user@127.0.0.1:5432/isolated-test-db' npm run test:integration
```

The integration user needs CREATE DATABASE on an isolated PostgreSQL test server. Suites create unique databases and remove only those databases after their connections close. Production/app schemas are not test fixtures.
