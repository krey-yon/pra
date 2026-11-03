export type VerifyMode = "off" | "manual" | "auto";
export type TriageMode = "off" | "manual";

export function queueVerifyOnSynchronize(mode: VerifyMode): "queue" | "refuse" {
  return mode === "auto" ? "queue" : "refuse";
}

export function parseVerify(text: string): boolean {
  return /^\/verify\b/m.test(text);
}

export function parseTriage(text: string): "preview" | "all" | "triage" | null {
  if (/^\/triage\s+preview\b/m.test(text)) {
    return "preview";
  }
  if (/^\/triage\s+all\b/m.test(text)) {
    return "all";
  }
  if (/^\/triage\b/m.test(text)) {
    return "triage";
  }
  return null;
}

export function refuseTriagePush(_mode: TriageMode): "refuse" {
  return "refuse";
}

export function refuseWhenOff(mode: VerifyMode | TriageMode): boolean {
  return mode === "off";
}
