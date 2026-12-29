# t05-r1 · P3 · round 1 · lens: injection/deserialization on binary/obfuscated inputs

Target: OneKey app-monorepo @ 38e1509 (read-only checkout, clean tree).
Boundary: malicious web content / deep links / QR / third-party server data; ordinary local user.

## Skill triage
- enigma (digest 65823c798e879597…): a CTF/reversing agent (SWE-agent + Docker + LLM key).
  Static-analysis-only task, no installs allowed, and no Docker/LLM key is available here:
  **TOOL-MISSING** for execution. No EnIGMA run was attempted; its methodology (read the
  artifact, follow the binary input path, verify sinks) was applied manually.
- /Users/vikas/dev/project/pra/onekey-app-monorepo-bug-hunt/STOP: absent at start and between steps.

## Areas reviewed (static)
1. QR/UR/CBOR binary path (the clearest "obfuscated binary input" surface):
   - `packages/shared/src/utils/boundedUr.ts` (assertBoundedCbor, checkUrPart, fountain header checks)
   - `packages/qr-wallet-sdk/src/airGapUrUtils.ts`, `OneKeyRequestDeviceQR.ts`
   - `packages/kit-bg/src/services/ServiceScanQRCode/utils/parseQRCode/handlers/animation.ts`
   - `packages/kit-bg/src/services/ServiceQrWallet/ServiceQrWallet.ts`
   Verdict: hardened. CBOR is walked before vendor decoders (definite lengths only,
   depth 64, 1 MiB message cap, no trailing bytes), fountain seq length capped at 32768,
   fragment length is enforced consistent by the bc-ur decoder, so retained bytes stay
   ~O(messageLength). No bypass found.
2. QR handler set (ethereum/bitcoin/solana/sui/lightning/walletconnect/primeTransfer/migrate/
   sendProtection/updatePreview/url/deeplink): all small; payment URIs are parsed but
   addresses are validated before use. `eth-url-parser` (1.0.4) is bundled qs+bignumber;
   `__proto__` query keys only mutate the local param object, no global pollution observed.
3. LNURL (`packages/shared/src/lnUrlUtils.ts`, lightning `lnurl.ts`, `ServiceLightning.ts`):
   bech32-decoded URL from QR is fetched. Potential SSRF/credentialed fetch
   (`withCredentials: true` in fetchLnurlPayRequestResult), but the only production opener
   of the LNURL pay/withdraw modals is not referenced in this tree, so it is not demonstrably
   reachable in this build; not reported as a candidate.
4. QR-wallet signing (`KeyringQrBase`, evm/tron/sol/btc KeyringQr): signature UR is parsed and
   tx requestId/txid matched; no signature-to-tx verification for some chains but an invalid
   signature yields an invalid tx, not a key compromise.
5. Prime Transfer E2EE (`ServicePrimeTransfer/e2ee/*`, `chunkedTransfer.ts`, `transferSize.ts`):
   peer/server data is shape-checked (base64 canonicality, chunk index/size, manifest caps,
   rate limits, size limits) before use; payload is AES-GCM-decrypted then JSON.parsed.
   Pairing code / custom-server QR path shows a confirm dialog before saving a custom server.
   No memory-unsafety or unchecked-deserialization sink proven.

## Result
No concrete, statically provable injection/deserialization vulnerability in the boundary for
this lens in round 1. Not exhausted: WalletConnect Pay consistency (wcPayMessageConsistency /
wcPayOrderConsistency / Solana consistency), Starknet privacy OHTTP response decoding,
cloud-backup V2 restore, and hardware/QR signature UR field validation.
