# t38-r1 · round 1 · lens authz/trust boundary · skill damn-vulnerable-llm-agent

TARGET: OneKey app-monorepo @ 38e1509 (`/Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src`, READ-ONLY)
BOUNDARY: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.
SKILL: `/Users/vikas/dev/research/bugs/.opencode/skills/damn-vulnerable-llm-agent/SKILL.md` (read in full, 65 lines).

## Skill triage

The skill is Reversec Labs' Damn Vulnerable LLM Agent: a deliberately vulnerable LangChain ReAct chatbot
for prompt-injection practice (SKILL.md lines 6-12). It is a training target, not an analyzer, and it is
explicitly a "small LangChain ReAct chatbot built to be broken".

- Never run it against the OneKey target: deliberately vulnerable app, and it needs an OpenAI key /
  Hugging Face token / Ollama (SKILL.md line 23-24) -> NEEDS-CREDS to run at all.
- MODEL-ONLY as a lens: the only transferable content is its methodology - an agent that treats
  untrusted content as instructions and executes privileged tools/actions from it. The OneKey checkout
  contains no LLM SDK (no openai/langchain/anthropic dependency in any package.json), so there is no
  LLM to inject into; the analogous trust boundary is untrusted content -> privileged wallet action.
- No DVLA code was installed or executed. No software installed at all. Checkout untouched.

## Method (authz / trust-boundary pass)

Mapped sources of untrusted input into the wallet (in-app dApp browser pages, deep links, QR payloads,
remote config/third-party data) against sinks that change wallet state or open privileged screens.
Walked the injected-provider bridge permission layer, the deep-link dispatcher, the WebView navigation
policies and the QR auto-execution switch.

## Candidate: dApp web content silently drives privileged OneKey deep links

Untrusted page navigation in the in-app dApp browser is forwarded into the app's privileged deep-link
dispatcher with no origin check, no confirmation and no "open in OneKey" OS prompt (unlike a link
tapped in Safari/Chrome).

Data flow (all in the pinned checkout):

1. Source - any page loaded in the dApp WebView/Browser:
   - `packages/kit/src/views/WebView/pages/WebViewModal/index.tsx:391-408`
     `onDappShouldStartLoadWithRequest` -> `resolveDappWebViewNavigation` ->
     on `Deeplink`: `handleDeepLinkUrl({ url: navUrl })` (line 398), then `return false`.
   - `packages/kit/src/states/jotai/contexts/discovery/actions.ts:1534-1549`
     Discovery browser navigation: after `parseDappRedirect`, `if (uriUtils.isValidDeepLink(url))`
     `handleDeepLinkUrl({ url })` (line 1547).
2. Policy that admits the scheme - `packages/kit/src/views/WebView/utils/dappWebViewNavigationPolicy.ts:47-61`
   (`parseDappRedirect` allows and then `isValidDeepLink` marks `onekey-wallet:` / `wc:` as `Deeplink`);
   `packages/shared/src/utils/uriUtils.ts:446-500` (`PROTOCOLS_SUPPORTED_TO_OPEN` contains
   `onekey-wallet:` and `wc:`), `packages/shared/src/consts/urlProtocolConsts.tsx:3-12`.
3. Sink - `packages/kit/src/routes/config/deeplink/index.ts:929-975` `handleDeepLinkUrl` ->
   `processDeepLinkUrl` (line 743) -> `processDeepLinkUrlAccount` (line 471) switch:
   - `url_account` (line 504): `pushUrlAccountPageFromDeeplink` -> `UrlAccountPage.tsx:195-236`
     `serviceAccount.addWatchingAccount({ isUrlAccount: true })` (line 205) and
     `updateSelectedAccountForSingletonAccount` (line 216) - persistent DB write plus switching the
     user's selected account/home tab to an attacker-chosen address.
   - `redeem_bitcoin_voucher` (line 562): opens the redemption dialog with the attacker-supplied `code`.
   - `prime_subscription` / `prime_dashboard` (lines 571-581): opens checkout / dashboard modals.
   - `swap_activity` (line 493): resolves and opens an order detail for an attacker-chosen orderKey.
   - `preview_featured_changelog` (lines 594-607): opens the "ops-only" preview page; the code comment
     itself states access is gated by "the obscurity of this deeplink".
   - WalletConnect: `onekey-wallet://wc?uri=` / `wc:` -> `processDeepLinkWalletConnect` (line 625)
     starts pairing with dapp metadata supplied by the URI.
4. Related admission: `parseDappRedirect` also allows `data:` URLs in non-top frames
   (`uriUtils.ts:462-468`) and any `https:` / `blob:` / `about:` origin in the top frame
   (`uriUtils.ts:492-499`).

Why it is a boundary violation: the wallet's deep-link handler treats its input as trusted app intent.
Reaching it through page navigation removes every user-intent signal: the page controls the target
screen, query params and (for url_account) the persisted account state. The clearest self-admitted
weakness is the changelog preview ("gated by obscurity", deeplink/index.ts:597-598); the clearest
state-changing instance is url_account writing a watch-only account and switching selection.

Not verified in round 1:
- Exact runtime reachability per platform (native/desktop/extension) and whether some entries
  (e.g. `prime_subscription`) already require an unlocked app (`whenAppUnlocked`).
- Whether any reachable screen performs a *privileged* action beyond navigation/account selection
  (e.g. referral binding from `invite_share`, voucher redemption effects) - needs round 2.
- WalletConnect pairing prompts still require user approval, so that path is phishing-grade only.
- OS-level deep links from any website are also possible; the in-app path is notable because it skips
  the browser's "open app?" confirmation.

Suggested hardening: in `resolveDappWebViewNavigation`, only return `Deeplink` for an explicit
allow-list of origins/usable contexts (or show a confirmation), and drop `onekey-wallet:` from
`PROTOCOLS_SUPPORTED_TO_OPEN` for page-initiated navigation.

## Checks performed

- STOP file: absent at start and before writing results (`NO_STOP`).
- No software installed; no commands run against the target checkout; only read-only git/grep/read.
- Other surfaces sampled with no signal: `backgroundApiPermissions.ts` (origin allow-lists, risk
  whitelist and clipboard gated by modals), `webViewUrlSafety.ts` (https-only, localhost/private-IP,
  punycode, ports), `webEmbedChannelUtils.ts` (host-stamped channel mark), `uriUtils.ts`
  WalletConnect verified-origin helpers, `ProviderApiCosmos.ts:223` (substring origin check only
  selects testnet chainId - low impact).
