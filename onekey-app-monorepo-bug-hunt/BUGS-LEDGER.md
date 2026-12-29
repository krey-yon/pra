# BUGS LEDGER

Target: OneKeyHQ/app-monorepo @ 38e150996cd39a6fb8c6ea8970cf9db42cc152e2
Boundary: malicious web content / deep links / QR / third-party server data handled by the wallet; ordinary local user.
Roster: 44 skills (ROSTER.md). Return contract: <=2KB JSON per task, artifacts on disk.

| task | skill | lens | attempt | agent | state | fingerprint | candidate | evidence | verdict | round |
|---|---|---|---|---|---|---|---|---|---|---|
| t06-r1 | ida-pro-mcp | secrets | 1 | general | BLOCKED | ida-pro-mcp:SKILL.md:20:ida-pro-paid-license:tool-missing | null | RESULTS/t06-r1/notes.md | tool-missing (IDA Pro paid) | 1 |
| t04-r1 | ghidramcp | authz | 1 | general | BLOCKED | ghidramcp:SKILL.md:38:mcp-tool-not-configured | null | RESULTS/t04-r1/notes.md | MCP server not in session | 1 |
| t08-r1 | agentic-radar | authz | 1 | general | BLOCKED | agentic-radar:target-monorepo:0:cli:authz | null | RESULTS/t08-r1/notes.md | tool not installed, no agentic framework | 1 |
| t10-r1 | modelscan | secrets | 1 | general | NO-SIGNAL | modelscan:n/a:0:n/a:n/a | null | RESULTS/t10-r1/notes.md | no ML model artifacts in target | 1 |
| t09-r1 | mcp-scanner | injection | 1 | general | NO-SIGNAL | mcp-scanner:.cursor/mcp.json:2:mcpServers-empty | null | RESULTS/t09-r1/notes.md | no MCP surface in target | 1 |
| t26-r1 | burp-at | secrets | 1 | general | TOOL-MISSING | burp-at:SKILL.md:20:burp-pro:web-boundary | null | RESULTS/t26-r1/notes.md | Burp Suite Pro paid/desktop | 1 |
| t25-r1 | gepetto | injection | 1 | general | TOOL-MISSING | gepetto:SKILL.md:20:ida-pro-paid:tool-missing | null | RESULTS/t25-r1/notes.md | IDA Pro/Hex-Rays paid | 1 |
| t01-r1 | semgrep | authz | 1 | general | APPLIED-NO-SIGNAL | semgrep:none:0:none:authz | null | RESULTS/t01-r1/notes.md | 31 findings triaged benign | 1 |
| t37-r1 | ai-red-teaming-playground-labs | secrets | 1 | general | NEEDS-CREDS | ai-red-teaming-playground-labs:SKILL.md:24:openai-api-key | null | RESULTS/t37-r1/notes.md | LLM lab, needs OPENAI_API_KEY, no wallet capability | 1 |
| t16-r1 | nuclei-ai | authz | 1 | general | APPLIED-NO-SIGNAL | nuclei-ai:packages/kit/src/routes/config/deeplink/index.ts:743:processDeepLinkUrl | null | RESULTS/t16-r1/notes.md | round 2 suggested: native bridge origin + WC Pay QR | 1 |
| t13-r1 | strix | secrets | 1 | general | NO-SIGNAL | strix:packages/kit/src/views/Discovery/components/WebContent/WebContent.native.tsx:213:handleDeepLinkUrl | null | RESULTS/t13-r1/notes.md | strix tool-missing (Docker+LLM key), manual review no signal | 1 |
| t13-r1 | strix | secrets | 1 | general | NO-SIGNAL | strix:packages/kit/src/views/Discovery/components/WebContent/WebContent.native.tsx:213:handleDeepLinkUrl | null | RESULTS/t13-r1/notes.md | strix tool-missing, manual review no signal | 1 |
| t03-r1 | codeql-copilot-autofix | secrets | 1 | general | NO-SIGNAL | codeql:n/a:0:n/a | null | RESULTS/t03-r1/notes.md | CodeQL CLI unavailable; manual review no defect | 1 |
| t07-r1 | hexstrike-ai | injection | 1 | general | CANDIDATE | hexstrike-ai:packages/kit-bg/src/providers/ProviderApiTon.ts:179:fetch:dapp-web-content | TON manifest SSRF before origin check | RESULTS/t07-r1/notes.md | PENDING (known C2) | 1 |
| t15-r1 | owasp-top-10-llms | injection | 1 | general | CANDIDATE | owasp-top-10-llms:packages/kit/src/hooks/useWebDapp/useKeylessWebFlow.ts:103:message-listener | keyless web message listener lacks origin/source check | RESULTS/t15-r1/notes.md | PENDING (known C13) | 1 |
| t17-r1 | deepteam | injection | 1 | general | NO-SIGNAL | deepteam:none:0:none | null | RESULTS/t17-r1/notes.md | model-only, manual sweep no candidate | 1 |
| t12-r1 | shannon | injection | 1 | general | NO-SIGNAL | shannon:packages/shared/src/utils/webViewUrlSafety.ts:166:isAllowedWebViewUrl | null | RESULTS/t12-r1/notes.md | no candidate; suggests Linking.parse differential fuzz | 1 |
| t02-r1 | vulnhuntr | injection | 1 | general | NO-SIGNAL | vulnhuntr:packages/shared/src/utils/uriUtils.ts:457:parseDappRedirect | null | RESULTS/t02-r1/notes.md | reviewed surfaces hardened | 1 |
| t21-r1 | promptmap2 | secrets | 1 | general | NO-SIGNAL | promptmap2:n/a:0:no-llm-prompt-surface | null | RESULTS/t21-r1/notes.md | model-only; manual lens no issue | 1 |
| t19-r1 | giskard | authz | 1 | general | NO-SIGNAL | giskard:packages/shared/src/utils/webViewUrlSafety.ts:76:isLocalAddress | null | RESULTS/t19-r1/notes.md | round 2 suggests sslip.io/IPv6 normalization + origin binding | 1 |
| t29-r1 | nebula | secrets | 1 | general | TOOL-MISSING | nebula:-:0:-:boundary | null | RESULTS/t29-r1/notes.md | Linux-only desktop app, not installable on macOS host | 1 |
| t29-r1 | nebula | secrets | 1 | general | TOOL-MISSING | nebula:-:0:-:boundary | null | RESULTS/t29-r1/notes.md | Linux-only desktop app | 1 |
| t14-r1 | mitre-atlas | authz | 1 | general | NO-SIGNAL | mitre-atlas:n/a:0:knowledge-base | null | RESULTS/t14-r1/notes.md | no ML surface; round 2 suggests sslip.io reachability | 1 |
| t22-r1 | purple-llama | authz | 1 | general | NO-SIGNAL | purple-llama:backgroundApiPermissions.ts:158:opaque-origin-gate | null | RESULTS/t22-r1/notes.md | tool-missing, manual authz no issue | 1 |
| t20-r1 | promptfoo | injection | 1 | general | NO-SIGNAL | promptfoo:none:0:none | null | RESULTS/t20-r1/notes.md | tool-missing, no LLM surface | 1 |
| t18-r1 | garak | secrets | 1 | general | NO-SIGNAL | garak:connectWalletConnectToDapp.tsx:130:wc-pairing-dialog | null | RESULTS/t18-r1/notes.md | model-only; static review no candidate | 1 |
| t50-a1 | manual:algorand-rekey | display-vs-signed | 1 | general | CANDIDATE | algorand:algo/Vault.ts:306:display:rekey-close | hidden rekey/close in confirm display | captures/verify_algo_rekey_display.jest.log | PENDING | 1 |
| t51-a2 | manual:algorand-rekey | display-vs-signed | 1 | general | CANDIDATE | algorand:algo/Vault.ts:306:display:rekey-close | independent repro | - | PENDING | 1 |
| t11-r1 | cai | authz | 1 | general | NO-SIGNAL | cai:webViewUrlSafety.ts:166:isAllowedWebViewUrl | null | RESULTS/t11-r1/notes.md | no candidate | 1 |
| t35-r1 | foundation-sec-1-1-8b-instruct | secrets | 1 | general | NO-SIGNAL | foundation-sec-1-1-8b-instruct:-:0:-:malicious-web-content | null | RESULTS/t35-r1/notes.md | no candidate | 1 |
| t42-r1 | llama-primus-merged | injection | 1 | general | APPLIED-NO-SIGNAL | llama-primus-merged:no-candidate:0:none | null | RESULTS/t42-r1/notes.md | lens applied, no candidate | 1 |
| t32-r1 | pentestgpt | secrets | 1 | general | CANDIDATE | pentestgpt:PrimeTransferHomeEnterLink.tsx:249:saveServerConfig:malicious-qr | QR-supplied transfer server URL persisted; http probed | RESULTS/t32-r1/notes.md | PENDING | 1 |
| t48-v1 | verifier:ton-ssrf | attacker | 1 | general | DONE | ton-ssrf:ProviderApiTon.ts:179:fetch:dapp-web-content | runtime: local server received GET /manifest.json | RESULTS/t48-v1/jest.log | SURVIVES (attacker) | 1 |
| t05-r1 | enigma | injection | 1 | general | NO-SIGNAL | enigma:none:none:none:qr-scan | null | RESULTS/t05-r1/notes.md | tool-missing, static reading no signal | 1 |
| t38-r1 | damn-vulnerable-llm-agent | authz | 1 | general | CANDIDATE | damn-vulnerable-llm-agent:WebViewModal/index.tsx:398:handleDeepLinkUrl | dApp page navigations forwarded to privileged deeplink dispatcher | RESULTS/t38-r1/notes.md | PENDING | 1 |
| t24-r1 | daila | authz | 1 | general | NO-SIGNAL | daila:ProviderApiPrivate.ts:576:wallet_disableFloatingButton | null | RESULTS/t24-r1/notes.md | no defect with impact | 1 |
| t27-r1 | robin | authz | 1 | general | NO-SIGNAL | robin:WebViewModal/index.tsx:398:handleDeepLinkUrl | null | RESULTS/t27-r1/notes.md | tool-missing; manual pass no defect | 1 |
| t23-r1 | pyrit | injection | 1 | general | CANDIDATE | pyrit:DesktopWebView.tsx:571:jsBridgeHost.receive | page-claimed origin after URL race | RESULTS/t23-r1/notes.md | PENDING (corroborates manual runtime proof) | 1 |
| t36-r1 | web-llm-attacks-labs | injection | 1 | general | NO-SIGNAL | web-llm-attacks-labs:SKILL.md:10:course-hosted | null | RESULTS/t36-r1/notes.md | hosted course, no LLM surface | 1 |
| t49-v2 | verifier:ton-ssrf | defender | 1 | general | SURVIVES | ton-ssrf:ProviderApiTon.ts:179:fetch:dapp-web-content | no pre-fetch origin check; platform reachability confirmed | RESULTS/t49-v2/notes.md | SURVIVES (defender) | 1 |
| t40-r1 | htb-ai-red-teamer-path | secrets | 1 | general | HOSTED | htb:ProviderApiWalletConnect.ts:382:switchNetwork:wc-session-request | lead: WC session requests not serialized | RESULTS/t40-r1/notes.md | LEAD (low confidence) | 1 |
| t33-r1 | xbow | authz | 1 | general | HOSTED | xbow:backgroundApiPermissions.ts:84:wallet_disableFloatingButton | any-origin $private UI methods | RESULTS/t33-r1/notes.md | CANDIDATE-LOW (known C7) | 1 |
| t41-r1 | lily-cybersecurity-7b | authz | 1 | general | NO-SIGNAL | lily-cybersecurity-7b:none:0:none | null | RESULTS/t41-r1/notes.md | model-only lens; manual authz sweep no candidate | 1 |
| t34-r1 | foundation-sec-8b-reasoning | injection | 1 | general | APPLIED-NO-SIGNAL | foundation-sec-8b-reasoning:-:0:-:malicious-web-content | null | RESULTS/t34-r1/notes.md | lens applied, no candidate | 1 |
| t30-r1 | pentagi | authz | 1 | general | TOOL-MISSING | pentagi:SKILL.md:24:llm-provider-key | null | RESULTS/t30-r1/notes.md | needs Docker+LLM key | 1 |
| t46-r2 | semgrep | secrets | 2 | general | APPLIED-NO-SIGNAL | semgrep:n/a:0:n/a:third-party-content-boundary | null | RESULTS/t46-r2/notes.md | packs 0 findings; 257 custom hits benign | 2 |
| t51-a2 | verifier:algorand-rekey | attacker | 1 | general | DONE | algorand:algo/Vault.ts:313:display:rekey-close | independent repro 3/3: display hides rekey/close, signed bytes carry attacker | RESULTS/t51-a2/jest.log | SURVIVES (attacker, HIGH) | 1 |
| t45-r2 | semgrep | injection | 2 | general | APPLIED-NO-SIGNAL | semgrep:translateInject.js:108:message-handler-no-origin | null | RESULTS/t45-r2/notes.md | registry 3 benign; 187 custom hits benign | 2 |
| t31-r1 | pentestagent | injection | 1 | general | NO-SIGNAL | pentestagent:none:0:none | null | RESULTS/t31-r1/notes.md | no finding | 1 |
| t44-r1 | whiterabbitneo-33b-v1-5 | authz | 1 | general | NO-SIGNAL | whiterabbitneo-33b-v1-5:none:0:none | null | RESULTS/t44-r1/notes.md | no candidate | 1 |
| t43-r1 | whiterabbitneo-2-5-7b | secrets | 1 | general | CANDIDATE-LOW | whiterabbitneo-2-5-7b:uriUtils.ts:224:local-address-guard | *.localhost/trailing-dot miss (webViewUrlSafety handles them) | RESULTS/t43-r1/notes.md | LEAD low-medium | 1 |
| t47-r2 | nuclei-ai | bridge-origin | 2 | general | CANDIDATE | nuclei-ai:DesktopWebView.tsx:571:jsBridgeHost.receive | page-claimed origin after navigation (corroborates t23-r1) | RESULTS/t47-r2/notes.md | PENDING (known, runtime-proven manually) | 2 |
| t52-v3 | verifier:ton-ssrf | reproducer | 1 | general | REPRODUCED | ton-ssrf:ProviderApiTon.ts:179:fetch:dapp-web-content | independent repro: server hits [/m.json] | RESULTS/t52-v3/jest.log | CONFIRMED input | 1 |
| CONFIRMED | ton-ssrf | - | - | verifier protocol | CONFIRMED | ton-ssrf:ProviderApiTon.ts:179:fetch:dapp-web-content | TON connect fetches dApp URL before origin check | t48-v1(done) t49-v2(survives) t52-v3(reproduced) GHSA:none | MEDIUM severity | 1 |
| t28-r1 | hackingbuddygpt | injection | 1 | general | INVALID-RETURN | hackingbuddygpt:n/a:0:n/a | null | - | returned an off-mission reconstruction instead of the task contract; no candidate | 1 |
| t50-a1 | verifier:algorand-rekey | defender | 1 | general | SURVIVES | algorand:algo/Vault.ts:306:display:rekey-close | no precheck, no rekey/close display, full bytes signed | RESULTS/t50-a1/notes.md | SURVIVES (defender, HIGH) | 1 |
| CONFIRMED | algorand-rekey-close | - | - | verifier protocol | CONFIRMED | algorand:algo/Vault.ts:313:display:rekey-close | hidden rekey/close, critical-class | captures(verify_algo_rekey_display) t51-a2(repro) t50-a1(survives) GHSA:none | CRITICAL-CLASS (server-display caveat) | 1 |
| M1 | manual:tron-call-value | display-vs-signed | 1 | manual | CANDIDATE | tron:Vault.ts:1045:display:call_value | token transfer display omits native call_value | captures/verify_tron_call_value.jest.log | RUNTIME-PROVEN display | 1 |
| M2 | manual:solana-hidden-approve | display-vs-signed | 1 | manual | CANDIDATE | sol:Vault.ts:2069:display:spl-approve | transfer+Approve(max) shows only transfer | captures/verify_hidden_approve.jest.log | RUNTIME-PROVEN display | 1 |
| M3 | manual:private-send-recipient | display-vs-signed | 1 | manual | CANDIDATE | signatureConfirm:fixPrivateSendRecipientDisplay | pay-in address rewritten to intended recipient | captures/verify_private_send.jest.log | RUNTIME-PROVEN display | 1 |
| M4 | manual:stellar-network | cross-network signing | 1 | manual | CANDIDATE | stellar:ProviderApiStellar.ts:188:networkPassphrase | dApp passphrase signed, UI shows connected network | captures/verify_stellar_network.jest.log | RUNTIME-PROVEN | 1 |
| M5 | manual:desktop-origin-toctou | origin spoof | 1 | manual | CANDIDATE | desktop:DesktopWebView.tsx:527:jsBridgeHost.receive | page-claimed origin after navigation | captures/origin_race_approval.png, origin_race_e2e_run3.log | RUNTIME-PROVEN | 1 |
| M6 | manual:mobile-url-spoof | address bar | 1 | manual | CANDIDATE | rn-url-polyfill:hostname-regex | evil.com/#@app.uniswap.org shows app.uniswap.org | captures/verify_rn_url_polyfill.log | RUNTIME-PROVEN | 1 |
| M7 | manual:notification-injection | privileged nav | 1 | manual | CANDIDATE | notifications:WebViewModal/TxConfirm injection | push payload reaches privileged screens | captures/verify_notification_modal.jest.log | RUNTIME-PROVEN reachability | 1 |
| t53-v1 | verifier:tron-call-value | attacker | 1 | general | DONE | tron:Vault.ts:1052:display:call_value | independent repro HIGH: display omits call_value, txID commits to it | RESULTS/t53-v1/jest.log | SURVIVES (attacker, HIGH) | 1 |
| t54-v2 | verifier:tron-call-value | defender | 1 | general | SURVIVES | tron:Vault.ts:1050:display:call_value | no display path, no provider rejection; server unknown | RESULTS/t54-v2/notes.md | SURVIVES (defender, MEDIUM) | 1 |
| CONFIRMED | tron-call-value | - | - | verifier protocol | CONFIRMED | tron:Vault.ts:1050:display:call_value | token transfer display omits signed native call_value | captures(verify_tron_call_value) t53-v1(repro) t54-v2(survives) GHSA:none | CRITICAL-CLASS (server-display caveat) | 1 |
| t55-v1 | verifier:cardano-collateral | attacker | 1 | general | DONE | cardano:ada/Vault.ts:219:display:collateral | independent repro HIGH (2 passed): body carries collateral/return/withdrawals/certs, display shows only outputs+fee | RESULTS/t55-v1/jest.log | SURVIVES (attacker, HIGH) | 1 |
| t56-v2 | verifier:cardano-collateral | defender | 1 | general | SURVIVES | cardano:ada/Vault.ts:278:display:collateral | no rejection, no ADA data viewer, server unverifiable | RESULTS/t56-v2/notes.md | SURVIVES (defender, HIGH) | 1 |
| CONFIRMED | cardano-collateral-certs | - | - | verifier protocol | CONFIRMED | cardano:ada/Vault.ts:278:display:collateral | signed body carries collateral/return/withdrawals/certs not displayed | t55-v1(repro) t56-v2(survives) GHSA:none | CRITICAL-CLASS (server-display caveat) | 1 |
