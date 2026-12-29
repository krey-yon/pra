# TARGET

| Field | Value | Source |
|---|---|---|
| Source tree | `src/` (git clone, blob-filtered) | https://github.com/OneKeyHQ/app-monorepo |
| TARGET_COMMIT | `38e150996cd39a6fb8c6ea8970cf9db42cc152e2` (master HEAD, 2026-12-22) | `git log -1`; latest tag v6.8.0 is 401 commits behind |
| PRODUCT | `@onekeyhq/app-monorepo` v1.0.0 (apps: desktop `@onekeyhq/desktop`, ext, mobile, web; Electron 44.12.0) | root `package.json`, `apps/*/package.json` |
| DEPLOY_RECIPE | None at repo root (no Dockerfile / docker-compose). Run from source per README (`yarn install`, `yarn app:web` / `app:desktop` / `app:ext`). | `ls`, root `package.json` scripts |
| DOCS_BASE | `docs/`, `AGENTS.md`, `CLAUDE.md`, README | repo |
| SECURITY_POLICY | `SECURITY.md`: BugRap program (bugrap.io/bounties/OneKey); submissions must target `master`; no public disclosure before coordination | `SECURITY.md` |
| TRUST_BOUNDARY | Malicious web content processed by the wallet (dApp page / sandboxed iframe / webview), crafted deep links, QR payloads, and third-party data. Ordinary local app user without root/jailbreak. Wallet secrets must not leak and user confirmations must reflect what is signed. | `SECURITY.md` threat model + app permission model |
| HARNESS_DIR | `/Users/vikas/dev/project/pra/onekey-app-monorepo-verify/` | workspace |

## Assumptions

- Runtime deployment of a React Native/Electron/extension wallet is not reproducible in this headless session; findings are capped at `CODE-VERIFIED` unless a runtime repro is feasible.
- Bounty scope per SECURITY.md is the APP monorepo (desktop/mobile/ext/web). Server-side *.onekey.so services are out of this repo.

## Source identity

- Commit: `38e150996cd39a6fb8c6ea8970cf9db42cc152e2`
- File count: 18263 tracked files
