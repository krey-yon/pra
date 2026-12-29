# t20-r1 · promptfoo · OneKey app-monorepo @ 38e1509

Round 1 · class P3 · lens: injection/deserialization
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.
Target: pinned read-only checkout /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src (HEAD 38e150996c).
STOP file: absent (checked before starting and between steps). Static analysis only; nothing installed or executed.

## Skill (read in full)
/Users/vikas/dev/research/bugs/.opencode/skills/promptfoo/SKILL.md (74 lines). promptfoo is an LLM
red-teaming/eval CLI (adversarial prompts against an LLM app, needs model API keys).

Triage: TOOL-MISSING. `command -v promptfoo` → not installed; installing is out of scope, and the
target has no LLM surface to point it at: grep over the checkout for openai|anthropic|chatgpt|llm|
"prompt injection" (ts) returned zero matches. No APPLIED/HOSTED/MODEL-ONLY use exists in this target.
The injection/deserialization lens was still applied to the wallet's own untrusted-input surfaces.

## Lens pass (static, files read in full or at the cited lines)
- Deep link/QR entry: packages/kit/src/routes/config/deeplink/index.ts (990 lines) and
  packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/ (+ all handlers).
  Length caps (4096), unsafe-char checks, host allowlists, per-param type checks before navigation;
  no string reaches a code/HTML sink.
- QR animated-UR deserialization: packages/shared/src/utils/boundedUr.ts (188 lines),
  packages/qr-wallet-sdk/src/airGapUrUtils.ts. Custom bounded CBOR walker (definite lengths,
  depth 64, 1 MiB, 32768 parts) reviewed for recursion/length/trailing-byte bugs; walker bounds each
  item before the vendor decoder sees it. No out-of-bounds or unbounded recursion found.
- WebView HTML/script assembly: grep for eval(/new Function(/dangerouslySetInnerHTML/innerHTML= ->
  only tests and one JS-disabled react-native-webview (UnSupportedImageContainer.native.tsx:4-8,
  javaScriptEnabled={false}). LightweightChart htmlTemplate.ts:962-992 and
  InterestRateModelChart.native.tsx:50-430 embed JSON.stringify of numeric series/theme colors into
  <script>; no attacker-controlled string field in those configs.
- Injected scripts into dapps: Discovery/explorerUtils.ts, discovery/actions.ts:1607-1660,
  WebView/utils.ts createMessageInjectedScript (JSON.stringify inside executeJavaScript, not HTML).
  Static script constants; no interpolation of page data.
- WebView hostile-message handling: DesktopWebView.tsx ipc-message handler verifies request origin
  against the loaded URL before jsBridgeHost.receive; Electron webview is sandboxed with
  contextIsolation and nodeintegration off.
- Dapp provider trust boundary: BackgroundApiBase.handleProviderMethods + backgroundApiPermissions.ts
  ($private origin allowlists, keyless/first-party method splits, WC context stripping).
- Third-party/server data: notificationsUtils.ts:925-1133 (mode dispatch; URLs gated by
  isAllowedWebViewUrl; command registry is a hasOwn allowlist of 3 benign commands),
  ServiceWalletConnectPay.ts:174-330 (payment links re-validated at the service boundary),
  Markdown renderer urlUtils.ts (only http/https/mailto; RN Text, no HTML),
  bitrefill useDiscoveryMessageHandler.ts (origin check, paymentUri re-parsed, final user confirm).
- Deserialization libs: protobufjs/bc-ur/bs58/borsh-style decodes are on wallet/hardware/air-gap data,
  bounded or validated before use; no unsafe deserializer (no vm, node-serialize, funcster,
  serialize-javascript) in the dependency list.

## Result
No candidate substantiated. No promptfoo-model-only signal and no injection/deserialization sink in
the boundary that I could demonstrate statically. Residual risk: runtime-only paths (webview message
races, native bridge) were not exercised.
