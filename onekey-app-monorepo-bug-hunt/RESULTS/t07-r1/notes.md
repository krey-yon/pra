# t07-r1 · hexstrike-ai · lens: injection / SSRF / pass-through (MCP/agent surfaces)

Target: OneKey app-monorepo @ 38e1509 (`onekey-app-monorepo-verify/src`, read-only)

## Skill triage

- hexstrike-ai: MCP server not connected in this session (no hexstrike tools exposed) -> **TOOL-MISSING**.
- Analysis performed with built-in static tools (grep / read / git) instead; no software installed.

## Surface mapping

- No MCP server/agent code exists in the target (`mcp` appears only in a Storybook config).
- Closest "agent"/pass-through surface at this boundary is the injected dApp provider bridge:
  untrusted web content -> `JsBridge` -> `BackgroundApiBase._bridgeReceiveHandler` ->
  `ProviderApi*` methods (`packages/kit-bg/src/apis/BackgroundApiBase.ts:1084-1130`,
  `packages/kit-bg/src/apis/backgroundApiPermissions.ts`).

## Candidate: SSRF via TON Connect manifestUrl (CANDIDATE)

- Sink: `fetch(connectRequest.manifestUrl)` in
  `packages/kit-bg/src/providers/ProviderApiTon.ts:179` (`connect`).
- Source: dApp page-controlled `request.data.params[1].manifestUrl` (only checked to be a
  non-empty string, lines 166-176).
- Missing control: no scheme/host/origin check before the request; `http://` allowed,
  arbitrary host/port, URL credentials, and default redirect-following. The manifest-origin
  check (lines 197-206) compares `manifest.url` host to `request.origin` only AFTER the fetch.
- Reachability: `connect` is a standard `@providerApiMethod()` exposed through the injected
  TON provider (`backgroundProviders.ts:39`, `ProviderApiTon.ts:68`); any page in the dApp
  browser / injected-provider context can call it without prior pairing or user gesture.
  Unit test `ProviderApiTon.test.ts:71-93` confirms fetch is called with the page-supplied URL.
- Impact: wallet background performs arbitrary HTTP(S) GETs to loopback/private/link-local
  hosts and metadata endpoints (blind SSRF; status/parse-error oracle returned to the page,
  redirects can reach targets the initial URL did not name). Native background has no CORS
  restriction; desktop/extension still emit the request.
- Suggested fix: require https, require `manifestUrl` origin == request origin before fetch,
  block private/loopback IP resolution, and do not follow redirects to different origins.

## Notes on hardened adjacent surfaces (no signal)

- WebView overlay URL policy `packages/shared/src/utils/webViewUrlSafety.ts` (localhost/private
  IP, punycode, ports, download extensions; applied at every entry incl. notifications).
- Desktop overlay pre-navigation guard `apps/desktop/app/app.ts:1520-1545`; window-open
  handler `openExternalUrl` (`apps/desktop/app/libs/openExternalUrl.ts`) allows https/mailto only.
- Deeplink dispatcher `packages/kit/src/routes/config/deeplink/index.ts` (length/charset caps,
  allow-listed paths, URL re-parsed and re-origin-checked).
- InpageProviderIframe postMessage validates `event.source` and `event.origin`.
- `$private` method gating: `backgroundApiPermissions.ts` (origin allow-list; risk-whitelist add
  requires a user-confirmed modal; clipboard requires modal).
