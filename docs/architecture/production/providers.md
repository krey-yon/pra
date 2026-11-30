# Models, providers, selection and fallback

## Separate the four identities

Provider definition = canonical brand/protocol/auth/discovery behavior. Connection = one operator account, endpoint and credential reference. Model = exact inference ID plus capabilities and price metadata. Routing policy = explicit primary/fallback connection+model selection. Multiple connections may use the same brand; model aliases never define a new provider.

Use the installed `@earendil-works/pi-ai` as the first adapter source. Its version 1.4.0 already includes `githubCopilotProvider()`, lazy OAuth, credential-aware filtering and per-model protocol dispatch. Reuse maintained SDK behavior through the model gateway instead of cloning Hermes's Python runtime or building another agent orchestration layer. Verify actual exports and contracts before wiring; a README alone does not prove integration.

## Support registry

[55 candidate entries](../../../output/execution-plans/strivon-provider-candidates.json) include 51 Hermes-derived profile/auth IDs, GitHub Copilot and three local-serving aliases. This inventory is a candidate catalog, not a product guarantee. Maintain statuses `candidate`, `adapter_present`, `contract_tested`, `live_verified`, `deprecated`; operational connection states `unconfigured`, `configured`, `testing`, `ready`, `reauth_required`, `unavailable` are separate. A successful old probe is not permanent health.

Launch contract scope: OpenAI, Anthropic, Google Gemini, OpenRouter, DeepSeek and custom/local OpenAI-compatible endpoints. Copilot follows on the same model gateway once host OAuth storage and account policy checks work. Native/cloud/OAuth candidates remain in the roadmap: no fake support logo wall.

Each provider definition carries canonical ID, aliases, display name, supported protocol IDs, auth kind, endpoint policy, discovery strategy, model capabilities, usage normalization and explicit quirks. Registry data drives onboarding, settings, diagnostics and worker resolution. Never accept an arbitrary API string from JSON and assume the installed runtime can dispatch it.

## Selection UX and server contract

| Mode | Server resolution | Console control |
|---|---|---|
| Discoverable | Authenticated discovery + vetted metadata + capability filtering | Available model dropdown, refresh, metadata age |
| Curated/manual | Seed catalog; explicit manual ID creates validated metadata record | Curated list + Enter model ID; test required |
| Deployment | Deployment target distinct from behavior/model metadata | Endpoint, deployment name, region/project as required |
| Fixed/provider default | Only when adapter actually supports omitted model/provider routing | Read-only label; no invented `auto` wire ID |
| Copilot/account | Pi available-model filtering when auth reports available IDs; inference probe | Connect GitHub → eligible models → Test |

Empty discovery displays a reason and applicable remediation, never an unusable empty dropdown. Manual IDs still need context/output limits and capabilities: do not invent limits to satisfy a type. Persist requested ID, normalized metadata version and actual resolved ID where reported. Refresh metadata with TTL/ETag, preserve last known good data, support bounded manual refresh and offline seed metadata.

Current `selectPrimaryModel` is an exact catalog selector and defaults to the first entry when env selection is absent. Production onboarding persists an explicit selection; no first-entry behavior after migration. Config precedence: immutable host security policy > authorized instance/org settings > repo settings > trusted base-commit config > task request; secrets and host denylist cannot be overridden by repository configuration. Unknown keys fail validation with a safe explanation.

## Credential and test lifecycle

API-key secrets resolve only on host. OAuth device/browser login runs server-side, displays only user authorization information, validates state/expiry and stores tokens encrypted under the security contract. Copilot is separate from repository installation authentication. Supported Copilot access depends on account/organization policies; verify the chosen Pi path rather than assuming official SDK auth modes map one-to-one. [GitHub official auth documentation](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate)

Connection tests use bounded, explicitly disclosed small inference probes through the selected production adapter, with timeout and request budget. Separate validation, reachability, authentication, model entitlement and required feature results. Do not send customer source for a setup test. Test failures are normalized and redacted. Cached discovered models do not prove entitlement.

## Fallback and budgets

Current helper `selectFallbackModel` returns configured fallback at `attempt >= 2`; it is not an operational retry loop. Production route policy starts with one primary and optional explicit fallback list, bounded total attempts and elapsed/token/cost budget. A fallback may be another model on the same connection or another independent connection.

Transient transport/rate/service failures can retry then fallback; invalid secrets, unknown model/configuration, policy denial, cancellation and already-published work do not silently restart generation. Authentication failures may use a separately authorized failover policy only if explicitly configured, while preserving a visible configuration incident. Context overflow invokes deterministic context reduction or a verified larger-context route, not arbitrary fallback. Validate capabilities/context/output limits and policy/egress constraints for each candidate. Credentials are resolved separately for each origin; never forward the primary key.

Record each invocation/failed attempt/route decision, requested and resolved model, provider, connection, normalized outcome, latency and known token usage. Price snapshots have explicit currency and per-million-token units. Cache read/write and reasoning subsets must not be double-counted; subscription/local cost is unavailable unless separately configured. Show estimated API cost and usage coverage rather than inventing a subscription invoice.

## Contract tests

Use recorded synthetic fixtures for streaming, tool calls, structured output, cancellation, malformed/partial streams, auth failure, 429/Retry-After, usage categories and request headers per adapter version. Credential refresh/concurrency tests must prove one atomic refresh and isolation. Live smoke is optional and separately credentialed with a budget; never call real paid providers during routine unit tests or claim they passed without credentials.
