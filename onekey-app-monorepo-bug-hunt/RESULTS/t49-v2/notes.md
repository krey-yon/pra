# t49-v2 · kill-attempt notes · TON manifestUrl SSRF

Target: OneKey app-monorepo @ 38e1509 (`onekey-app-monorepo-verify/src`, read-only)
Candidate t07-r1: SSRF in `ProviderApiTon.connect` - page-supplied `manifestUrl` fetched before origin validation.
STOP file: absent at start.

## Verdict: SURVIVES (no neutralizer found)

## 1) Upstream validator for manifestUrl? NONE
- `packages/kit-bg/src/providers/ProviderApiTon.ts:164-177` - `manifestUrl` is only checked for presence/string/non-empty. No URL parse, scheme, host or origin check before use.
- `ProviderApiTon.ts:179` - `const manifest = await fetch(connectRequest.manifestUrl).then(...)`. The origin comparison runs only at `:199-213`, i.e. AFTER the request was sent.
- Injected provider passes it straight through: `node_modules/@onekeyfe/onekey-ton-provider/dist/OnekeyTonProvider.js:165-190` - `_connect` calls `_callBridge({method:'connect', params:[protocolVersion, message]})` with the raw `ConnectRequest`; no manifestUrl validation. `connect()` at `:272-280` only wraps try/catch.
- No @tonconnect SDK validator in the path: only `node_modules/@tonconnect/protocol` is installed (type defs: `ConnectRequest` imported at `OnekeyTonProvider.d.ts:3`); the app itself never parses/validates the manifest URL before the provider.
- Repo test documents the behavior: `packages/kit-bg/src/providers/ProviderApiTon.test.ts:76-95` ("still validates the manifest origin for an explicit connect request") mocks fetch, asserts `fetchMock` was called with `https://dapp.example/manifest.json` and only then rejects with `code: 3`. The test itself proves fetch-before-validation.

## 2) Platforms, host permissions, CORS
The request being SENT is the SSRF side effect; CORS only limits reading.
- Scope is enabled for dApps: `packages/shared/src/background/backgroundUtils.ts:304` (`'ton': [IMPL_TON]`), `:331` (`IInjectedProviderNames.ton` in `ENABLED_DAPP_SCOPE`).
- Provider registered: `packages/kit-bg/src/providers/backgroundProviders.ts:39`.
- Injected surface exposes `window.onekeyTonWallet`/`window.openmask.tonconnect`/`$onekey.tonconnect` (injected extension/desktop/native bundles, e.g. `cross-inpage-provider-injected/dist/injected/injectedDesktop.js`).
- Extension manifest: `apps/ext/src/manifest/chrome_v3.js:137` `host_permissions: KEYLESS_WEB_TAB_URL_PATTERNS` (specific OneKey keyless URLs, `packages/shared/src/keylessWallet/keylessWebTabUrlPatternsConstants.ts:3`); `:140` `optional_host_permissions: ['http://*/*','https://*/*']`. Without a granted host permission the MV3 service-worker fetch is CORS-limited for reading, but a simple GET is still dispatched. With the optional permission granted (or for OneKey domains), the response is readable in full.
- CSP does not block it: `apps/ext/src/manifest/common.js:13-21` sets only script-src/object-src; no connect-src restriction.
- Desktop/web: kit-bg runs in the renderer (`src/AGENTS.md` Runtime section: desktop/web run main+bg in one JS runtime); fetch is sent, CORS may hide the body.
- Mobile: kit-bg runs in the React Native runtime; RN fetch has no CORS - full response readable.
- Nothing in the provider dispatch enforces an origin allowlist: `packages/kit-bg/src/apis/BackgroundApiBase.ts:1042-1074` (only `$private` scope gets `isProviderApiPrivateOriginDenied`), `packages/kit-bg/src/providers/ProviderApiBase.ts:47-70` (only requires `payload.origin`).

## 3) Response influence beyond origin comparison - error oracle
`TonResponseError` (`ProviderApiTon.ts:45-49`): `BadRequest: 1`, `InvalidManifestUrl: 2`, `ContentManifest: 3`.
- `res.status !== 200` -> code 2, `'App manifest not found'` (`:181-186`). Proves status was readable and non-200.
- manifest missing `name`/`url` -> code 3, `'App manifest content error'` (`:192-197`).
- `manifest.url` unparsable or host != page origin host -> code 3 (`:199-213`).
- fetch rejection (host unreachable, connection refused, CORS-blocked, non-HTTP scheme) propagates a raw TypeError; injected provider maps only 4001/2/3 and otherwise returns `CONNECT_EVENT_ERROR_CODES.UNKNOWN_ERROR` (`OnekeyTonProvider.js:185-212`).
=> dApp can distinguish: unreachable/blocked vs reachable-non-200 vs reachable-200-with-JSON-manifest. Where reading is allowed (mobile always; extension with host permission), this is a scan oracle over internal hosts/ports plus a blind GET SSRF everywhere else.

## 4) Pre-fetch origin check in caller path? NONE
- `request.origin` is consumed only at `ProviderApiTon.ts:200` (`new URL(request.origin ?? '')`) after the fetch.
- `BackgroundApiBase.ts:1042-1074` and `ProviderApiBase.ts:47-70` perform no manifestUrl/origin binding check.
- `ServiceDApp` is only reached at `ProviderApiTon.ts:215-221`, after the fetch.

## Neutralizer hypotheses tested and rejected
1. SDK/provider validation upstream - rejected (no validator; injected provider forwards raw).
2. CORS neutralizes it - rejected: request is still sent; mobile has no CORS; extension reads fully with host permission.
3. Only an origin-comparison error - rejected: distinct error codes 2 vs 3 vs UNKNOWN form an oracle; body JSON is parsed.
4. Pre-fetch origin check - rejected (origin check is post-fetch).
5. Global fetch allowlist - rejected: `packages/shared/src/request/fetchInterceptor.ts` wraps fetch for logging only; no isolated policy is passed in the global case (`createFetchInterceptor.ts:104-122` policy path is only used when `isolatedPolicy` is supplied; non-OneKey URLs just skip OneKey headers, `:140-165`).
