const postgresUrlPassword = /postgres(?:ql)?:\/\/([^:@\s]+):([^@\s]+)@/g;
const githubToken = /(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]+/g;
const awsAccessKey = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;
const anthropicOrOpenAiKey = /\bsk-(?:ant-[A-Za-z0-9_-]{16,}|proj-[A-Za-z0-9_-]{16,}|[A-Za-z0-9]{20,})\b/g;
const slackToken = /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g;
const stripeLiveKey = /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g;
const googleApiKey = /\bAIza[0-9A-Za-z_-]{35}\b/g;
const pemBlock = /-----BEGIN [^\r\n-]+-----[\s\S]*?-----END [^\r\n-]+-----/g;

export function redactSecrets(text: string): string {
  return text
    .replaceAll(postgresUrlPassword, (match, user: string) => {
      const scheme = match.startsWith("postgresql://") ? "postgresql" : "postgres";
      return `${scheme}://${user}:redacted@`;
    })
    .replaceAll(pemBlock, "redacted")
    .replaceAll(githubToken, "redacted")
    .replaceAll(awsAccessKey, "redacted")
    .replaceAll(anthropicOrOpenAiKey, "redacted")
    .replaceAll(slackToken, "redacted")
    .replaceAll(stripeLiveKey, "redacted")
    .replaceAll(googleApiKey, "redacted");
}
