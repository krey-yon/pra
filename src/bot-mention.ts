export function parseBotMention(body: string, botLogin: string): string | null {
  if (botLogin.length === 0) {
    return null;
  }
  const mention = `@${botLogin}`;
  let from = 0;
  while (from < body.length) {
    const index = body.indexOf(mention, from);
    if (index === -1) {
      return null;
    }
    const after = index + mention.length;
    if (isBoundaryBefore(body, index) && isBoundaryAfter(body, after)) {
      return body.slice(after).trim();
    }
    from = index + 1;
  }
  return null;
}

function isBoundaryBefore(body: string, index: number): boolean {
  if (index === 0) {
    return true;
  }
  return isWhitespace(body.charAt(index - 1));
}

function isBoundaryAfter(body: string, index: number): boolean {
  if (index >= body.length) {
    return true;
  }
  const next = body.charAt(index);
  if (isWhitespace(next)) {
    return true;
  }
  if (next === "-" || isAsciiLetterOrDigit(next)) {
    return false;
  }
  return isPunctuation(next);
}

function isAsciiLetterOrDigit(char: string): boolean {
  return /^[A-Za-z0-9]$/.test(char);
}

function isWhitespace(char: string): boolean {
  return /^\s$/u.test(char);
}

function isPunctuation(char: string): boolean {
  return /^\p{P}$/u.test(char);
}
