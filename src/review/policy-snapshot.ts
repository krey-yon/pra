export type PolicySnapshot = {
  baseSha: string;
  rules: readonly string[];
};

export function snapshotPolicyFromBase(baseSha: string, rules: readonly string[]): PolicySnapshot {
  return { baseSha, rules: [...rules] };
}

export function readRepoPolicyRules(files: readonly { path: string; body: string }[]): string[] {
  return files.filter((file) => file.path.startsWith(".pr-agent/")).map((file) => file.body);
}
