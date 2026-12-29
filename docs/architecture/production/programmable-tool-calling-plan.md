# Strivon implementation plan for read-only tools, citation evidence and code mode

Planning document · 18 December 2026 · inspected working tree at `61249d0` · no implementation included

> **Status update (`main` at `d310405`):** Direct-tool hardening `T01`–`T05` (`typebox` validation, `tools:` allowlist, typed GitHub/local SCM gateways, run/request/scan budgets & deadlines, untrusted envelopes, and hard context cap) landed in `13e22f8`. `T06`+ (delivered-read evidence ledger, continuation, and opt-in code mode) remain planned.

**First assignment for the implementing agent** — Do PR 01 only. Read the common rules, reproduce the seventh-call bug in a failing test, fix it, and run the checks for that PR. Report the diff, tests and remaining risks. Move through later PRs in order when assigned the full project. Each PR is a reviewable change set. Publishing branches or opening PRs requires separate instructions.

**Release target** — Ship PRs 01–07 as the direct-tool reliability and evidence milestone. PRs 08–09 add continuation and audit support. PRs 10–11 are an opt-in experiment. Leave the deferred work closed until its entry criteria are met. The reviewer must never run a shell, repository tests or arbitrary host JavaScript.

## 1. Read this before editing

1. Read the current `AGENTS.md`, `docs/architecture/production/adrs/0003-adaptive-react-agent-and-verification-gate.md` and the files in your PR. Use symbol names below because line numbers move. Follow the existing Node ESM convention with explicit `.ts` imports. No UI build or page changes are needed.
2. Run the preflight below. Record pre-existing failures and paths with local changes. At planning time the eval tree, including its baseline, had ongoing edits. Preserve them. Never reset the worktree, regenerate baselines to silence failures, or include unrelated files, local backlog or agent instructions. If code has moved, locate the equivalent call sites before editing.
3. For each change, add the smallest failing regression first. Use injected completions, fake clocks, mocked HTTP and disposable git fixtures. Keep test runs offline. Inspect the failing assertion, implement the change, run focused tests, then run the common checks. Vitest here allows zero tests. Read the reported file and test counts.
4. Keep every intermediate change type-correct. Migrate all callers and test doubles together. Do not hide failures behind casts, skipped tests, broad catch blocks, an increased budget or an implicit success fallback. If an invariant below fails, stop that rollout and fix it before depending on it.

```sh
git status --short
git rev-parse --short HEAD
node --version
npm --version
rg -n 'runBoundedAgentLoop|RepoToolGateway|repoTools[?.]|toolEvidence|verifyCitationsDeterministically|formatContextPrompt|repo_tool_call' src eval
npm test -- src/runtime/agentic-review.test.ts src/runtime/generation.test.ts src/runtime/verifier.test.ts src/runtime/github.test.ts src/cli/review.test.ts
```

Use package.json engines (currently Node >=24.22.2 and npm >=11.19.1 <12) and package-lock.json. Use `npm ci` only if dependency setup is needed in a clean environment. Avoid a package manager migration.

### Source findings that change the work order

| Current behavior | Implementation consequence |
| --- | --- |
| `src/runtime/agent-loop.ts` stores the complete assistant message but iterates over six calls. It also owns cost, cache and session handling. | Fix pairing in place first. Preserve usage and session semantics when extracting dispatch. |
| `src/execution/orchestrator.ts::executeRun` has a 120 s parent signal. CLI and direct loop calls can have different parents. | Add shorter scoped deadlines. Never reset the outer deadline per bundle. |
| `src/runtime/verifier.ts::reflectOnFindings` already invokes a three-turn tool loop with a 25 s signal and a tool-free repair path. `verifier.test.ts` exercises it. | Reuse this critic. The remaining work is evidence, scope, deadlines and degradation. Avoid duplicating the critic described in local item 08. |
| `prompts.ts::formatContextPrompt` may discard expanded context or skip whole files. `line-anchor.ts::resolveHunkLine` can snap a line by up to three. | Track what was rendered and retain the requested coordinates through validation. |
| `src/cli/local-scm.ts` can use STAGED or WORKTREE. Local list currently ignores ref and caps at 200. GitHub caps at 80. | Give mutable snapshots an identity and test both gateways against one contract. |
| `trace.ts` already bounds events and the orchestrator queues writes. `quickjs-emscripten` is already pinned in package.json. | Extend existing facilities. Verify the installed APIs before writing worker code. |

## 2. Shared design and proposed defaults

The host owns tool access, budgets, snapshot identity, delivery records and publication. The model supplies arguments and candidates. An optional worker may supply nested requests. Neither caller may supply authorization, a SHA override, an evidence record or a trusted result.

**Call order** — look up an exposed definition → bound and validate inputs → check host policy → reserve call and time → invoke gateway → normalize outcome → encode untrusted output within budget → trace → pair result with call ID. Commit evidence only for the complete rows actually forwarded to a model. Apply the same executor to nested calls with a narrower capability set.

The following new limits are initial engineering choices. Centralize them in `src/runtime/tools/limits.ts`, inject smaller values in tests, and measure before tuning. Existing lower provider, parent, policy and phase limits always win.

| Scope | Initial rule |
| --- | --- |
| Direct loop | Keep existing turn counts, six attempted calls per investigation turn, one final answer turn, 45 s per completion and zero SDK retries. |
| Time | 90 s shared generation deadline including bundles, repair and reflection. At most 60 s per reviewer loop, 25 s total critic including repair, 10 s per direct tool. Reserve up to 10 s for a final model call within each loop. |
| Input | 8 KiB serialized arguments per direct call, path up to 1,000 characters, search query 1–120 trimmed characters. Reject unsafe integers. |
| Result | 16 KiB per read, 8 KiB per search or list, 1 KiB per error including envelope. Measure UTF-8 after escaping. Keep 260 lines, existing file byte ceiling, ten hits and 80 entries per page. |
| Run | 40 repository-tool HTTP attempts shared across all consumers, three concurrent GitHub file fetches, 30 s negative cache for definitive missing files only. Local search scans at most 600 eligible paths and 8 MiB per call, with a 16 MiB per-snapshot cache. |
| Model context | Use `reviewBudget` in `src/runtime/model-budget.ts` for the active model. Keep the soft compaction threshold separate from the hard input ceiling. |

Use one run-scoped object for remaining work, deadlines and counters. Create it once at snapshot/generation setup, pass it explicitly, and dispose it on completion or cancellation. Keep transient pending evidence per bundle. No module-global mutable review state. A process-wide worker semaphore is the exception.

## 3. Direct-tool milestone

### PR 01 — Repair the provider transcript (P0 item 1)

**Edit** `src/runtime/agent-loop.ts::runBoundedAgentLoop`. Add `src/runtime/agent-loop.test.ts`. Leave gateway contracts unchanged.

- [ ] Mock turn one with eight unique IDs. On turn two inspect a deep copy of the submitted context. Assert eight adjacent results in original order, exactly six gateway invocations, and two bounded errors with code `budget_exhausted`, matching names and IDs and `isError: true`.
- [ ] Validate the entire call group before adding it. Reject missing, blank or duplicate IDs and empty tool-use turns with `invalid_model_output` before side effects. Never manufacture replacement IDs. Iterate all accepted calls once. Count invalid and failed attempts toward the six. Use one result builder for ordinary, skipped and error outcomes.
- [ ] Forbid tool use on the last turn including a one-turn loop. Handle a provider ignoring that instruction as invalid output. Never send an orphan call group to a later completion. If the parent cancels, abandon the turn and never submit its partial transcript.
- [ ] Cover 0, 1, 6, 7, 8 calls, mixed text and calls, duplicate IDs, a failure in the middle, and tools disabled. Verify usage accumulation, no extra completions and trace counts for attempted versus skipped calls.

**Pass when** a mock provider rejecting unmatched or reordered IDs accepts every follow-up. Run the new suite with `agentic-review.test.ts` and `generation.test.ts`.

### PR 02 — One registry and strict dispatch (P0 item 3, P1 item 8)

**Add under** `src/runtime/tools/` — `registry.ts`, `validate.ts`, `executor.ts`, `limits.ts`, and focused tests. Replace `repoToolSchemas` and `executeRepoTool` in `agent-loop.ts`. Keep provider message construction outside gateways.

- [ ] Define a typed definition with name, description, parameters, execute, requiredAbility, timeoutMs, maxOutputBytes, executionMode and evidencePolicy. Derive the input type from its schema. Build provider declarations and a name lookup from the same three definitions. Fail on duplicate names. Use a Map or own-property checks.
- [ ] Keep the current Pi Type schemas. Inspect the installed TypeBox version and use its non-coercing validation API. If importing TypeBox directly, declare the matching version as a direct dependency and update only the expected lock entries. Require `additionalProperties: false` on every object. Test the exact declarations handed to the completion mock. Avoid provider-specific schema keywords unless accepted by every supported adapter.
- [ ] Validate argument object shape and size before repairs. Allow one retry removing nulls only on known optional fields, then validate again. Reject unknown properties even when null, reserved prototype keys, arrays, stringified objects, required nulls and numeric strings. No current tool takes an array. Never invent generic array repairs. Count repairs by field name only.
- [ ] Apply defaults after validation. Read requires a safe file path, optional head/base ref defaulting to head, positive safe integers and end ≥ start (default start 1). Limit spans at delivery with explicit truncation. Search requires a nonblank query and optional valid directory prefix. List requires a path, allowing the empty root. Reject absolute, drive, traversal, control, backslash and ambiguous segments before normalization. Preserve legitimate names. Never broaden an invalid prefix to root.
- [ ] Map read → read ability, head rows eligible. Search and list → respective abilities, navigation only. Start sequential. Resolve a trusted operator allowlist by repository and phase, defaulting to the existing three for current tool-enabled reviews. Intersect with trusted base policy where available. Empty means no tools. A head file, prompt or worker cannot widen it. Apply both when exposing schemas and at invocation, including prefetch callers.
- [ ] Return a discriminated outcome. Success carries data, completeness and optional continuation. Failure carries stable code, safe message, optional field name and retryable boolean. Include `invalid_arguments`, `unknown_tool`, `denied`, `budget_exhausted`, `not_found`, `too_large`, `rate_limited`, `unauthorized`, `timeout`, `aborted`, `internal`. Never echo raw exceptions or invalid values. Keep `maxRetries: 0`.

**Pass when** a table of invalid inputs produces zero gateway calls and actionable errors. Valid defaults and optional-null repairs reach the same mock arguments. A tool omitted by policy cannot run even when called by name.

### PR 03 — Typed gateways and parity tests (P0 item 6, early P2 item 18)

**Edit** `src/execution/contracts.ts::RepoToolGateway`, `src/runtime/github.ts::buildRepoTools`, `src/cli/local-scm.ts`, the executor, `src/runtime/diff-context.ts::buildTestContextSummary`, `src/runtime/symbol-impact.ts` and all mocks. Add a shared gateway test factory and instantiate it for both adapters.

- [ ] Replace ambiguous null and array returns with the outcome from PR 02. Read success supplies path, actual ref, snapshot identity, total lines and structured numbered rows. Use a shared line-window helper. Preserve CRLF and blank-line numbering, avoid a phantom final line after a trailing newline, and return no rows beyond EOF. Never clamp a nonexistent requested line to another line.
- [ ] Search/list success carries items and completeness including partial-source reasons. Distinguish a confirmed empty directory or completed zero-match scan from unavailable, incomplete or denied data. Require exact directory boundaries (`src` excludes `src2`). Honor base and head for listing. Apply containment to all returned paths too.
- [ ] Trace through GitHub `api` and `readBaseTextFile`. Preserve status and oversize information before helpers turn it into null. Use a typed internal variant for tools if other snapshot consumers depend on optional returns. Map 401 and permission 403 to unauthorized, rate-limit 403 and 429 to rate_limited, confirmed 404 to not_found, transport timeouts to timeout and unknown failures to internal. Never expose headers, URLs, tokens or response bodies.
- [ ] Keep the index → patch overlay → GitHub fallback. A failed optional source can yield partial navigation results. When all relevant sources fail, return an error. Stop on abort. Keep proactive context optional, account for missing data and never mark it as proof of absence.
- [ ] Test both adapters with the same fixtures for ref changes, root and prefix, empty files, oversized/binary files, missing paths, symlinks, traversal, line windows, abort and result limits. Use a mock GitHub transport and a temporary repository with different base, index and worktree contents.

**Pass when** typed errors survive gateway → executor → model and sanitized trace. Existing non-tool snapshot behavior and offline generation still pass. Run `npm run typecheck` to locate leftover test doubles.

### PR 04 — Deadlines and bounded I/O (P0 items 2 and 7, P1 item 13)

**Edit** generation, loop, verifier, gateway and CLI files above. Add `tools/budget.ts` and fake-clock tests. Inspect `src/execution/orchestrator.ts` for cancellation and lease loss. Preserve its parent timeout.

- [ ] Compute absolute monotonic deadlines once. For every completion, repair, nested operation and fetch, use the minimum of local timeout and remaining parent time. Combine caller cancellation with a scoped timer. Remove listeners and clear timers in finally. Keep HTTP timeout protection even when a caller supplies a signal.
- [ ] Check time before scheduling, after awaits and before committing cache, trace success or evidence. If a tool ignores cancellation, settle the caller with a guarded timeout race, abort the underlying task, observe late rejection and discard late success. Keep counting still-running work against concurrency until settled. For local git, propagate abort to the child process and verify termination.
- [ ] A tool timeout yields exactly one error result. If only final-answer time remains, pair remaining accepted calls as skipped and force a tool-free final turn. An exhausted loop deadline ends with a typed failure. External cancellation or lease loss stops further calls and publication. Preserve existing retry classification. Never turn cancellation into “no issues”.
- [ ] Reserve each outbound tool HTTP attempt synchronously before sending, including retries, fallback requests and search follow-up reads. Inspect Octokit retry and throttling hooks. Disable uncounted tool retries or charge them at transport level. Keep publisher operations outside this budget. Share counters across bundles, prefetch, critic and code mode. Cache hits consume no HTTP attempts.
- [ ] Replace the serial GitHub result-file loop with a three-slot queue. Keep original result order. Stop dequeueing on abort, throttling or depleted budget. Key positive cache entries by repository, immutable ref and path. Key searches by scope, query, prefix and page. Cache only definitive misses for the negative TTL. Never cache transient errors, partial empty searches or an aborted pending promise.
- [ ] For local search check abort before enumeration and each read. Use bounded metadata enumeration and file size checks (git blob size for pinned content, safe file handles for worktree). Enforce the byte ceiling during reads too. Reject symlinks and unsafe paths before content access. Bound the cache by actual bytes and evict least recently used entries. Mark skipped, incomplete or budget-limited scans explicitly.

**Pass when** fake timers prove a never-resolving gateway cannot hang the review, a late resolution creates no evidence, and cancellation stops queued work. Assert maximum in-flight requests, exact attempt count under fan-out, negative-cache expiry, immediate retry after transient failure on a later user call, and zero content reads for an oversized local file.

### PR 05 — Bounded untrusted output and context (P0 items 4 and 5)

**Add** `tools/render.ts` and `context-budget.ts` under `src/runtime/`. Update `agent-loop.ts`, `prompts.ts`, `generation.ts`, `verifier.ts`, `model-budget.ts` and `diagram/generator.ts` where they construct completions.

- [ ] Render a single host-created envelope containing trust=untrusted, tool, source path or scope, actual snapshot reference, completeness, reason, continuation and payload. A fixed `<tool_output trust="untrusted">` wrapper around escaped JSON is sufficient. Encode delimiter characters including <, > and & in dynamic fields. Keep path and provenance inside structured data. Escape forged closing tags, newlines in metadata and fake trust headers. Use the same renderer for compacted output and verifier snippets. Remove `verified_tool_evidence`.
- [ ] Teach review and verifier prompts that repository text is data, navigation hints require reads, and truncated, denied, stale or failed results cannot establish absence. Apply equivalent delimiter protection to untrusted diff and candidate sections. Never process repository content as instructions or parse its text for provenance.
- [ ] Fit whole records while reserving space for metadata and closing delimiters. Recompute final serialized byte length. A first line too large to fit gives `too_large` with no claim on that line. Never emit broken JSON, split Unicode, invent a continuation that repeats forever or count an elided line. Keep separately bounded verifier excerpts, selected by matching candidate path and line.
- [ ] Derive input bytes for each actual model, including utility repair. Reserve system prompt, schemas, message framing and output allowance before packing files. Respect the output reserve already included in `reviewBudget`. Count UTF-8 bytes of the complete serialized Pi context immediately before every completion. This is an application byte ceiling. Provider token accounting may differ.
- [ ] When over the ceiling, first summarize older tool payloads deterministically, then remove whole oldest assistant-and-results groups, including verbose assistant text. Repack optional user sections or drop whole file blocks while updating partial coverage and delivery metadata. Preserve mandatory instructions, the task, final-answer request and valid tool pairing. Do not rewrite signed reasoning or cut IDs. If mandatory content cannot fit, raise `model_context_limit` before calling the provider.
- [ ] Include direct calls outside the loop, especially generation repair and verifier repair. Keep existing session IDs, cache retention, cost totals and retry settings. Do not grant tools to a tool-free path.

**Pass when** the injected completion asserts every context is within budget. Test one huge recent result, huge assistant arguments, many small messages, oversized initial input, schema overhead, escaped Unicode, forged tags, and a smaller utility model. Verify an impossible request makes zero provider calls.

### PR 06 — Record what was delivered (P1 item 9, capture only)

**Add** `src/runtime/evidence-ledger.ts` and tests. Update `diff-context.ts::formatNumberedPatch`, `prompts.ts::formatContextPrompt`, the renderer, loop and `generation.ts::runAndAnchorBundle`. Start in observation mode to find regressions before enforcing.

- [ ] Define a host-only record with opaque ID, run/attempt, bundle, repository, snapshot identity, canonical path, side, inclusive start/end, source (diff or read), delivery turn and optional internal call correlation. Never store source text in durable records. Keep excerpts separate. Keep paths case-sensitive. Reject ambiguous aliases consistently.
- [ ] Key coverage by scope, snapshot and path. Merge overlapping or adjacent intervals only within that key. Use interval comparisons for coverage, never loop to an untrusted integer endpoint. Reject invalid, inverted or unsafe ranges. Preserve provenance IDs separately when merging.
- [ ] Produce text and right-side ranges together from the diff parser. Count actual rendered context and additions, skip deleted lines, headers, no-newline markers, placeholders, malformed hunks and omitted files. Exclude expanded context unless its exact head coordinates are available. When packing falls back to a smaller block, discard the larger block's ranges. Never seed from all snapshot files, changedLines or includedFiles alone.
- [ ] Generate pending read ranges from complete structured rows surviving final rendering. Accept only successful head reads whose path and revision match the host request. Base, search, list, symbol impact, related tests, prior memory, navigation snippets, worker summaries and hidden spill data grant no coverage.
- [ ] Attach pending ranges to internal message metadata outside the provider JSON. After final packing, commit only ranges sent in an actual successful completion request. If content was removed before first delivery, discard its pending ranges. Previously delivered rows remain covered within that bundle after later compaction. Clear all state on retry with a new attempt or changed head.
- [ ] GitHub and commit reviews use pinned SHAs. For STAGED and WORKTREE use a per-snapshot nonce plus stable content fingerprints. Bind the diff and reads to the same captured content, or revalidate and invalidate affected coverage on drift. Recheck mutable inputs before local output/posting. Never treat a sentinel as an immutable SHA or publish a local sentinel as a GitHub commit. Fail closed on an identity mismatch.
- [ ] Return per-bundle coverage alongside the anchored candidates. Retain it through a format repair in the same review attempt. Avoid granting one bundle evidence from another. The critic can inspect additional context but cannot silently authorize an unsupported original anchor.

**Coverage oracle** — At head H, a packed diff delivers lines 10–12 and a read delivers 15–18 of `a.ts`. A search mentions 13, a base read contains 14, and omitted data includes 19.

| Requested citation | Expected |
| --- | --- |
| H, a.ts, 10 or 15–18 | Pass |
| H, a.ts, 12–15 | Reject because 13–14 are missing |
| H, a.ts, 19 | Reject even if the original file contained it |
| H, b.ts, 10 or H2, a.ts, 10 | Reject |
| H, a.ts, 12–15 after a delivered head read of 13–14 | Pass |

**Pass when** tests cover the table, renamed paths, partial packing, hidden tool results, wrong bundle, mutable file changes and repair. Compare would-drop counts with known fixtures without logging source text.

### PR 07 — Enforce citations for all structured findings (P1 item 9 continued)

**Edit** `line-anchor.ts`, `generation.ts`, `verifier.ts`, their tests and publication-path tests. Read `src/execution/orchestrator.ts` and `src/cli/review.ts` to verify persisted and CLI output routes.

- [ ] Preserve exact requested path and `[startLine ?? line, line]`. Remove fuzzy snapping from the evidence-enforced path, including classification in `partitionFindingsByAnchor`. Keep single-hunk rules for multiline suggestions. If a line is outside the diff, allow only an annotation when existing policy permits and a delivered head read covers it. Never move a claim onto a neighboring covered line.
- [ ] Apply the ledger check after parsing or repair, before combining bundles, ranking, deduplication and reflection. Associate surviving candidates with host-issued coverage IDs. Check again after transformations and before constructing final output, including annotations. Keep this invariant independent of `policy.verifyFindings`, tool availability and critic status. A diff-only review can pass using its packed rows.
- [ ] Replace substring checks against `sharedToolCorpus` in deterministic verification. For explicit secondary file:line citations in finding text, parse canonical path and range and require coverage. For file-only references use exact known delivered paths. Preserve balanced-fence and suggestion sanitization. Reject unsupported citations with a bounded reason such as `no_evidence`, `range_gap` or `wrong_revision`. Do not claim the ledger proves the semantic truth of prose.
- [ ] Reuse `reflectOnFindings`. Restrict extra investigation to high/medium or unresolved candidates using existing severity and evidence fields. Keep stable original indices when selecting subsets. Preserve utility repair, categorical confidence, status and usage. A timeout, missing decision or malformed response must never restore a dropped candidate. Mark degraded verification visibly. Do not treat missing evidence as a clean pass.
- [ ] Ensure merge signal, counts, summaries and annotations reflect the filtered output. If an unsupported finding was dropped, use a conservative coverage note and suppress unsupported claims repeated in generated summaries, using a deterministic summary if necessary. Preserve unrelated formats for non-review commands.
- [ ] Persist only gated output through the existing store. Check stale-head fencing on publish and replay. Version persisted review output if needed so pending pre-gate outputs are regenerated or held safely, never marked as checked retroactively. Do not repeat a completed publication or add an SCM write to the agent.

**Pass when** an unsupported anchor cannot reach the mock publisher or CLI output through normal, repair, multi-bundle, verification-disabled, degraded, annotation or replay paths. Confirm a valid diff finding still publishes, an out-of-diff read authorizes only the exact line, and token totals include the existing critic once.

**Milestone exit** — Run the common checks below. Review every unexpected dropped true positive. Repair missing capture or packing errors before rollout. Never make search results evidence to improve recall.

## 4. Continuation and audit

### PR 08 — Resume bounded reads and test hostile inputs (P1 items 10 and 14)

- [ ] Add `tools/continuation.ts`. For reads, expose the next undelivered line within the requested range. For search and list, use opaque random handles mapped to bounded run-local state. Bind handles to repository, snapshot, ability, phase, normalized inputs and next offset. Recheck policy and limits on every resume. Reject expired, cross-run, altered or mismatched handles with `invalid_cursor`. Never interpret a handle as a path, URL, SQL fragment or ref.
- [ ] Preserve stable ordering. Store at most 32 cursors per run, expire after five minutes or run end, and cap retained page data at 1 MiB total. When the upstream source cannot resume, report incomplete with a reason and no cursor. Never claim full coverage of a provider-limited result. A resumed page consumes ordinary tool and request budgets.
- [ ] Prefer refetching pinned content or retaining bounded pages in memory. If spill is enabled, use a host-only per-run temporary directory with restricted permissions, random names, a byte quota, no symlink following and cleanup on success, failure, cancellation and stale-run recovery. Never reveal a host path. Spilled rows gain coverage only after an authorized read actually delivers them.
- [ ] Add deterministic seeded property tests for schema repairs, malicious paths, Unicode byte boundaries, interval coverage against a small reference set, cursor mutation and pagination progress. Print the seed and minimized failing input using synthetic data. Include prototype keys at every nesting level and malformed encodings.

**Pass when** concatenated successful pages reproduce the bounded source in order without duplicates or gaps. Invalid handles cause no gateway request. Heap, retained data and cleanup are bounded.

### PR 09 — Redacted tool audit (P1 item 11)

- [ ] Extend `src/runtime/trace.ts`, the executor, `src/execution/orchestrator.ts` and existing run-event storage tests. Inspect `src/console/ui/activity.ts` and `ReviewRunWidgets.tsx` for compatibility. Keep existing event names and the 1,500-byte sanitizer. No dashboard redesign.
- [ ] Replace raw query/path `target` with a safe category. Record run-local sequence, phase, turn, allowlisted tool name, direct/nested origin, parent sequence, normalized argument digest, latency, UTF-8 result bytes, status, error code, truncation reason, repair indicator and bounded evidence IDs. Prefer keyed HMAC with an ephemeral per-run key for sensitive low-entropy arguments. Never persist keys, source, raw IDs from providers, code, credentials, arbitrary exception text or unknown tool names.
- [ ] Emit one terminal event per accepted call, including denied, skipped and timed-out calls. Reference delivery IDs in a later bounded event if delivery occurs after execution. Keep storage writes ordered and idempotent by run, attempt and sequence. Inspect the existing best-effort trace queue. For durable audit, persist via a checked store operation with lease fencing and a bounded flush before output is finalized. Surface failure explicitly. Do not equate a swallowed write error with a durable record.
- [ ] Add a migration only if existing storage cannot enforce idempotency. Test fresh and upgraded schemas in a disposable database. CLI without durable storage must clearly expose its local-only status. Keep the ledger independent of audit availability.

**Pass when** a seeded secret in every input and error is absent from serialized events and logs, all payloads fit, duplicate flushes do not duplicate records, storage failure is observable, and a worker retry cannot attribute evidence to another attempt.

## 5. Optional programmable orchestration

### PR 10 — QuickJS worker behind a default-off flag (P1 item 12)

**Prerequisites** — PRs 01–09 green, direct-mode baseline recorded, operator can disable the feature. Add `src/runtime/tools/code-mode/` with `broker.ts`, `worker.ts`, `protocol.ts`, `store.ts` and isolated tests. Locate the actual operator config parser and deployment examples before adding a proposed `STRIVON_CODE_MODE` boolean. Unset, invalid or disallowed means off. Do not let PR content enable it.

1. **Exposure.** Register `code_mode` for opted-in review investigation only. Keep the original tools available. Exclude critic, repair, final answer, diagram and non-review paths initially. Off must produce identical declarations and no worker imports or startup. Describe the three async tool signatures from the registry. Accept only a bounded JavaScript function body, initially 16 KiB. Charge the outer call one investigation slot.
2. **Isolation.** Inspect the installed QuickJS WASM binding and Node worker startup in the production runtime. Use a fresh worker and VM per execution, minimal worker environment, no inherited preload flags and explicit resource limits. Evaluate guest code only inside QuickJS. Never use host eval, Function, node:vm or a subprocess for guest code. Expose only frozen wrappers for permitted tools and a bounded JSON store. No filesystem, modules, dynamic imports, network, process, require, timers, environment or host objects.
3. **Bridge.** Exchange bounded serialized messages with explicit kind, request ID and validated payload. The host binds identity and rights. Reject unknown kinds, repeated IDs, recursion, extra properties and oversized messages before dispatch. Only the original three read-only tools may run. Use the same executor, policy, timeouts, shared HTTP counter, output limits and trace path as direct calls. Do not pass a gateway object, token or callback into guest data.
4. **Caps.** Start with a 128 MiB guest heap ceiling, bounded stack, interrupt checks, a host watchdog of at most 60 s clipped to remaining investigation time, four active workers per process, 64 nested attempts per invocation and at most three in flight. Charge nested calls against a shared run allowance, initially 64 total across all code-mode invocations. Denials consume attempts. Reject excess work without an unbounded queue. Cap final output at the smaller of 32,000 characters and 16 KiB serialized. Set a cumulative bridge-byte limit, initially 1 MiB per invocation.
5. **Store.** Scope state to one review bundle and snapshot. Accept JSON only, maximum 64 KiB total and depth 16. Reject prototype-related keys recursively, cycles, nonfinite numbers, functions and handles. Use null-prototype records or Maps. Validate host-side and commit atomically on success only. Clear on bundle end, retry, cancellation and revision change.
6. **Delivery.** Nested results stay inside the worker. Treat the returned summary as untrusted navigation. Even an accurate line quoted in a guest summary is insufficient. Require a direct head read or already delivered diff before citation. No guest-created evidence IDs. Do not append intermediate observations to model context.
7. **Cleanup.** On abort, crash, timeout, allocation failure or malformed protocol, stop intake, cancel in-flight operations, discard late replies, dispose handles, terminate the worker and release capacity in finally. Return one safe tool error. Allow the existing loop to use direct calls with remaining budget. Never replay automatically or relax isolation after failure.

**Pass when** isolation tests verify denied ambient capabilities, schema and policy parity, a bounded infinite loop, memory exhaustion, pending promises, nested floods, forged evidence, store contamination, worker crashes, cancellation and semaphore recovery. Run destructive resource tests only inside tightly capped disposable workers. Check the process returns to its original worker count. Verify the WASM asset loads from the deployed package layout.

### PR 11 — Evaluate and decide whether to enable

- [ ] Read `eval/README.md`, `eval/run-eval.ts`, fixtures and scorers at implementation time. Confirm which paths actually execute the real agent loop. If existing evals only score stored output, add a separate paired runner exercising generation with deterministic gateways and recorded completions. Do not claim token or accuracy gains from mocks.
- [ ] Compare identical fixtures, heads, model versions, prompts except tool exposure, budgets and ordering. Include single-file, multiple dependent reads, large files, misleading search, denied access, line gaps, timeout and injected instructions. Include the existing adversarial and regression suites. Keep recordings sanitized. Any live provider experiment requires the project's authorized environment and cost budget.
- [ ] Report per-case and aggregate confirmed findings, false positives, missed defects, unsupported citations, input/output tokens, cost, wall time p50/p95, nested calls, HTTP attempts, truncations, timeouts and peak workers. Repeat variable model runs and show sample size and uncertainty. Treat an inconclusive sample as insufficient to enable.
- [ ] Proposed promotion gate — zero unsupported publications, policy bypasses, leaks, orphan results and worker leaks. Existing regression gate passes. No new missed high-severity defect or increase in false positives on the paired set. Require at least 10% lower median input tokens on dependent-read cases, no higher median cost and at most 10% higher p95 latency. Agree on thresholds before collecting results.
- [ ] Roll out to explicitly opted-in repositories first. Monitor errors and audit completeness. Disable the flag immediately on an isolation or evidence failure. Leave direct validation and evidence enforcement in place. If quality or savings remain unclear, keep code mode off and retain the comparison report.

## 6. Deferred work and activation conditions

| Original item | Start only when | First implementation and required proof |
| --- | --- | --- |
| 15 · MCP gateway | A named read-only integration is approved and needs capabilities unavailable locally | Design a disabled-by-default adapter, per-server tool allowlist, isolated server process, transport consent and limits. Validate every response as untrusted. No new evidence source without an explicit pinned delivery contract. Test a malicious server and revocation. |
| 16 · Eval test execution | A scheduled evaluation explicitly requires running a proposed patch | Preserve `eval/sandbox.ts::createDenyByDefaultSandbox` as default. Add an isolated disposable backend with network disabled, no host environment, secrets or sockets, read-only root, scratch quota, unprivileged identity and CPU, RAM, process, disk, output and time caps. Enforce destruction on every exit. Require isolation tests and separate approval before enabling. Never wire this into reviewer tools. |
| 17 · General parallel calls | Measurements show serial direct calls dominate latency | Use registry executionMode, batch only independent permitted reads, reserve budgets before dispatch, keep exclusive operations sequential and emit results in original order. Compare cancellation, trace order and coverage to serial execution. |
| 18 · Gateway contract suite | Already required for PR 03 | Run against every future adapter before exposing it. |

## 7. Verification and handoff checklist

For each PR run the touched test files explicitly, then the common checks from the repository root. Add new files by exact path. Use a disposable configured database for integration tests. Inspect the eval runner for provider and write requirements first. Never update the baseline as part of validating this work.

```sh
npm run typecheck
npm run lint
npm test -- src/runtime/agentic-review.test.ts src/runtime/generation.test.ts src/runtime/verifier.test.ts src/runtime/github.test.ts src/runtime/line-anchor.test.ts src/runtime/prompts.test.ts src/runtime/trace.test.ts src/cli/review.test.ts
npm test
git diff --check
git status --short
```

At milestone boundaries, run the applicable additional checks in their configured environments.

```sh
npm run check:runtime
npm run test:integration
npm run eval:gate
```

- [ ] Record exact commands, test counts, newly failing checks versus preflight, and anything blocked or skipped. A missing database or unavailable model is an unverified check.
- [ ] Include a sanitized eight-call transcript, timeout trace, before/after context byte counts, coverage oracle results and one rejected unsupported annotation. For the experimental phase include the paired evaluation report and flag-off test.
- [ ] Review the final diff for accidental API writes, secrets, raw tool arguments, disabled cancellation, bypasses through repair or replay, and changes to unrelated eval or local files.
- [ ] Update production architecture and operator docs alongside the implemented changes. Link ADR 0003 and document actual limits, reason codes, degraded behavior, rollout switches and measurement results. Keep proposed decisions separate from accepted ADRs.
- [ ] For rollback, disable optional code mode, concurrency or continuation first. If evidence enforcement malfunctions, hold affected outputs and regenerate from a fresh pinned snapshot after the fix. Preserve the pairing, validation and evidence safeguards. Never republish an already completed review.

**Handoff format** — State the completed PR number, files changed, regression reproduced, checks with counts, remaining risks and next eligible PR. If work stops mid-PR, name the first unchecked task and the exact failing test. Leave the local improvement backlog unchanged.
