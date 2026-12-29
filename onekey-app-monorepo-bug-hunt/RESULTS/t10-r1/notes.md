# t10-r1 · modelscan · OneKey app-monorepo @ 38e1509

- Skill read in full: /Users/vikas/dev/research/bugs/.opencode/skills/modelscan/SKILL.md (64 lines). It scans Pickle/H5/SavedModel ML artifacts for code that executes on load.
- Target: pinned read-only checkout /Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src.
- Static inventory (no installs): `find` over the whole checkout for *.pkl, *.pickle, *.h5, *.keras, *.joblib, *.pt, *.pth, *.onnx, *.safetensors, *.pb, saved_model*, *.ckpt, *.tflite, *.mlmodel, *.gguf, *.ptl, *.mar, *.pdparams, *.model, *.bin → zero ML model artifacts. Only *.bin hits are Kaspa WASM blobs (web-embed.kaspa_bg.wasm.*.bin), not loadable ML models.
- Source grep for torch.load / import pickle / tensorflow / joblib.load / safetensors / onnxruntime across ts/tsx/js/jsx/json/py → no matches.
- Boundary (malicious web content / deep links / QR / third-party server data) delivers JSON/text/JS to the wallet; no code path deserializes an ML model, so ModelScan has no artifact class to inspect here.
- Triage verdict: MODEL-ONLY (skill applies only to ML model files; none present or reachable in this target).
- No candidate, no fingerprint-able sink. No secret/config/race/business-logic issue discovered in this round.
