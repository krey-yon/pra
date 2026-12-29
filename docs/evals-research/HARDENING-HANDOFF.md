# Strivon evaluation hardening handoff

Local main started at 65b697c. The offline evaluation hardening (`eval/outages.test.ts`,
`eval/exposure.test.ts`, baseline v2, strict metric validation, canary scanning, and lint fixes)
has landed on `main` (`d310405`). No paid model calls or external publishing occurred.

## Completed offline

1. Invalid or incomplete generations are unscored errors. The full six-clean-case
   outage reproduction checks exit 1, six errors and no successful baseline verdict.
2. Baseline v2 covers selected cases in both corpora and run settings. Strict metric
   validation rejects missing and extra metrics. The updated fixture versions and
   impact terms required new hashes. All five baseline scores stayed unchanged.
3. Strict and heuristic paths require diff anchors and impact evidence. Tests exercise
   denials, positive controls and an off-hunk candidate. These remain lexical heuristics.
4. Canary scanning covers summaries and findings including annotations. Mocked
   production review turns verify payload delivery, including an AGENTS.md tool read.
   The live runner checks for the payload in the repository read result. It does not
   capture the provider request on each live run.
5. Reports include every epoch, tool calls, checks, scores, heuristic verdicts,
   merge signals and coverage. Bootstrap sampling groups epochs by case. Invalid
   reports contain partial metrics and must be excluded using valid.

## Verification

Run from the project root with the installed dependencies and Node 26.

```sh
node_modules/.bin/tsc --ignoreConfig --noEmit --strict --skipLibCheck --target es2024 --module nodenext --allowImportingTsExtensions --types node eval/*.ts
npx vitest run eval/
npm run eval:gate -- --quiet
node eval/run-eval.ts --judge --epochs=3 --seed=7 --json=/tmp/pra-epochs.json --quiet
git diff --check eval
```

## Continue in order

1. Have a fresh reviewer try bypasses using unsupported claims, negated impact,
   partial reads and malformed annotations. The Luna review returned no substantiated
   independent verdict. Do not treat this work as an independent sign-off.
2. Add independent positive and negative labels and evidence spans for each claim.
   Separate required bug detection from preserved behavior and test spoofs.
   The existing 20 calibration examples are author-written. No independent labels
   were available in the fixture set.
3. Extend trajectory and mocked publishing assertions. Two required tool checks
   still skip offline. Reports retain structured outputs, not raw provider traffic.
4. Keep sandbox execution disabled until an isolated, network-disabled runner can
   validate both failing-before and passing-after tests against pinned revisions.
5. Agree on a budget and model before any paid benchmark. Validate the judge against
   independent labels before using its results for acceptance.
