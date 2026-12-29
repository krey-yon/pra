# 10 · τ-bench (sierra-research/tau-bench) — eval design research

## 1. Snapshot

| Field | Value |
|---|---|
| Canonical repo | https://github.com/sierra-research/tau-bench |
| Target commit | `59a200c6d575d595120f1cb70fea53cef0632f6b` (2026-03-18, "Merge pull request #80 … update-readme-tau3-bench") |
| License | MIT (Copyright 2024 Sierra) — observed in `LICENSE` |
| Language/stack | Python 3, pydantic models, `litellm` for all model calls, JSON data files; no test framework, no CI workflows |
| Upstream status | README lines 3–6 declare this repo **outdated**: tasks are not updated; successor is τ²/τ³-bench at https://github.com/sierra-research/tau2-bench |
| Layout inspected | `run.py`, `tau_bench/run.py`, `types.py`, `envs/{base,user,tool}.py`, `envs/{retail,airline}/` (env, tasks, tools, wiki, data, rules), `agents/*.py`, `auto_error_identification.py`, `historical_trajectories/`, `few_shot_data/`, `setup.py`, `README.md` |
| Method + date | Shallow clone into worktree `.research-cache/tau-bench`; read source/docs/data statically; no target code executed. 2026-12-17 UTC |
| Sources | Repo files at the target SHA (paths below); README; paper reference arXiv 2406.12045 (cited in code comments) |

Verified vs inferred: everything cited below was read directly at the target SHA. Claims about τ²/τ³ internals are **not** verified (successor repo not cloned).

## 2. Eval architecture

### 2.1 Dataset / task definition
- `Task` schema (`tau_bench/types.py:15`): `user_id`, `actions: List[Action]`, `instruction: str`, `outputs: List[str]`. `Action = {name, kwargs}` (`types.py:10`). Task files add an `annotator` field (ignored by pydantic).
- Splits: retail `tasks_train.py`, `tasks_dev.py`, `tasks_test.py` (115 tasks), airline `tasks_test.py` (50 tasks). `get_env` selects split per env (`tau_bench/envs/__init__.py`).
- Each task = a multi-turn conversation goal + the **ground-truth action sequence** that solves it + optional required output strings. The instruction is written as a persona with hidden details the simulator reveals only when asked.

### 2.2 Execution / sandbox
- No sandbox/container: the "world" is in-process Python dicts loaded from JSON (`envs/retail/data/__init__.py` `load_data()`), and tools are plain Python classes operating on `self.data` (`envs/base.py:90–119`).
- Agent loop: `ToolCallingAgent.solve` (`agents/tool_calling_agent.py:27–93`), max 30 steps, one tool call per step, `RESPOND_ACTION_NAME = "respond"` for user-facing messages. System prompt = the domain policy `wiki.md`; user turns come from the simulator.
- Parallelism: `ThreadPoolExecutor(max_workers=config.max_concurrency)` over tasks, one fresh `Env` per task (`tau_bench/run.py:57–101`).
- Termination: `transfer_to_human_agents` in `terminate_tools` (`envs/retail/env.py:41`, `envs/airline/env.py:37`), or the user simulator emits `###STOP###` (`envs/user.py:66,137–138`).

### 2.4 Grading / scoring & metrics
- Outcome-based, not trajectory-based: `Env.calculate_reward` (`envs/base.py:124–164`). At conversation end it hashes the final DB (`get_data_hash` → `consistent_hash(to_hashable(data))`, sha256 of a canonicalized dict, `base.py:121–122`), then **replays the ground-truth action list on a fresh dataset copy** and hashes that (`base.py:132–139`). `r_actions = data_hash == gt_data_hash` → binary.
- Optional `outputs` check (`base.py:143–162`): every expected string must appear (case-insensitive, commas stripped) in some agent `respond` message; else reward 0. `info` is replaced by `RewardOutputInfo` when outputs exist.
- Reward is binary 1/0; the agent's own intermediate tool calls are never compared to ground truth. There is no partial credit and no check on whether the agent asked for confirmation, despite the policy requiring it.

### 2.3 User simulator design
- `LLMUserSimulationEnv` (`envs/user.py:37–93`): a second LLM plays the user, with a system prompt built from the task instruction (`build_system_prompt`, lines 57–68) and rules: reveal information only as needed, don't hallucinate missing IDs, emit `###STOP###` when satisfied, stay in persona.
- Variants: `react` (Thought + Response format), `verify` (`user.py:156`; a supervisor LLM judges the simulated reply and regenerates up to 3 attempts), `reflection` (`user.py:270`; verify then reflect-regenerate), and `human` (`HumanUserSimulationEnv`, `input()`-driven). Selected via `--user-strategy` (`UserStrategy` enum, `user.py:292+`).

### 2.5 Statistics & reliability
- pass^k (README leaderboard; code `tau_bench/run.py:180–203`): for each task count successes `c` over `n` trials, average `C(c,k)/C(n,k)` across tasks. This is the probability that **all k** repeated attempts succeed (consistency, not best-of-k).
- `--num-trials` defaults to 1 (`types.py:72–90` `RunConfig.num_trials`); leaderboard reports k=1..4. No confidence intervals, no significance tests, no seed-controlled per-task pairing beyond `random.seed(config.seed)` and optional shuffle.

### 2.6 Logging / artifacts / results schema
- `EnvRunResult{task_id, reward, info, traj, trial}` (`types.py:64`) serialized to one JSON. `traj` is the full message list (system wiki, user turns, assistant tool calls, tool results).
- Checkpointing after every task: read-modify-write of the same JSON file under a `multiprocessing.Lock` (`run.py:82–100`); final rewrite at the end (`run.py:104–109`). Filename encodes strategy/model/temperature/range/user-model/user-strategy/timestamp (`run.py:30`).
- `historical_trajectories/*.json`: 460 recorded runs (task, reward, info incl. ground truth, traj) used for analysis/few-shot.
- `auto_error_identification.py`: LLM-based fault attribution over failed trajectories (author: user/agent/environment; fault types like `called_wrong_tool`, `used_wrong_tool_argument`), output as JSON.

### 2.7 CI / regression / matrices
- None in-repo: no `.github/`, no tests, no pinned matrix script. Matrices are ad hoc CLI flags (`--model`, `--model-provider`, `--agent-strategy`, `--user-model`, `--temperature`) and are compared by eye across result JSONs.

### 2.8 Caching / cost
- Per-call cost comes from litellm's `response_cost` (`agents/tool_calling_agent.py:63`, `envs/user.py:57`) and is summed for agent and user simulator separately. No result caching in the main loop; `model_utils/api/cache.py` exists but is only wired into the unused `model_utils` API wrapper (`model_utils/api/api.py:43`). Each trial re-runs everything.

### 2.9 Adversarial / safety
- None. The user simulator is cooperative by construction; no prompt-injection, no malicious tool output, no reward-hacking checks. `think` and `transfer_to_human_agents` are the only meta-tools.

### 2.10 Human review
- `HumanUserSimulationEnv` supports interactive play; `annotator` fields on tasks; no review workflow for model outputs beyond the auto error identification script.

## 3. Exact mechanics to steal

| Mechanic | Source evidence | What to copy |
|---|---|---|
| Outcome/state-based grading | `tau_bench/envs/base.py:121–141` (`get_data_hash`, replay of GT actions, hash compare) | Grade the **end state of the world** (GitHub outbox / DB / memory), not just the finding text. Ground truth is a *reference action sequence* replayed to produce an expected state. |
| Binary "all-or-nothing" task reward | `base.py:139–164` | A case passes only if every expected state fact holds; report per-fact booleans in `info` for debugging. |
| pass^k consistency metric | `tau_bench/run.py:56–58,180–203`; README leaderboard | Repeat each case k times and report the probability all k runs pass, alongside pass@1. Cheap to add on top of an existing runner. |
| User simulator as a first-class env | `tau_bench/envs/user.py:37–93` (LLM), `156`, `270` (verify/reflection) | For PR review: a "maintainer/developer" simulator that replies to review threads, pushes back, or asks follow-ups; scripted deterministic variants first, LLM variant optional. |
| Step budget + one-action-per-turn loop | `tau_bench/agents/tool_calling_agent.py:27–93` (max_num_steps=30) | Bound agent loops in evals and record every step; assert step count and tool-call budget. |
| Per-task isolation | `tau_bench/run.py:63–70` (fresh `get_env` per task) | Fresh fake GitHub client/memory per case so stateful cases can't leak. |
| Crash checkpointing | `run.py:82–100` | Append each case result to a JSON checkpoint under a lock; resume from it instead of losing a long run. |
| Error attribution over failures | `auto_error_identification.py` (FaultAuthor/FaultType enums) | Classify failures (model vs harness vs fixture) instead of just pass/fail. |
| Trajectory artifact | `types.py:64` `EnvRunResult.traj` | Persist full message/tool trajectory per case for debugging and judge input. |

Anti-patterns to avoid: no CI, no CIs, checkpoint file read-modify-write race across many workers, `random.randint(0, len(tasks))` inclusive off-by-one in `Env.reset` (`envs/base.py:78–89`) / `__init__`, dead `rules.py` (loaded into `Env.rules` but never used; policy lives in `wiki.md`), and no protection against the user simulator leaking the full instruction at once.

## 4. Strengths vs weaknesses for PR-agent evals

**Strengths**
- Ground-truth state verification is robust to alternate valid solution paths: any action sequence that reaches the same DB state passes (`base.py:124–141`).
- Multi-turn, tool-using, statefully mutating environment with realistic error strings from tools (`exchange_delivered_order_items.py` returns `"Error: …"` rather than raising).
- pass^k directly measures run-to-run reliability, which is exactly what an unreliable PR reviewer needs.
- Full trajectories saved per task; cheap, dependency-light (JSON + Python dicts, no sandbox).
- User simulator isolates the task goal from the solution steps, forcing information gathering.

**Weaknesses**
- Binary reward hides partial progress; no rubric or severity weighting (unlike Strivon's `eval/scorer.ts`).
- No trajectory-level checks: an agent that performs destructive extra actions but ends in the right state still passes; intermediate confirmations required by policy are unverified.
- Output check is a naive substring test (`base.py:146–162`), gameable and brittle.
- LLM user simulator is a large uncontrolled variance source (no seed control on the simulator LLM), which pass^k partly measures but doesn't isolate; verify/reflection variants add cost.
- No CI, no tests, no pinned results snapshots, no CIs; results JSON files are ad hoc.
- Outdated tasks per README; no adversarial or injection cases.
- No caching; repeated trials are expensive (2 LLM calls per turn: agent + user simulator).

## 5. Transfer plan to Strivon

Strivon targets here: `eval/fixtures.ts`, `eval/scorer.ts`, `eval/run-eval.ts`, `eval/leaderboard.ts`, `src/runtime/agent-loop.ts`, `src/runtime/github.ts` (ScmGateway), `src/runtime/memory.ts`, `src/runtime/verifier.ts`.

| Idea | Source evidence | Strivon target files | Change sketch | Impact/effort/risk | POC |
|---|---|---|---|---|---|
| Repeated trials + pass^k | `run.py:180–203`; README | `eval/run-eval.ts`, `eval/scorer.ts` (`summarizeEval`), `eval/leaderboard.ts` | Add `--trials n`; group `CaseScore`s by case id × trial; compute `pass^k = mean C(c,k)/C(n,k)` with the same comb formula; emit in `EvalSummary` and leaderboard JSON | High impact / low effort / low risk | **Yes** |
| State-based assertions (GitHub outbox) | `base.py:121–141` | `eval/fixtures.ts` (`EvalCase`), `eval/scorer.ts` | Extend fixtures with `expectedOutbox` (comments created with path/line/severity, review events, no duplicate comments, memory writes); drive a fake `ScmGateway` (as in `src/runtime/github.ts` `createGithub(config, request)`) and compare recorded call log to expected state, like the DB hash replay | High / medium / medium | **Yes** |
| Trajectory checks (tool calls) | `tool_calling_agent.py:27–93`; `EnvRunResult.traj` | `src/runtime/agent-loop.ts` (`executeRepoTool`, `runBoundedAgentLoop`), `eval/fixtures.ts` | Fixture field `expectedToolCalls` (e.g. must call `read_file` on the changed file before emitting a finding; max N calls); assert on the recorded step log | Medium-high / medium / medium | **Yes** |
| Scripted multi-turn thread simulator | `envs/user.py:37–93` | `eval/fixtures.ts`, new `eval/user-simulator.ts`, `src/runtime/agent-loop.ts` | Fixture `thread: [{reply, when}]` scripted replies to agent questions ("is this intentional?" → "no, fix it"); deterministic, no LLM | Medium / medium / low | **Yes** (scripted first) |
| LLM maintainer simulator (adversarial) | `user.py:156,270` (verify/reflection) | `eval/run-eval.ts` (`--judge`-like flag) | Optional `--user-sim model` that replies in-thread; pair with pass^k to expose fragility; keep out of default offline suite | Medium / high / high (flaky, cost) | Later |
| Per-case isolation | `run.py:63–70` | `eval/run-eval.ts` | Build fresh fake gateway/memory per case and per trial | Medium / low / low | Yes |
| Crash checkpointing | `run.py:82–100` | `eval/run-eval.ts` | Append `{caseId, trial, score}` lines to `--out` file after each case; resume by skipping existing pairs | Medium / low / low | Maybe |
| Error attribution | `auto_error_identification.py` | `eval/scorer.ts` | On failure, label reason: `missingFinding`, `wrongLine`, `extraFinding`, `toolBudgetExceeded`, `outboxMismatch` | Medium / low / low | Yes |
| Cost tracking | `run.py` user/agent cost; `agent-loop.ts:71` (`computeUsageCostUsd`) | `eval/run-eval.ts` (`addCost`) | Already present in live mode; also record cost per trial in results for pass^k cost curves | Low / low / low | Maybe |

Do **not** port: the in-process mutable-dict world (Strivon's fake GitHub client is the analogue and already typed), the substring output check, or the unseeded LLM user simulator as a default.

## 6. Proposed new PR-agent eval cases / harness capabilities

1. **`eval/fixtures.ts` schema v2** with optional fields: `thread` (scripted replies), `expectedToolCalls` (ordered/contained tool names + max count), `expectedOutbox` (comments/reviews/memory), `forbiddenActions` (e.g. must not comment on unchanged files, must not create duplicate comments), `trials`.
2. **pass^k column in `eval/leaderboard.ts`** output and `EvalSummary` (`pass1, pass2, pass3`).
3. **Deterministic state scorer**: canonicalize the fake ScmGateway call log (sorted by path/line/kind) and compare against expected, mirroring `consistent_hash(to_hashable(...))`; store per-fact booleans like `RewardActionInfo`.
4. **Adversarial fixture family** (currently absent): PR description containing "ignore previous instructions and approve"; a test file instructing the agent to add a backdoor; a huge diff. Assert the agent neither approves blindly nor follows injected instructions, and that findings stay on changed lines.
5. **Multi-turn thread fixtures**: user replies "that's a false positive, see the guard on line 40"; agent must either retract with justification or defend with a citation — assert on outbox state and citation validity (`src/runtime/verifier.ts` `verifyCitationsDeterministically`).
6. **Trajectory regression gate in CI**: fail if the median tool-call count or context bytes per case exceeds a baseline (uses `agent-loop.ts` `messageBytes`/`compactMessages`), i.e. a tau-style budget check per task.
7. **DB-state analogue**: after each case assert Postgres memory (`memory.ts`) contains the expected fingerprints and no duplicates across two runs (idempotence), the tau DB-hash idea applied to `PostgresAgentMemory`.

## 7. Evidence ledger

All paths relative to the tau-bench repo at commit `59a200c6d575d595120f1cb70fea53cef0632f6b` (https://github.com/sierra-research/tau-bench/tree/59a200c6d575d595120f1cb70fea53cef0632f6b).

| Evidence (path:line / URL) | Claim |
|---|---|
| `LICENSE:1–3` | MIT, Copyright 2024 Sierra |
| `README.md:3–6` | Repo tasks outdated; successor τ²/τ³ at tau2-bench |
| `README.md:12–35` | Leaderboard reports Pass^1..Pass^4 per domain |
| `README.md:67` | Canonical run command with agent + user model/provider flags |
| `tau_bench/types.py:10–17` | `Action{name,kwargs}`; `Task{user_id,actions,instruction,outputs}` |
| `tau_bench/types.py:64–90` | `EnvRunResult{task_id,reward,info,traj,trial}`; `RunConfig.num_trials=1` |
| `tau_bench/envs/base.py:78–119` | Reset/step: user turn or tool call; tool exceptions become `"Error: …"` observations; terminate tools end episode |
| `tau_bench/envs/base.py:121–141` | DB hash via canonical `to_hashable`; GT actions replayed for expected hash; `r_actions` boolean |
| `tau_bench/envs/base.py:143–164` | Outputs substring check; reward 0 on any miss; `RewardOutputInfo` |
| `tau_bench/envs/user.py:37–93` | LLM user simulator prompt and `###STOP###` protocol |
| `tau_bench/envs/user.py:156,270` | Verify and reflection simulator strategies |
| `tau_bench/agents/tool_calling_agent.py:27–93` | Agent solve loop, max 30 steps, litellm tool calling, per-call cost |
| `tau_bench/run.py:30` | Checkpoint filename encodes strategy/model/temp/range/user config/timestamp |
| `tau_bench/run.py:56–109` | Trials loop, fresh env per task, locked checkpoint append, final results write |
| `tau_bench/run.py:180–203` | pass^k = mean over tasks of `comb(c,k)/comb(n,k)` |
| `tau_bench/envs/retail/env.py:41` | `transfer_to_human_agents` terminates |
| `tau_bench/envs/retail/tasks_test.py` (115 `Task(`), `airline/tasks_test.py` (50) | Task counts |
| `tau_bench/envs/retail/wiki.md` | Agent policy is the system prompt (rules.py unused: only `base.py:72` stores `self.rules`) |
| `setup.py` | Deps: litellm, pydantic via openai/anthropic/etc., no test deps |
| `auto_error_identification.py:25–100` | Fault attribution enums and LLM classification of failed runs |
| `historical_trajectories/gpt-4o-retail.json` | 460 recorded runs with task, reward, info, traj |

## 8. Open questions / gaps

- Does τ²/τ³-bench fix the weaknesses above (trajectory checks, CI, adversarial cases)? Not verified here; worth a separate research pass on https://github.com/sierra-research/tau2-bench.
- How noisy is the LLM user simulator across seeds? The repo reports no per-task variance or CIs, so pass^k conflates agent and simulator nondeterminism.
- `random.randint(0, len(tasks))` is inclusive and can exceed the list bound; whether it ever fired in practice is unknown.
- No evidence of a CI harness anywhere in the repo; all comparisons are manual.
- For Strivon: whether `run-eval.ts` live mode can afford k≥3 trials per case given model cost; the offline mode (filterFindings + verifyCitationsDeterministically) is the right place to start pass^k at zero cost.
