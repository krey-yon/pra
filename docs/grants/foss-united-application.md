# FOSS United Grant Application — Strivon

Portal: https://fossunited.org/grants/apply/new

## Quick Metadata

- **Applicant:** Vikas Kumar (`individual`, `owner`)
- **Email:** `kushwaha.k.vikas@gmail.com`
- **Profile / Webpage:** https://github.com/krey-yon
- **Project:** Strivon (https://strivon.dev)
- **Repository:** https://github.com/krey-yon/pra
- **License:** ISC (`spdx:ISC`)
- **Requested Amount:** ₹96,000 (`INR`, one-time)
- **Commitment & Duration:** 3 months part-time (~8 hours/week)
- **Manifest Raw URL (once pushed):** `https://raw.githubusercontent.com/krey-yon/pra/main/funding.json`

## Application Narrative (Copy-Paste)

I maintain [Strivon](https://github.com/krey-yon/pra), an ISC-licensed, self-hosted GitHub pull request reviewer. It’s for small open-source teams that want help reviewing changes without handing the review workflow to a hosted service. Maintainers run it on their own infrastructure, choose their model provider, and can check each inline finding against the code it points to.

I’m requesting ₹96,000 as a one-time stipend for three months of part-time maintenance, at roughly eight hours per week. This covers maintainer time (plus modest test-VPS and eval API costs, with no separate infrastructure ask). Strivon already runs and has a 20-case benchmark in [`eval/`](https://github.com/krey-yon/pra/tree/main/eval). The grant would fund the work between having a working tool and making it straightforward for someone else to install it, evaluate its reviews, and decide if it helps their team.

## Milestones

1. **Month 1:** Set up Strivon from scratch on a clean machine, run a first PR review, and verify an upgrade keeps settings and review history. Fix the failures and add smoke tests for both paths.
2. **Month 2:** Ask two independent maintainers to try it on public PRs. For trials that go ahead, record which comments led to a change, which wasted time, and what Strivon missed. Add cases from that feedback to the existing benchmark.
3. **Month 3:** Fix the most useful issues from the trials, ship a tagged release, and publish before-and-after results so maintainers can see what improved and what still needs a human review.

## Pre-Submission Checklist

- [ ] Review `funding.json`, `site/public/.well-known/funding-manifest-urls`, and this note.
- [ ] Commit and push `funding.json` (and `site/public/.well-known/funding-manifest-urls`) to `main` so the raw URL is publicly reachable.
- [ ] Validate `funding.json` at https://fundingjson.org/ (or via FOSS United's validator on the application form).
- [ ] *(Recommended)* Publish the existing `v0.1.0` draft release on GitHub (`krey-yon/pra`).
- [ ] Submit at https://fossunited.org/grants/apply/new with `kushwaha.k.vikas@gmail.com` and `https://raw.githubusercontent.com/krey-yon/pra/main/funding.json`.
