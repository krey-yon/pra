# t46-r2 · semgrep lens 3/3 · secrets / config / race

Target: OneKey app-monorepo @ 38e1509 (`/Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src`, read-only)
Scope: packages/kit-bg/src, packages/shared/src, packages/core/src, packages/kit/src, apps/desktop/app, apps/cli/src, apps/ext/src
Tools: semgrep 1.190.0 (`~/.local/bin/semgrep`), custom ruleset `custom-rules.yml` + registry packs p/secrets, p/jwt, p/nodejs

## Runs
- custom ruleset: completed, 13018 targets, 257 findings (`custom.json`, `custom.log`)
- registry packs p/secrets + p/jwt + p/nodejs: completed, 78 rules, 13162 targets, **0 findings** (`packs.json`, `packs.log`, exit 0)
- residual gaps: 4 files >1MB skipped; ~0.1% unparsed lines (e.g. one tsx syntax error); one custom-rule timeout on `LocalDbBase.ts`

## Custom-rule triage (all 257 reviewed by rule)

### hardcoded-key-iv (236 hits)
Rule is name-based and noisy: most hits are storage-key / route-key / i18n-key string constants
(e.g. `SIMPLE_DB_KEY_PREFIX = 'simple_db_v5'`, `PANEL_STORAGE_KEY = ...`, `EARN_BONUS_TAG_KEY = ...`).
Genuinely secret-like constants inspected:
- `packages/shared/src/consts/primeConsts.ts:17-20` RevenueCat SDK keys (`strp_`, `appl_`, `goog_`, `rcb_`):
  public client SDK keys by design, not credentials. Benign.
- `packages/shared/src/consts/authConsts.ts:236` `SUPABASE_PUBLIC_API_KEY`: explicitly public (Supabase anon key). Benign.
- `packages/shared/src/consts/authConsts.ts:313` `KEYLESS_BACKEND_SHARE_PAYLOAD_ENCRYPTION_KEY` (fixed UUID):
  used at `ServiceKeylessWallet.ts:740,761` as the KDF password for the backend share payload.
  LEAD, not candidate: backend share comes from the OneKey server (third-party data), but a captured
  ciphertext still yields only one threshold share; no concrete in-scope theft path. By-design
  obfuscation (comment: "Fixed encryption key"). V2 path uses per-owner password instead.
- `packages/shared/src/consts/keylessCloudSyncConsts.ts:23` `KEYLESS_SYNC_CREDENTIAL_STORAGE_KEY`:
  fixed local-storage obfuscation key (comment: "fixed key for obfuscation"), requires local access
  to MMKV; outside the third-party-content boundary. Benign for this boundary.
- `packages/kit-bg/src/services/ServiceKeylessCloudSync/hardwareCloudSyncSoftwareKey.ts:33`
  `SOFTWARE_KEY_SEED`: dev-only, function throws unless `platformEnv.isDev` (line 58). Benign.
- `packages/shared/src/cloudBackup/cloudBackupConsts.ts:4`, `keylessCloudSyncConsts.ts:18-19`:
  KDF salts, not secrets. Benign.
- `packages/core/src/chains/btc/sdkBtc/deriveContextHash.ts:10` `SALT='derive-context-hash'`: hash domain salt. Benign.
- `packages/core/src/chains/starknet/sdkStarknet/viewingKey.ts:18`: profile id. Benign.
- `packages/kit-bg/src/services/ServiceE2E.ts:172-174`: E2E test password/ids. Benign.
- `apps/cli/src/infra/vault/paths.ts:7` `MASTER_KEY_ACCOUNT='bot-wallet/master-key'`: keyring entry name. Benign.
- `localSecretEnvelope/*` hits: key-reference names / layer kinds, not key material. Benign.
- `packages/kit-bg/src/dbs/local/localSecretEnvelope/*`, `jotaiStorage*.native.ts`, `appResetState*`, `hydrate.ts`,
  `SimpleDbEntity*`, `ServiceApp.ts`, `ServiceSetting.ts`, `termsConsent.ts`, `TrezorAdapter.ts`,
  `ServiceHyperliquidSubscription.ts`, `react-native-mmkv-desktop-main.ts`: storage/MMKV/feature keys. Benign.

### math-random-security (12 hits)
- `packages/kit/src/views/Onboardingv2/pages/VerifyRecoveryPhrase.tsx:72`: picks a random bip39 wordlist for the
  verification quiz UI. Not a secret. Benign.
- `packages/kit/src/views/BulkSend/utils.ts:621`: random split amount for bulk send. Not a token. Benign.
- `WelcomeItem.tsx:56,59` random animation delay; `usePerpLiquidationMapLiveData.ts:244` poll jitter;
  `RpcCache.ts:32` cache-busting number; `nativeAppStorageEmergency.ts:204`, `storageChecker.ts:144`,
  `emojiUtils.ts:1856`, `imageUtils.ts:1067` random ids/emoji/filenames; remaining hits are tests/mocks. All benign.
- `miscUtils.ts` `uidForWagmi` / `generateLocalIndexedIdFunc` (manual sweep): connector uid / local index prefix, not auth tokens. Benign.

### toctou-exists-then-use (4 hits)
- `packages/kit-bg/src/desktopApis/DesktopApiBundleUpdate.ts:337,420`: dev-build-only test helpers
  (`assertDevelopmentBuild()`), existsSync->unlinkSync; worst case ENOENT caught by try/catch. Benign.
- `apps/desktop/app/libs/utils.ts:68`: reads own app bundle `Info.plist`; path not attacker-controlled. Benign.
- `apps/cli/src/infra/secure-storage/secure-storage.napi-rs-keyring.ts:107`: local keyring file check; boundary is
  third-party content, not a local attacker. Benign for this boundary.

### fs-write-secret-no-mode (5 hits)
All in test files (`fail-injection.test.ts`, vault `__tests__`, `DesktopApiDev.security.test.ts`,
`DesktopApiSniRequest.uploadFile.test.ts`). No production hit. Benign.
Manual check of production CLI vault writes: `apps/cli/src/infra/vault/crypto.ts` uses AES-256-GCM with
random nonce + AAD; `apps/cli/src/core/crypto-utils.ts` uses scrypt N=131072, random 32B salt/12B nonce,
GCM, key wipe. No hardcoded key/IV found.

### password-compare-equality (0 hits)
Manual sweep equivalent: `packages/shared/src/background/backgroundDecorators.ts:46-52`
`isCorrectDevOnlyPassword` compares a date-derived dev password with `===`; dev-only debug gate, not an auth
boundary. `CloudBackupDialogs.tsx:131` is a confirm-field check. No constant-time-relevant secret comparison found.

## Config sweep (manual)
- Extension MV3 CSP (`apps/ext/src/manifest/common.js`, `chrome_v3.js`): production `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`.
  Dev-only `unsafe-eval/unsafe-inline` gated on NODE_ENV. `web_accessible_resources` only `injected.js` + icon (+ dev iframe).
  No `externally_connectable` declared. Standard for a wallet provider; no candidate.
- Electron (`apps/desktop/app/app.ts:895` webviewTag true but `will-attach-webview` guard
  `webviewAttachGuard.ts:89-98` forces nodeIntegration=false, contextIsolation=true, sandbox=true, webSecurity=true,
  allowRunningInsecureContent=false, webviewTag=false and validates src/preload). Main window itself: contextIsolation=true,
  sandbox=true, nodeIntegration=false. Tray window has sandbox:false (main-process preload needs), webSecurity !isDev - local UI, not third-party content.

## Conclusion
No candidate with a concrete attacker path under the boundary (malicious web content / deep links / QR / third-party server data).
Weak lead documented: fixed key for keyless backend share payload (defense-in-depth, no concrete theft path).
