const postgresUrlPassword = /postgres:\/\/([^:@\s]+):([^@\s]+)@/g;
const githubToken = /(?:github_pat_|ghp_)[A-Za-z0-9]+/g;
const pemBlock = /-----BEGIN [^\r\n-]+-----[\s\S]*?-----END [^\r\n-]+-----/g;

export function redactSecrets(text: string): string {
  return redactPemBlocks(redactGithubTokens(redactPostgresPasswords(text)));
}

function redactPostgresPasswords(text: string): string {
  return text.replaceAll(postgresUrlPassword, "postgres://$1:redacted@");
}

function redactGithubTokens(text: string): string {
  return text.replaceAll(githubToken, "redacted");
}

function redactPemBlocks(text: string): string {
  return text.replaceAll(pemBlock, "redacted");
}
