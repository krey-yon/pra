export type AccessDecision = "granted" | "denied" | "unknown";

export type InstallationCapabilities = {
  installationId: string;
  contents: AccessDecision;
  pullRequests: AccessDecision;
  checks: AccessDecision;
};

export function essentialAccessDenied(capabilities: InstallationCapabilities): boolean {
  return capabilities.contents === "denied" || capabilities.pullRequests === "denied";
}

export function shouldSkipCheckout(capabilities: InstallationCapabilities): boolean {
  return essentialAccessDenied(capabilities);
}

export function startReviewPreflight(capabilities: InstallationCapabilities): "start" | "skip" {
  return shouldSkipCheckout(capabilities) ? "skip" : "start";
}
