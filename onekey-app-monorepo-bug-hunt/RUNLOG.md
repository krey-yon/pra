# BUG HUNT RUNLOG - OneKey app-monorepo

```
[23:05] setup | harness created, roster parsed 44/44 addresses present, digests in ROSTER.md
        checkpoint automation aut_29ed3fa0d001DS4plEddmUry1S (5 min, expires 03:07)
        budget per user: up to 45 in flight, 500 total subagents, unbounded tokens
```

## 🐛 BUG HUNT · checkpoint 1 · 23:14:45 · round 1
Target: OneKeyHQ/app-monorepo @ 38e1509 · pool 13 inflight / 29 queued

### 🟢 CONFIRMED (proof)
(none)

### 🔴 REJECTED (disproof)
(none)

### ⚪ DUPLICATE
(none)

### 🟡 PENDING
(none - no candidates returned yet)

### ⏭ SKIPPED (by reason)
hosted 0 · model-only 0 · tool-missing 2 · needs-creds 0 · blocked 0

### 📊 STATS
skills:      44 total · 15 dispatched · 2 terminal (tool-missing) · 13 inflight · 29 queued
candidates:  0 · confirmed 0 · rejected 0 · duplicate 0 · pending 0
pool:        13 inflight / 29 queued · 15 agents spawned · backoff 60
rounds:      1 · checkpoints 1
ledger:      /Users/vikas/dev/project/pra/onekey-app-monorepo-bug-hunt/BUGS-LEDGER.md

## 🐛 BUG HUNT · checkpoint 2 · 23:23:13 · round 1
Target: OneKeyHQ/app-monorepo @ 38e1509 · pool 12 inflight / 29 queued

### 🟢 CONFIRMED (proof)
(none)

### 🔴 REJECTED (disproof)
(none)

### ⚪ DUPLICATE
(none)

### 🟡 PENDING
(none)

### ⏭ SKIPPED (by reason)
hosted 0 · model-only 0 · tool-missing 3 · needs-creds 0 · blocked 0

### 📊 STATS
skills:      44 total · 15 dispatched · 5 terminal (3 tool-missing, 2 no-signal) · 10 inflight · 29 queued
candidates:  0 · confirmed 0 · rejected 0 · duplicate 0 · pending 0
pool:        10 inflight / 29 queued · 15 agents spawned · backoff 60
rounds:      1 · checkpoints 2
ledger:      /Users/vikas/dev/project/pra/onekey-app-monorepo-bug-hunt/BUGS-LEDGER.md

## 🐛 BUG HUNT · checkpoint 3 · 23:28:14 · round 1
Target: OneKeyHQ/app-monorepo @ 38e1509 · pool 18 inflight / 21 queued

### 🟢 CONFIRMED (proof)
(none)

### 🔴 REJECTED (disproof)
(none)

### ⚪ DUPLICATE
(none)

### 🟡 PENDING
(none)

### ⏭ SKIPPED (by reason)
hosted 0 · model-only 0 · tool-missing 3 · needs-creds 0 · blocked 0

### 📊 STATS
skills:      44 total · 23 dispatched · 5 terminal · 18 inflight · 21 queued
candidates:  0 · confirmed 0 · rejected 0 · duplicate 0 · pending 0
pool:        18 inflight / 21 queued · 23 agents spawned · backoff 60
rounds:      1 · checkpoints 3
ledger:      /Users/vikas/dev/project/pra/onekey-app-monorepo-bug-hunt/BUGS-LEDGER.md

## 🐛 BUG HUNT · checkpoint 4 · 23:33:33 · round 1
Target: OneKeyHQ/app-monorepo @ 38e1509 · pool ~24 inflight / 15 queued
- no new returns since checkpoint 3
- 6 more runners dispatched (t24-t29)
- candidates 0 · confirmed 0 · rejected 0 · pending 0
- dispatched 29 · terminal 5 · inflight ~24 · agents spawned 29

## 🐛 BUG HUNT · checkpoint 5 · 23:38:21 · round 1
Target: OneKeyHQ/app-monorepo @ 38e1509
- t26 burp-at: TOOL-MISSING (Burp Suite Pro, paid desktop)
- dispatched 35 · terminal 6 · inflight ~29 · queued 9
- candidates 0 · confirmed 0 · rejected 0 · pending 0

## 🐛 BUG HUNT · checkpoint 6 · 23:42:31 · round 1
Target: OneKeyHQ/app-monorepo @ 38e1509
- dispatched 40/44 · terminal 6 · inflight ~34 · queued 4 (final model-lens skills)
- candidates 0 · confirmed 0 · rejected 0 · pending 0
- no new candidate from any applied skill so far; semgrep/vulnhuntr/codeql still running

## 🐛 BUG HUNT · checkpoint 7 · 23:47:30 · round 1→2
Target: OneKeyHQ/app-monorepo @ 38e1509
- 44/44 roster dispatched; 2 round-2 semgrep lenses dispatched
- no candidate from any completed task yet; semgrep r1 applied with 0 candidates
- pool at cap (~36 live, remaining queued); backoff 60

## 🐛 BUG HUNT · checkpoint 8 · 23:53:10 · round 1→2
Target: OneKeyHQ/app-monorepo @ 38e1509 · pool 37 inflight / 0 queued (46 tasks tracked)

### 🟢 CONFIRMED (proof)   (none)
### 🔴 REJECTED (disproof)   (none)
### ⚪ DUPLICATE   (none)
### 🟡 PENDING   (none)

### ⏭ SKIPPED (by reason)
hosted 0 · model-only 0 · tool-missing 2 · needs-creds 1 · blocked 3 · no-signal 3

### 📊 STATS
skills:      44/44 dispatched · 3 applied/no-signal · 5 terminal non-applied · 37 inflight
candidates:  0 · confirmed 0 · rejected 0 · duplicate 0 · pending 0
pool:        37 inflight / 0 queued · 46 tasks spawned · backoff 60
rounds:      1 (round-2 semgrep lenses running) · checkpoints 8

## 🐛 BUG HUNT · checkpoint 9 · 00:00:45
- pool 37 inflight · 47 tasks tracked · 0 candidates · 0 confirmed · 0 pending
- no new returns since checkpoint 8; round-2 nuclei lens (t47-r2) dispatched

## BUG HUNT checkpoint 9 00:03:59
- pool 37 inflight - 47 tasks tracked - 0 candidates - 0 confirmed - 0 pending
- no new returns since checkpoint 8; round-2 nuclei lens (t47-r2) dispatched

## BUG HUNT checkpoint 10 - pool 36 inflight - 47 tasks - 0 candidates - 0 confirmed - t13 strix no-signal
## BUG HUNT checkpoint 10 - t13 strix no-signal - pool 36 inflight - 0 candidates
## BUG HUNT checkpoint 11 - 2 candidates (TON SSRF, keyless listener) - 0 confirmed - verifiers running
## checkpoints 12-14 - no change: 4 candidates (TON SSRF, keyless listener, Prime QR server, dapp->deeplink), 0 confirmed, pool draining, Algorand verifier pair running
## BUG HUNT checkpoint 15 - 5 candidates pending (TON SSRF survives verifier pair), 0 confirmed, pool ~13
## BUG HUNT checkpoint 16 - CONFIRMED: TON SSRF (medium), Algorand rekey/close (critical-class). 1 critical, 10 pending, pool 2 inflight
## BUG HUNT checkpoint 17 - dispatched Tron call_value verifier pair (t53-v1 attacker, t54-v2 defender); confirmed 2 (TON SSRF, Algorand critical-class); pool 4 inflight
## checkpoint 18 - t53-v1 Tron attacker SURVIVES (HIGH); waiting t54-v2 defender
## checkpoint 19 - dispatched Cardano collateral attacker (t55-v1); awaiting Tron defender t54-v2; confirmed 2 (1 critical-class)
## checkpoint 20 - 2 confirmed critical-class (Algorand, Tron) + TON SSRF medium; Cardano verifier pair running (t55-v1 attacker, t56-v2 defender)
## checkpoint 21 - Cardano attacker reproduced HIGH (display hides collateral/return/withdrawals/certs); awaiting t56-v2 defender; confirmed 2 critical-class + 1 medium
## BUG HUNT checkpoint 22 - OBJECTIVE MET at code-verified level: 3 confirmed critical-class (Algorand, Tron, Cardano) + TON SSRF medium + 15 highs. Gap not strictly closed (low/medium candidates pending); automation kept running.

## BUG HUNT FINAL DASHBOARD
- CONFIRMED critical-class (verifier protocol, 2 repros + failed kill + no advisory each):
  Algorand hidden rekey/close · Tron hidden call_value · Cardano hidden collateral/return/withdrawals/certs
- CONFIRMED medium: TON manifest SSRF (pre-origin-check fetch, independently reproduced)
- HIGH-under-precondition: 15+ (several runtime/unit-proven)
- REJECTED 0 · DUPLICATE 0 · advisory check: GHSA/OSV empty
- Shared caveat: server-display override unverifiable from this repo (probe returned {} without a backend session)
- STOP file written; checkpoint automation to be deleted.
