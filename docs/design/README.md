# Strivon admin design

Operator console for the self-hosted Strivon PR agent. Visual language matches [strivon.dev](https://strivon.dev) / `site/`.

Current implementation and remaining gates: [readiness](../readiness.md). The console now reuses the landing page brand, ships all six main navigation surfaces, and provides the provider grid/key drawer. Settings adds Domains in response to the latest requirements.

## Open the wireframes

File: [`strivon-admin.excalidraw`](./strivon-admin.excalidraw)

1. Open [excalidraw.com](https://excalidraw.com)
2. Menu → Open → pick this file  
   or drag `strivon-admin.excalidraw` onto the canvas

Absolute path:

```
/Users/vikas/dev/project/pra/docs/design/strivon-admin.excalidraw
```

## Frames

| # | Frame | Intent |
|---|-------|--------|
| 01 | Dashboard KPIs | PR health strip, charts, recent reviews table |
| 02 | Pull requests | Filterable PR table (status, findings, check, latency) |
| 03 | Findings | Severity filter + GitHub deep links |
| 04 | Repos | Installations, pause/resume |
| 05 | Activity | Operator event feed |
| 06 | Models & keys | Hermes-style provider grid + key drawer + Test |
| 07 | GitHub credentials | App ID, PEM, webhook secret, webhook URL |
| 08 | Onboarding | Coolify-style first-run: Admin → GitHub → Keys → Done |
| 09 | IA / sitemap | Install flow into console nav |

## End-user screens (all UI)

File: [`strivon-end-user-screens.excalidraw`](./strivon-end-user-screens.excalidraw)

Regenerate: `node docs/design/_gen-end-user-screens.mjs`

Every surface operators and PR authors see — onboarding, admin console, GitHub comments/checks, plus HOLD/CUT honesty frames.

| # | Frame |
|---|-------|
| 00 | Journey map |
| 01 | Terminal install (prints URL) |
| 02 | Create admin |
| 03–06 | Wizard: GitHub → Keys → Primary model → Done |
| 08–11 | Console: Dashboard · PRs · Settings GitHub · Settings Keys |
| 12–15 | GitHub: review+inline · check · /describe · /ask |
| 16–17 | Fork hold · Partial huge-PR note |
| 18 | Happy-path strip |
| 19 | Future HOLD gallery |
| 20–21 | /help cheat sheet · CUT absences |

Absolute path:

```
/Users/vikas/dev/project/pra/docs/design/strivon-end-user-screens.excalidraw
```

## Architecture roadmap (HLD / LLD)

File: [`strivon-architecture-roadmap.excalidraw`](./strivon-architecture-roadmap.excalidraw)

Regenerate: `node docs/design/_gen-architecture-roadmap.mjs` (reads `output/execution-plans/_pipeline/60-arch-compact.json`).

Open on [excalidraw.com](https://excalidraw.com) (drag the file). Frames are large — zoom out, then jump frame-by-frame.

| # | Frame | Kind | Intent |
|---|-------|------|--------|
| 00 | Legend & how to read | Meta | GO / HOLD / CUT colors + reading order |
| 01 | Current architecture (as-is) | **HLD** | Layered honest dead path: 202 DROP, idle worker, Maps, marketed lies |
| 02 | Final target architecture | **HLD** | 5 bands: operator → intake → work → intelligence → persistence; HOLD dashed; CUT boxed |
| 03 | New onboarding | **UX** | Six big screens: terminal → admin → GitHub → keys → done → dashboard |
| 04 | Webhook → queue → worker | **LLD** | Sequence across GitHub / web / Postgres / worker |
| 05 | Review / describe / ask | **LLD** | 1-specialist path, fence, publish, CLI, smoke |
| 06 | Admin console & config | **LLD** | Shell wireframe + FEATURE_* / toml / purity |
| 07 | Trust & honesty | **LLD** | Fork hold, fence, leases, redact, site truth |
| 08 | 60 items by layer | Roadmap | Swimlanes A–G with readable cards (not a tiny grid) |

## Design brief

```
Direction: Warm paper / copper editorial console (strivon.dev → product)
Density:   Comfortable shell; compact data tables
Surface:   #f8f6f1 bg, white panels, #e3dbce lines, copper wash for empty states
Type:      Geist Sans UI; Geist Mono for KPIs, IDs, keys, timestamps
Motion:    rise/panel-in; 300ms in / 200ms out; no bounce
Do:        Reuse site @theme tokens; owl in chrome; status color pairs
Don't:     Dark mode, purple SaaS, multi-accent, card soup, generic icon-only look
```

## Tokens (from `site/src/app/globals.css`)

| Role | Hex |
|------|-----|
| Page bg | `#f8f6f1` |
| Surface | `#ffffff` |
| Line | `#e3dbce` |
| Text | `#26231e` |
| Secondary / tertiary | `#554e43` / `#766d60` |
| Accent copper | `#bc4724` |
| Success / danger / warning | `#1a7f37` / `#c9262f` / `#9a6700` |

## Nav v1

Dashboard · Pull requests · Findings · Repos · Activity · Settings (GitHub | Models & keys | Instance)

## Dashboard KPIs

| KPI | Future source |
|-----|----------------|
| PRs reviewed 24h/7d | Review-completed events |
| Findings by severity | Published findings / GitHub |
| Check pass/fail/docs-skip | Check-run outcomes |
| Median review latency | Enqueue → summary timestamp |
| Queue depth / workers | `pg-boss` + `workerHealth` |
| Command mix | `/review` `/ask` `/describe` `/triage` `/verify` |
| Est. cost | Only after usage metering |

v1 UI can ship with **mock metrics** shaped like a future metrics API. Durable analytics are a later phase.

## UX references

- **Coolify:** install prints URL → first admin → credentials → dashboard
- **Hermes:** multi-provider keys, mask secrets, test connection, custom OpenAI-compatible endpoint

## Out of scope for this design pack

- Production auth/encryption implementation
- Full Hermes provider catalog
- Dark mode
- Marketing landing rewrite
- Live KPIs without a metrics store
