# t52-v3 · TON manifest SSRF · REPRODUCER

Target: OneKey app-monorepo @ 38e1509 (`onekey-app-monorepo-verify/src`, read-only)
Candidate: `ProviderApiTon.connect` fetches dApp-supplied `manifestUrl` before any origin check (`packages/kit-bg/src/providers/ProviderApiTon.ts:179`).

## Source reading (step 1)

`connect(request, params)`:
1. Validates `request.data.params` is an array, takes `request.data.params[1]` as the TON Connect request.
2. Requires a non-empty string `manifestUrl` (line 166-177).
3. **Line 179**: `const manifest = await fetch(connectRequest.manifestUrl)` on that arbitrary URL.
4. Only afterwards (lines 198-213) parses `manifest.url` and compares its host to `request.origin`'s host.

So the origin check happens after the network request: a malicious dApp can make the background runtime fetch any URL (including localhost/intranet addresses) and observe the response's parsed JSON effect (error code differences: InvalidManifestUrl vs ContentManifest), i.e. SSRF with a blind-but-parseable oracle.

## Independent test (step 2)

Own temp jest test written from the source (not read from t48-v1/t49-v2).
- `@onekeyhq/shared/src/background/backgroundDecorators` mocked as passthrough (`providerApiMethod`/`permissionRequired`/`backgroundClass` return the original descriptor/class).
- `../vaults/factory` and `../vaults/impls/ton/sdkTon/utils` mocked so `_getAccountResponse` can complete.
- Local `http.createServer` bound to `127.0.0.1:0` serving `{"name":"Synthetic Manifest","url":"https://dapp.example"}`.
- Real `ProviderApiTon` instantiated with stub `backgroundApi`: `serviceDApp.dAppGetConnectedAccountsInfo` -> synthetic account, `openConnectionModal` = `jest.fn()`.
- Called `provider.connect({origin:'https://dapp.example', scope:'tonconnect', data:{method:'ton_connect', params:[{}, {manifestUrl:'http://127.0.0.1:<port>/m.json'}]}}, [])`.
  Note: `connect` reads the manifest from `request.data.params[1]`, so the request payload must carry the params array; the second argument is unused by this method.

## Result (step 3): CLEAN REPRODUCTION

Jest: `PASS` (1/1). Server observed exactly one request:

```
[t52-v3] server hits=["/m.json"] result={"address":"EQDummyBaseAddress","network":"-239","publicKey":"02aabbccdd","walletStateInit":"te6ccg=="}
```

Assertions that passed:
- `expect(hits).toEqual(['/m.json'])` -> the 127.0.0.1 manifest URL was fetched although the dApp origin is `https://dapp.example`.
- `expect(dAppGetConnectedAccountsInfo).toHaveBeenCalledTimes(1)`
- `expect(openConnectionModal).not.toHaveBeenCalled()`

The test file and the generated `test-report.html` were deleted afterwards; `git status --porcelain` is empty.

## Verdict

REPRODUCED: `ProviderApiTon.connect` performs `fetch()` on an untrusted, dApp-controlled URL before validating the dApp origin (or any allowlist); only the manifest content's `url` is checked against the origin, after the request has already been made.
