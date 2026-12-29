# RUNLOG

Target: OneKeyHQ/app-monorepo @ 38e150996cd39a6fb8c6ea8970cf9db42cc152e2
Boundary: malicious web content / deep links / QR / third-party data processed by the wallet; ordinary local user.

```
[00:00] setup   | clone done, TARGET.md written
[00:15] candidate A (preload/IPC to webviews) | state KILL
        verdict pending | evidence apps/desktop/app/libs/fetchStreamRelay.ts:45-64,
        app.ts:1350-1365 (DESKTOP_API_CALL sender gate), thirdPartyBle sender gate
        | next none: main-process handlers gate event.sender/senderFrame
[00:20] candidate B (desktop file: protocol traversal) | state KILL
        verdict pending | evidence apps/desktop/app/app.ts:1930-1945 (startsWith buildDir+sep),
        bundlePaths.ts resolveBundlePath | next none
[00:25] candidate C (solana signMessage -> tx signature) | state KILL
        verdict pending | evidence ProviderApiSolana.ts:310-335 (message decoded then re-encoded utf8),
        core/src/chains/sol/CoreChainSoftware.ts:71-74 signer.sign(Buffer.from(message))
        | next none: lossy utf8 round-trip means signed bytes != original serialized tx; a valid
        tx signature cannot be produced this way in practice (pubkeys/blockhash not valid UTF-8)
[00:30] candidate D (opaque origin 'null' reaching $private methods) | state KILL
        verdict pending | evidence backgroundApiPermissions.ts:150-168: opaque origins require
        platformEnv.isNative AND host channel mark; mark stripped for non-web-embed hosts
        (webEmbedChannelUtils.ts:16-34, WebView/index.tsx:130-143)
[00:35] fan-out: 6 read-only explorer agents launched (providers, private gating, desktop,
        keyless/secrets, WC Pay, keyring/crypto)
```

[20:45] runtime | RN URL polyfill executed from real source (scripts/verify_rn_url_polyfill.cjs)
        verdict CODE-VERIFIED | evidence captures/verify_rn_url_polyfill.log
        result: evil.com/#@app.uniswap.org -> hostname app.uniswap.org (WHATWG: evil.com);
                punycode host also spoofed. Polyfill is global URL on native (setUpXHR.js:35).
[20:50] runtime | desktop Electron e2e harness attempted (apps/desktop/e2e/open-url.e2e.js)
        state running in background | next: if Electron launches, script the bridge origin claim + navigation

[21:20] candidate E (keyless web bridge origin/nonce) | state KILL
        verdict DISPROVED (for the bridge itself) | evidence
        packages/shared/src/keylessWallet/keylessWebBridge.ts:84-110,272-330
        + keylessWebUtils.ts:30-58: origin is URL-parsed and must match an exact
        hostname pattern; stored pending tab nonce must equal the tab URL nonce;
        connect-success is sent only to the stored tab.
        Residual (low-medium, kept): page-side message listener in
        useKeylessWebFlow.ts:103-135 has no event.origin/source check (nonce fixation /
        forced connect prompt), no share or token disclosure verified.

[22:20] server-parse probe (settles the Algorand/Tron/Cardano critical-class caveat)
        state running via desktop e2e | evidence captures/server_parse_e2e*.log
        attempt1: serviceGas.getClient not exposed to page proxy (INTERNAL)
        attempt2: serviceAccount.getAllAccounts returned a non-array proxy -> fixed
        method: real app runtime -> serviceSignatureConfirm.parseTransaction(algo--mainnet, HD account, rekey fixture)
[22:40] server-parse probe updates
        - direct curl: wallet.onekey.so does not resolve here; wallet.onekeytest.com answers 403 Cloudflare bot block.
        - e2e wallet has no accounts (getAllAccounts -> []), so parseTransaction had no real account.
        - next attempt (running): parseTransaction with explicit accountAddress and synthesized account ids
          (hd algo path / hd-1--0 / empty) to see if the vault/parse path works without a DB account.
[22:55] server-parse probe 5 running with correct network id algo--4160 and stack capture.
        Tron fixture prep: VaultTron uses the base buildParseTransactionParams (encodedTx unchanged),
        so the full IEncodedTxTron JSON can be probed in the same run once the algo probe returns.
