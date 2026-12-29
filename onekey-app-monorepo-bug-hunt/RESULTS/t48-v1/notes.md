# t48-v1 - SSRF proof: ProviderApiTon.connect fetches dApp-supplied manifestUrl

Target: OneKey app-monorepo @ 38e1509, pinned checkout `onekey-app-monorepo-verify/src`.
Candidate from t07-r1: SSRF in `ProviderApiTon.connect` (packages/kit-bg/src/providers/ProviderApiTon.ts).

## Code location
- `connect` declared at ProviderApiTon.ts:144.
- Exact sink: **ProviderApiTon.ts:179** `const manifest = await fetch(connectRequest.manifestUrl).then(...)`.
- Order in the method body: manifestUrl type/emptiness check (lines 164-177) -> **fetch (179)** -> manifest name/url check -> origin host comparison (manifest.url host vs request.origin host) -> account lookup / connection modal.
- No scheme or host restriction on `manifestUrl`; `http://127.0.0.1:*` is accepted. The origin comparison happens only after the fetch and compares the *manifest content* url, not the fetched manifestUrl.

## Runtime proof
Temporary jest test `ProviderApiTon.connectSsrf.test.ts` (copy saved next to this file; deleted from the tree after the run):
- local `http.Server` on 127.0.0.1:0, serves `{"name":"x","url":"https://evil.example"}`;
- `backgroundDecorators` mocked as passthrough (decorator returns undefined => original method kept);
- real `ProviderApiTon` instantiated with stub `backgroundApi.serviceDApp` (`dAppGetConnectedAccountsInfo` -> synthetic TON account, `openConnectionModal` jest.fn);
- `connect(request, [])` with `request.data.params = [{}, { manifestUrl: 'http://127.0.0.1:<port>/manifest.json' }]`.

Results (2/2 passed, full log in jest.log):
1. origin `https://dapp.example` (host mismatch): server received `GET /manifest.json`; call rejects with `App manifest content error`; `dAppGetConnectedAccountsInfo` and `openConnectionModal` NOT called -> fetch precedes origin/account checks.
2. control with origin `https://evil.example` (host match): same URL fetched, `dAppGetConnectedAccountsInfo` called once, connect resolves `{ network: '-239', publicKey: 'aabbccdd' }` -> the first failure was only the origin comparison.

Exact jest tail:
```
PASS Web packages/kit-bg/src/providers/ProviderApiTon.connectSsrf.test.ts
  t48-v1 ProviderApiTon.connect manifest fetch
    ✓ server receives the GET from the wallet process; failure is only the origin comparison (293 ms)
    ✓ control: with matching origin host the same URL is fetched and the account path is reached (3 ms)
Test Suites: 1 passed, 1 total
Tests:       2 passed, 2 total
```

## Impact
Malicious dApp page in the OneKey app -> background wallet process issues attacker-chosen HTTP(S) GETs (localhost, LAN, metadata services, cloud APIs) before any approval or origin check. Blind SSRF: response body is parsed but not returned to the dApp; existence/timing/error oracle still leaks, and GET side effects reach internal services.

## Cleanup
Temp test deleted; `git status --porcelain` in the pinned checkout: empty (clean).
