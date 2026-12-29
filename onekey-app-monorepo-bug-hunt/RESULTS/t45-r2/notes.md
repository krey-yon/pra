# t45-r2 · semgrep · P3 · lens injection/deserialization/SSRF/prototype-pollution

Target: OneKey app-monorepo @ 38e1509
Checkout: /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src (read-only)
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.
Skill: /Users/vikas/dev/research/bugs/.opencode/skills/semgrep/SKILL.md read in full. semgrep 1.190.0.
STOP file absent at start and before each step (checked repeatedly).
Round 1 (authz lens) context: 31 custom-rule hits, all benign.

## Scope
packages/kit-bg/src, packages/shared/src, packages/core/src, packages/kit/src, apps/desktop/app, apps/ext/src
(~12.7k TS/JS files; node_modules excluded; max-target-bytes 1000000). Round 1 note: 4,582 files scanned in a narrower scope;
this round scanned the whole listed scope for the custom ruleset and the available registry packs.

## Commands (artifacts in this dir)
1. Registry packs: `semgrep --config p/owasp-top-ten --config p/command-injection --config p/sql-injection`
   → registry-hits.json, registry-stderr.log (REGISTRY_EXIT=0).
   - `p/ssrf` (suggested by the task) does NOT exist in the semgrep registry: HTTP 404. Compensated with the custom
     SSRF rule below plus manual review of fetch/axios sinks.
   - `p/prototype-pollution` also 404 (verified with a small scoped run). The owasp pack plus custom rules cover it.
2. Custom injections ruleset (8 rules): injection-rules.yml
   → custom-hits.json, custom-stderr.log (CUSTOM_EXIT=0, 187 hits).
   Rules: message listener; message data without origin check; postMessage wildcard target; openExternal dynamic URL;
   JSON.parse into merge/assign/spread; merge of request data; dynamic code exec; fetch/axios/open with data-derived URL.

## Triage
### Registry packs (3 hits)
- apps/desktop/app/process/Bridge.ts:21 (react-insecure-request): http to 127.0.0.1 local bridge with constant Origin header.
  Round 1 reviewed the same finding: local-only, no attacker input. Not this boundary.
- packages/kit/src/views/ReferFriends/pages/ReferAFriend/hooks/useReferAFriendData.ts:77 (js-open-redirect):
  `globalThis.location.href = url` where `url = uriUtils.buildDeepLinkUrl({path: invite_share, query:{code, utm_source}})`
  from `location.href` params. Destination scheme+path are fixed by buildUrl; query values are encoded, not a
  caller-chosen destination. Not an open redirect. Benign.
- packages/shared/src/utils/cliBotWalletExport/encrypt.ts:70 (gcm-no-tag-length): Node GCM default authTagLength is 16,
  standard. Same finding as round 1 (out of lens). Benign.

### Custom rules (187 hits)
- t45-dynamic-code-exec (~70): every hit is a RegExp `.exec()` match (my `$CP.exec($X)` pattern is broad) or a test/vendor
  file. `rg` for real `eval(` / `new Function(` in app source: only apps/ext/src/entry/injected.js (generated 2MB provider
  bundle, >1MB, out of scope), packages/shared/src/modules3rdParty/stripe-v3/index.js (vendor) and *.test files.
  No app-source dynamic code execution.
- t45-fetch-dynamic-url (13): 9 are `Map.get(...url)` false positives (BookmarkListModal, ServiceDiscovery,
  searchResultRanking, recoveryWindow). Real calls: NetworkDoctor.native.ts:778 `axios.get(probe.url)` (developer-configured
  probes), JsonRPCRequest.ts:88/123 `axios({url: this.url})` (configured RPC endpoint), xhrShimV1/V3 `fetch(this.url)`
  (the dapp page's own XHR shim, page-controlled by design), PagePrimeTransfer.tsx:94 `${result.endpoint}/health`
  (configured transfer server). No attacker-controlled URL reaching a network fetch.
- t45-json-parse-into-merge (5):
  - kit-bg/src/states/jotai/jotaiStorage.ts:59 `merge({}, initialValue, nextValue)` on locally persisted atom values;
    same in jotaiStorageNativeMMKV.native.ts. Source is local app storage, not web/server input.
    Verified lodash 4.18.1 in the repo does NOT pollute for `__proto__` or `constructor.prototype` (node merge test).
  - kit/src/components/TradingView/TradingViewNative/native/TradingViewNativeChart.tsx:1107,1145: JSON.parse of chart
    history from a local RNFS file, spread into runtime state. Local file, not attacker input.
  - remainder: *.test files.
- t45-message-data-without-origin-check (2):
  - core/src/utils/privacyChainWorkerClient.ts: worker-scope onmessage (same-origin app worker created by the app; only
    app code can post to it). No cross-origin sender possible.
  - kit/src/components/WebView/translateInject.js: injected into the page being translated; handles
    `$$ONEKEY_TRANSLATE_COMMAND` / `$$ONEKEY_TRANSLATE_RESPONSE` without checking event.origin. A page script can start/stop
    translation or spoof a response for its own page, but the data never leaves the same page (sendToNative only forwards a
    translate request; no wallet secret/API is exposed) → low-impact feature abuse, not a wallet-boundary compromise.
- t45-message-listener (25): all checked. Real cross-window postMessage handlers are origin/source validated:
  - Discovery/utils/bitrefillUtils.ts: exact `e.origin !== BITREFILL_EMBED_ORIGIN` return.
  - WalletConnectPay DataCollectionView: `event.source.parent === wrapper.contentWindow`, https, isWcPayTrustedHost
    (exact host or dot-prefixed suffix; checked payConstant.ts:85).
  - Market DesktopLayout: ALLOWED_TRADING_VIEW_ORIGINS set.
  - CaptchaFrame: origin + source + single MessagePort + requestId handshake.
  - InpageProviderIframe: `event.source === iframe.contentWindow` and `event.origin === getFrameOrigin(src)`.
  - TradingView embed loader / legacy migration: MessagePort (same document).
  - appResetBrowserEffects, logReset.web, ServiceTradingViewNativeLayouts, earnFundingRegistry, AccountAvatar worker,
    sesHarden runtimeCheck: BroadcastChannel/MessageChannel/worker, same-origin only.
  - useKeylessWebFlow.ts: web-dapp-mode `message` listener without origin check; only triggers a connect-alert UI for a
    previously-authorized site session (extension binds the connection to the OneKey web origin). UI nuisance, not a
    privilege crossing.
  - translateInject.js: see above.
- t45-postmessage-wildcard-target: no hits.
- t45-openexternal-dynamic-url (24): apps/desktop/app/libs/openExternalUrl.ts allows only https/mailto plus the exact
  Mac App Store link after hasUnsafeUrlChars (round 1 reviewed). app.ts menu URLs are constants. oauthLocalServer.ts:254
  gated by OAUTH_ALLOWED_ORIGINS (round 1). DesktopApiSystem/DesktopApiBluetooth use fixed commands
  (`open` preference panes; pkexec with a constant script and app-owned paths). Tests are tests.

### Manual checks done in this lens
- child_process in desktop: BaseProcess spawns a fixed bundled binary path; oauthLocalServer spawns the browser with
  `--app=<configured OAuth URL>`; DesktopApiAppUpdate execFileSync runs a fixed registry query.
- executeJavaScript injection: createMessageInjectedScript embeds `JSON.stringify(message)` into a JS expression
  (not HTML), so no string breakout; callers pass static scripts otherwise.
- dangerouslySetInnerHTML/innerHTML: only a static dev-tools button and a static spinner SVG in translateInject.
- Webview bridge: dapp <webview> runs with contextIsolation=1, sandbox=1, nodeintegration=false and a dedicated preload
  that only exposes the provider bridge (window.__onekeyDesktopBridge onHostMessage/sendToHost); no ipcRenderer.
- ext fetchStream: requires sender.id === own extension AND no sender.tab (content scripts excluded).

## Coverage limitations
- Static analysis only (semgrep + manual reading); no dynamic reproduction.
- Registry rule timeouts on some file/rule pairs (express-ssrf on apps/desktop/app/app.ts and dbs/local,
  raw-html-format on core, direct-response-write on kit); these express-oriented rules are largely inapplicable to
  Electron/IndexedDB code, and oauthLocalServer (the only HTTP server) was reviewed manually.
- Generated bundles >1MB (injected.js, desktop preload) were not scanned as source; their host-side boundaries were checked.
- Semgrep packs are pattern-based; cross-function taint (webview data → background service) was assessed manually, not exhaustively.

## Verdict
NO-SIGNAL. No candidate: no concrete path where malicious web content, a deep link, QR data or third-party server data
reaches an injection/deserialization/SSRF/prototype-pollution sink with security impact in this boundary.
