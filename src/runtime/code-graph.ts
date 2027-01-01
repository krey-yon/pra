export type CodeToken = {
  kind: "ident" | "punct" | "keyword";
  value: string;
  line: number;
  col: number;
};

export type CodeSymbolDecl = {
  name: string;
  kind: "function" | "method" | "class" | "interface" | "type";
  startLine: number;
  endLine: number;
  exported: boolean;
  signature: string;
};

export type CodeImportBinding = {
  localName: string;
  importedName: string;
  source: string;
  line: number;
};

export type CodeReference = {
  symbol: string;
  line: number;
  kind: "call" | "new" | "import" | "type_ref" | "reference";
  callerSymbol?: string;
  snippet: string;
};

export type FileCodeGraph = {
  path: string;
  language: string;
  symbols: CodeSymbolDecl[];
  imports: CodeImportBinding[];
  references: CodeReference[];
};

const VALID_SYMBOL_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const PUNCT_CHARS = new Set(["{", "}", "(", ")", ":", ".", "<", ">", ";", ",", "=", "[", "]"]);
const REGEX_PRECEDING_PUNCT = new Set(["=", "(", "[", ",", ":", ";", "{", "}", "?", "!", "&", "|"]);
const REGEX_PRECEDING_KEYWORDS = new Set(["return", "case", "throw", "in", "of", "yield", "await"]);
const CONTROL_KEYWORDS = new Set([
  "if",
  "else",
  "elif",
  "for",
  "while",
  "do",
  "switch",
  "match",
  "when",
  "select",
  "case",
  "default",
  "catch",
  "except",
  "finally",
  "try",
  "with",
  "return",
  "throw",
  "raise",
  "new",
  "delete",
  "typeof",
  "instanceof",
  "sizeof",
  "alignof",
  "loop",
  "unsafe",
  "defer",
  "go",
  "assert",
]);

const HASH_COMMENT_LANGUAGES = new Set([
  "python",
  "ruby",
  "shell",
  "yaml",
  "toml",
  "dockerfile",
  "perl",
  "r",
]);

const JS_TS_KEYWORDS = new Set([
  "abstract",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "declare",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "infer",
  "instanceof",
  "interface",
  "keyof",
  "let",
  "module",
  "namespace",
  "new",
  "null",
  "of",
  "override",
  "private",
  "protected",
  "public",
  "readonly",
  "return",
  "satisfies",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

const PYTHON_KEYWORDS = new Set([
  "and",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "False",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "None",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "True",
  "try",
  "while",
  "with",
  "yield",
]);

const GO_KEYWORDS = new Set([
  "break",
  "case",
  "chan",
  "const",
  "continue",
  "default",
  "defer",
  "else",
  "fallthrough",
  "false",
  "for",
  "func",
  "go",
  "goto",
  "if",
  "import",
  "interface",
  "map",
  "nil",
  "package",
  "range",
  "return",
  "select",
  "struct",
  "switch",
  "true",
  "type",
  "var",
]);

const RUST_KEYWORDS = new Set([
  "async",
  "await",
  "break",
  "const",
  "continue",
  "crate",
  "dyn",
  "else",
  "enum",
  "extern",
  "false",
  "fn",
  "for",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "match",
  "mod",
  "move",
  "mut",
  "pub",
  "ref",
  "return",
  "Self",
  "self",
  "static",
  "struct",
  "super",
  "trait",
  "true",
  "type",
  "unsafe",
  "use",
  "where",
  "while",
]);

const GENERAL_C_LIKE_KEYWORDS = new Set([
  "abstract",
  "async",
  "auto",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "constexpr",
  "continue",
  "default",
  "def",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "extern",
  "false",
  "final",
  "finally",
  "for",
  "fun",
  "func",
  "if",
  "implements",
  "import",
  "in",
  "inline",
  "interface",
  "internal",
  "let",
  "match",
  "namespace",
  "new",
  "nil",
  "null",
  "object",
  "override",
  "package",
  "private",
  "protected",
  "protocol",
  "public",
  "readonly",
  "return",
  "sealed",
  "static",
  "struct",
  "super",
  "switch",
  "template",
  "this",
  "throw",
  "throws",
  "trait",
  "true",
  "try",
  "type",
  "typedef",
  "typename",
  "using",
  "val",
  "var",
  "virtual",
  "void",
  "when",
  "where",
  "while",
]);

function detectLanguage(filePath?: string): string {
  if (!filePath) return "typescript";
  const lower = filePath.toLowerCase();
  const base = lower.slice(lower.lastIndexOf("/") + 1);
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile";
  const dot = base.lastIndexOf(".");
  if (dot === -1) return "unknown";
  const ext = base.slice(dot);
  switch (ext) {
    case ".ts":
    case ".tsx":
    case ".mts":
    case ".cts":
      return "typescript";
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return "javascript";
    case ".py":
      return "python";
    case ".go":
      return "go";
    case ".rs":
      return "rust";
    case ".java":
      return "java";
    case ".kt":
    case ".kts":
      return "kotlin";
    case ".cs":
      return "csharp";
    case ".c":
    case ".h":
      return "c";
    case ".cc":
    case ".cpp":
    case ".cxx":
    case ".hpp":
    case ".hh":
    case ".hxx":
      return "cpp";
    case ".swift":
      return "swift";
    case ".scala":
      return "scala";
    case ".rb":
      return "ruby";
    case ".sh":
    case ".bash":
    case ".zsh":
      return "shell";
    case ".yml":
    case ".yaml":
      return "yaml";
    case ".toml":
      return "toml";
    case ".pl":
      return "perl";
    case ".r":
      return "r";
    default:
      return "unknown";
  }
}

function keywordsForLanguage(language: string): ReadonlySet<string> {
  if (language === "typescript" || language === "javascript") return JS_TS_KEYWORDS;
  if (language === "python") return PYTHON_KEYWORDS;
  if (language === "go") return GO_KEYWORDS;
  if (language === "rust") return RUST_KEYWORDS;
  return GENERAL_C_LIKE_KEYWORDS;
}

function isIdentStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 36 // $
  );
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

/**
 * Tokenizes source code into identifiers, keywords, and punctuation while skipping
 * comments and string literals and preserving exact 1-based line and column positions.
 */
export function tokenizeCode(source: string, filePath?: string): CodeToken[] {
  const language = detectLanguage(filePath);
  const hashComments = HASH_COMMENT_LANGUAGES.has(language);
  const keywords = keywordsForLanguage(language);
  const tokens: CodeToken[] = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  let col = 1;
  let openBraces = 0;
  const templateBraceDepths: number[] = [];

  function advanceNewline(): void {
    if (source[i] === "\r" && source[i + 1] === "\n") {
      i += 2;
    } else {
      i += 1;
    }
    line += 1;
    col = 1;
  }

  function advanceChar(): void {
    const ch = source[i];
    if (ch === "\n" || ch === "\r") {
      advanceNewline();
    } else {
      i += 1;
      col += 1;
    }
  }

  function skipLineComment(): void {
    while (i < len && source[i] !== "\n" && source[i] !== "\r") {
      i += 1;
      col += 1;
    }
  }

  function skipBlockComment(): void {
    i += 2;
    col += 2;
    while (i < len) {
      if (source[i] === "*" && source[i + 1] === "/") {
        i += 2;
        col += 2;
        return;
      }
      advanceChar();
    }
  }

  function skipTripleQuoted(quote: string): void {
    i += 3;
    col += 3;
    while (i < len) {
      const ch = source[i];
      if (ch === "\\") {
        i += 1;
        col += 1;
        if (i < len) advanceChar();
        continue;
      }
      if (ch === quote && source[i + 1] === quote && source[i + 2] === quote) {
        i += 3;
        col += 3;
        return;
      }
      advanceChar();
    }
  }

  function skipSingleLineString(quote: string): void {
    i += 1;
    col += 1;
    while (i < len) {
      const ch = source[i];
      if (ch === "\n" || ch === "\r") return;
      if (ch === "\\") {
        i += 1;
        col += 1;
        if (i < len) advanceChar();
        continue;
      }
      if (ch === quote) {
        i += 1;
        col += 1;
        return;
      }
      i += 1;
      col += 1;
    }
  }

  function skipRawBacktickString(): void {
    i += 1;
    col += 1;
    while (i < len) {
      if (source[i] === "`") {
        i += 1;
        col += 1;
        return;
      }
      advanceChar();
    }
  }

  function scanTemplateSegment(): void {
    // Assumes caller is positioned on opening '`' or closing '}' of a '${...}' interpolation.
    i += 1;
    col += 1;
    while (i < len) {
      const ch = source[i];
      if (ch === "\\") {
        i += 1;
        col += 1;
        if (i < len) advanceChar();
        continue;
      }
      if (ch === "`") {
        i += 1;
        col += 1;
        return;
      }
      if (ch === "$" && source[i + 1] === "{") {
        i += 2;
        col += 2;
        templateBraceDepths.push(openBraces);
        openBraces += 1;
        return;
      }
      advanceChar();
    }
  }

  function trySkipRegexLiteral(): boolean {
    let j = i + 1;
    let inCharClass = false;
    while (j < len) {
      const ch = source[j];
      if (ch === "\n" || ch === "\r") return false;
      if (ch === "\\") {
        j += 2;
        continue;
      }
      if (ch === "[") {
        inCharClass = true;
        j += 1;
        continue;
      }
      if (ch === "]") {
        inCharClass = false;
        j += 1;
        continue;
      }
      if (ch === "/" && !inCharClass) {
        j += 1;
        while (j < len && isIdentPart(source.charCodeAt(j))) j += 1;
        col += j - i;
        i = j;
        return true;
      }
      j += 1;
    }
    return false;
  }

  function skipRustSingleQuote(): void {
    // Handle char literal '\x' or 'x' vs lifetime 'a / 'static.
    if (source[i + 1] === "\\") {
      let j = i + 2;
      const maxEnd = Math.min(len, i + 14);
      while (j < maxEnd && source[j] !== "\n" && source[j] !== "\r") {
        if (source[j] === "'") {
          col += j + 1 - i;
          i = j + 1;
          return;
        }
        j += 1;
      }
    } else if (i + 2 < len && source[i + 2] === "'") {
      i += 3;
      col += 3;
      return;
    } else if (i + 1 < len && isIdentStart(source.charCodeAt(i + 1))) {
      let j = i + 2;
      while (j < len && isIdentPart(source.charCodeAt(j))) j += 1;
      col += j - i;
      i = j;
      return;
    }
    i += 1;
    col += 1;
  }

  function canStartRegex(): boolean {
    if (language !== "typescript" && language !== "javascript") return false;
    const prev = tokens[tokens.length - 1];
    if (!prev) return true;
    if (prev.kind === "punct" && REGEX_PRECEDING_PUNCT.has(prev.value)) return true;
    if (prev.kind === "keyword" && REGEX_PRECEDING_KEYWORDS.has(prev.value)) return true;
    return false;
  }

  while (i < len) {
    const ch = source[i]!;
    if (ch === "\n" || ch === "\r") {
      advanceNewline();
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\f" || ch === "\v") {
      i += 1;
      col += 1;
      continue;
    }

    // Comments
    if (hashComments && ch === "#") {
      skipLineComment();
      continue;
    }
    if (!hashComments && ch === "/") {
      const next = source[i + 1];
      if (next === "/") {
        skipLineComment();
        continue;
      }
      if (next === "*") {
        skipBlockComment();
        continue;
      }
      if (canStartRegex() && trySkipRegexLiteral()) {
        continue;
      }
    }

    // Strings
    if (language === "python" && (ch === '"' || ch === "'")) {
      if (source[i + 1] === ch && source[i + 2] === ch) {
        skipTripleQuoted(ch);
        continue;
      }
      skipSingleLineString(ch);
      continue;
    }
    if (language === "rust" && ch === "'") {
      skipRustSingleQuote();
      continue;
    }
    if (ch === '"' || ch === "'") {
      skipSingleLineString(ch);
      continue;
    }
    if (ch === "`") {
      if (language === "typescript" || language === "javascript") {
        scanTemplateSegment();
      } else {
        skipRawBacktickString();
      }
      continue;
    }

    // Braces (with template interpolation resume)
    if (ch === "{") {
      openBraces += 1;
      tokens.push({ kind: "punct", value: "{", line, col });
      i += 1;
      col += 1;
      continue;
    }
    if (ch === "}") {
      const top = templateBraceDepths[templateBraceDepths.length - 1];
      if (top !== undefined && openBraces - 1 === top) {
        templateBraceDepths.pop();
        openBraces -= 1;
        scanTemplateSegment();
        continue;
      }
      if (openBraces > 0) openBraces -= 1;
      tokens.push({ kind: "punct", value: "}", line, col });
      i += 1;
      col += 1;
      continue;
    }

    // Identifiers & keywords
    const code = source.charCodeAt(i);
    if (isIdentStart(code)) {
      const startLine = line;
      const startCol = col;
      const startIdx = i;
      i += 1;
      col += 1;
      while (i < len && isIdentPart(source.charCodeAt(i))) {
        i += 1;
        col += 1;
      }
      const value = source.slice(startIdx, i);
      tokens.push({
        kind: keywords.has(value) ? "keyword" : "ident",
        value,
        line: startLine,
        col: startCol,
      });
      continue;
    }

    // Punctuation
    if (PUNCT_CHARS.has(ch)) {
      tokens.push({ kind: "punct", value: ch, line, col });
    }
    i += 1;
    col += 1;
  }

  return tokens;
}

type InternalSymbolDecl = CodeSymbolDecl & {
  nameCol: number;
  isImpl?: boolean;
};

type BraceScopeEntry = {
  decl?: InternalSymbolDecl;
  scopeKind: "class" | "impl" | "function" | "other";
  braceDepth: number;
};

type PythonScopeEntry = {
  decl: InternalSymbolDecl;
  indent: number;
};

function cap(text: string, maxLen: number): string {
  const trimmed = text.trim();
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 3)}...` : trimmed;
}

function lineIndent(rawLine: string): number {
  let indent = 0;
  for (let i = 0; i < rawLine.length; i++) {
    const ch = rawLine[i];
    if (ch === " ") indent += 1;
    else if (ch === "\t") indent += 4;
    else break;
  }
  return indent;
}

function isFollowedByGenericCall(tokens: readonly CodeToken[], index: number): boolean {
  if (tokens[index + 1]?.value !== "<") return false;
  let angleDepth = 0;
  const limit = Math.min(tokens.length, index + 34);
  for (let j = index + 1; j < limit; j++) {
    const val = tokens[j]!.value;
    if (val === ";" || val === "{" || val === "}") return false;
    if (val === "<") angleDepth += 1;
    else if (val === ">") {
      angleDepth -= 1;
      if (angleDepth === 0) {
        return tokens[j + 1]?.value === "(";
      }
    }
  }
  return false;
}

function findMatchingClose(
  tokens: readonly CodeToken[],
  startIndex: number,
  open: string,
  close: string,
): number {
  let depth = 0;
  for (let j = startIndex; j < tokens.length; j++) {
    const val = tokens[j]!.value;
    if (val === open) depth += 1;
    else if (val === close) {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return -1;
}

function isNameToken(tok: CodeToken | undefined): tok is CodeToken {
  return Boolean(tok && tok.kind !== "punct" && !CONTROL_KEYWORDS.has(tok.value));
}

function firstTokenOnLine(
  tokensByLine: ReadonlyMap<number, readonly CodeToken[]>,
  lineNum: number,
): CodeToken | undefined {
  return tokensByLine.get(lineNum)?.[0];
}

function extractImports(
  language: string,
  lines: readonly string[],
  tokens: readonly CodeToken[],
): { imports: CodeImportBinding[]; importLines: Set<number> } {
  const imports: CodeImportBinding[] = [];
  const importLines = new Set<number>();
  const tokensByLine = new Map<number, CodeToken[]>();
  for (const tok of tokens) {
    let arr = tokensByLine.get(tok.line);
    if (!arr) {
      arr = [];
      tokensByLine.set(tok.line, arr);
    }
    arr.push(tok);
  }

  if (language === "typescript" || language === "javascript") {
    let idx = 0;
    while (idx < lines.length) {
      const startLine = idx + 1;
      const firstTok = firstTokenOnLine(tokensByLine, startLine);
      const raw = lines[idx]!;
      const trimmed = raw.trim();
      if (
        firstTok?.kind === "keyword" &&
        firstTok.value === "import" &&
        /^import\b/.test(trimmed) &&
        !/^import\s*\(/.test(trimmed)
      ) {
        const startLine = idx + 1;
        let combined = trimmed;
        let endIdx = idx;
        while (
          endIdx + 1 < lines.length &&
          !combined.includes(";") &&
          !/\bfrom\s+["'][^"']+["']/.test(combined) &&
          !/^import\s+["'][^"']+["']/.test(combined)
        ) {
          endIdx += 1;
          combined += ` ${lines[endIdx]!.trim()}`;
        }
        for (let l = startLine; l <= endIdx + 1; l++) importLines.add(l);
        const fromMatch =
          /^import\s+(?:type\s+)?([\s\S]+?)\s+from\s+["']([^"']+)["']/.exec(combined);
        if (fromMatch) {
          const clause = fromMatch[1]!.trim();
          const source = fromMatch[2]!;
          const nsMatch = /^\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(clause);
          if (nsMatch) {
            imports.push({
              localName: nsMatch[1]!,
              importedName: "*",
              source,
              line: startLine,
            });
          } else {
            const braceMatch = /\{([^}]*)\}/.exec(clause);
            const beforeBrace = braceMatch
              ? clause.slice(0, braceMatch.index).replace(/,\s*$/, "").trim()
              : clause;
            if (beforeBrace && VALID_SYMBOL_RE.test(beforeBrace)) {
              imports.push({
                localName: beforeBrace,
                importedName: "default",
                source,
                line: startLine,
              });
            }
            if (braceMatch) {
              for (const part of braceMatch[1]!.split(",")) {
                const cleaned = part.trim().replace(/^type\s+/, "").trim();
                if (!cleaned) continue;
                const asMatch =
                  /^([A-Za-z_$][A-Za-z0-9_$]*)\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(cleaned);
                if (asMatch) {
                  imports.push({
                    importedName: asMatch[1]!,
                    localName: asMatch[2]!,
                    source,
                    line: startLine,
                  });
                } else if (VALID_SYMBOL_RE.test(cleaned)) {
                  imports.push({
                    importedName: cleaned,
                    localName: cleaned,
                    source,
                    line: startLine,
                  });
                }
              }
            }
          }
        }
        idx = endIdx + 1;
        continue;
      }
      idx += 1;
    }
    return { imports, importLines };
  }

  if (language === "python") {
    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const firstTok = firstTokenOnLine(tokensByLine, lineNum);
      if (
        firstTok?.kind !== "keyword" ||
        (firstTok.value !== "from" && firstTok.value !== "import")
      ) {
        continue;
      }
      const trimmed = lines[i]!.trim();
      const fromMatch = /^from\s+(\.*[\w.]*)\s+import\s+(.+)$/.exec(trimmed);
      if (fromMatch) {
        importLines.add(lineNum);
        const source = fromMatch[1]!;
        let rest = fromMatch[2]!.replace(/#.*$/, "").trim();
        let endIdx = i;
        if (rest.startsWith("(") && !rest.includes(")")) {
          while (endIdx + 1 < lines.length && !rest.includes(")")) {
            endIdx += 1;
            importLines.add(endIdx + 1);
            rest += ` ${lines[endIdx]!.replace(/#.*$/, "").trim()}`;
          }
        }
        rest = rest.replace(/^\(|\)$/g, "");
        for (const part of rest.split(",")) {
          const item = part.trim();
          if (!item || item === "*") continue;
          const asMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(item);
          if (asMatch) {
            imports.push({
              importedName: asMatch[1]!,
              localName: asMatch[2]!,
              source,
              line: lineNum,
            });
          } else if (VALID_SYMBOL_RE.test(item)) {
            imports.push({
              importedName: item,
              localName: item,
              source,
              line: lineNum,
            });
          }
        }
        i = endIdx;
        continue;
      }
      const impMatch = /^import\s+([^#]+)$/.exec(trimmed);
      if (impMatch) {
        importLines.add(lineNum);
        for (const part of impMatch[1]!.split(",")) {
          const item = part.trim();
          const asMatch = /^([\w.]+)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(item);
          if (asMatch) {
            const fullMod = asMatch[1]!;
            const tail = fullMod.split(".").pop() ?? fullMod;
            imports.push({
              importedName: tail,
              localName: asMatch[2]!,
              source: fullMod,
              line: lineNum,
            });
          } else if (/^[\w.]+$/.test(item)) {
            const localName = item.split(".")[0]!;
            imports.push({
              importedName: item,
              localName,
              source: item,
              line: lineNum,
            });
          }
        }
      }
    }
    return { imports, importLines };
  }

  if (language === "rust") {
    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const firstTok = firstTokenOnLine(tokensByLine, lineNum);
      if (
        firstTok?.kind !== "keyword" ||
        (firstTok.value !== "use" && firstTok.value !== "pub")
      ) {
        continue;
      }
      const trimmed = lines[i]!.trim();
      const useMatch = /^(?:pub(?:\s*\([^)]*\))?\s+)?use\s+(.+);$/.exec(trimmed);
      if (!useMatch) continue;
      importLines.add(lineNum);
      const pathExpr = useMatch[1]!.trim();
      const groupMatch = /^([\w:]+)::\{([^}]+)\}$/.exec(pathExpr);
      if (groupMatch) {
        const source = groupMatch[1]!;
        for (const part of groupMatch[2]!.split(",")) {
          const item = part.trim();
          if (!item || item === "self") continue;
          const asMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(item);
          if (asMatch) {
            imports.push({
              importedName: asMatch[1]!,
              localName: asMatch[2]!,
              source,
              line: lineNum,
            });
          } else if (VALID_SYMBOL_RE.test(item)) {
            imports.push({
              importedName: item,
              localName: item,
              source,
              line: lineNum,
            });
          }
        }
      } else {
        const asMatch = /^([\w:]+)::([A-Za-z_][A-Za-z0-9_]*)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(
          pathExpr,
        );
        if (asMatch) {
          imports.push({
            importedName: asMatch[2]!,
            localName: asMatch[3]!,
            source: asMatch[1]!,
            line: lineNum,
          });
        } else {
          const simpleMatch = /^([\w:]+)::([A-Za-z_][A-Za-z0-9_*]*)$/.exec(pathExpr);
          if (simpleMatch && simpleMatch[2] !== "*") {
            imports.push({
              importedName: simpleMatch[2]!,
              localName: simpleMatch[2]!,
              source: simpleMatch[1]!,
              line: lineNum,
            });
          }
        }
      }
    }
    return { imports, importLines };
  }

  // Track import lines for Go/Java/Kotlin/C#/etc. so references on those lines are classified as "import".
  for (const tok of tokens) {
    if (tok.kind === "keyword" && (tok.value === "import" || tok.value === "using")) {
      importLines.add(tok.line);
    }
  }
  return { imports, importLines };
}

function lineHasModifierBefore(
  tokens: readonly CodeToken[],
  declLine: number,
  endIndex: number,
  modifier: string,
): boolean {
  for (let j = endIndex - 1; j >= 0; j--) {
    const tok = tokens[j]!;
    if (tok.line !== declLine) break;
    if (tok.value === ";" || tok.value === "{" || tok.value === "}") break;
    if (tok.value === modifier) return true;
  }
  return false;
}

function extractDeclarations(
  language: string,
  lines: readonly string[],
  tokens: readonly CodeToken[],
): { symbols: InternalSymbolDecl[]; declTokenKeys: Set<string> } {
  const symbols: InternalSymbolDecl[] = [];
  const declTokenKeys = new Set<string>();
  const totalLines = Math.max(1, lines.length);

  function addDecl(
    nameTok: CodeToken,
    kind: CodeSymbolDecl["kind"],
    exported: boolean,
  ): InternalSymbolDecl {
    const rawLine = lines[nameTok.line - 1] ?? "";
    const decl: InternalSymbolDecl = {
      name: nameTok.value,
      kind,
      startLine: nameTok.line,
      endLine: nameTok.line,
      exported,
      signature: cap(rawLine, 160),
      nameCol: nameTok.col,
    };
    symbols.push(decl);
    declTokenKeys.add(`${nameTok.line}:${nameTok.col}`);
    return decl;
  }

  if (language === "python") {
    const scopeStack: PythonScopeEntry[] = [];
    let lastNonEmptyLine = 1;

    function closeToIndent(indent: number, closeLine: number): void {
      while (scopeStack.length > 0 && scopeStack[scopeStack.length - 1]!.indent >= indent) {
        const popped = scopeStack.pop()!;
        popped.decl.endLine = Math.max(popped.decl.startLine, closeLine);
      }
    }

    const tokensByLine = new Map<number, CodeToken[]>();
    for (const tok of tokens) {
      let arr = tokensByLine.get(tok.line);
      if (!arr) {
        arr = [];
        tokensByLine.set(tok.line, arr);
      }
      arr.push(tok);
    }

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const lineNum = lineIdx + 1;
      const lineToks = tokensByLine.get(lineNum);
      if (!lineToks || lineToks.length === 0) continue;

      const indent = lineIndent(lines[lineIdx]!);
      closeToIndent(indent, lastNonEmptyLine);

      const first = lineToks[0]!;
      if (first.value === "class" && isNameToken(lineToks[1])) {
        const nameTok = lineToks[1]!;
        const decl = addDecl(nameTok, "class", !nameTok.value.startsWith("_"));
        scopeStack.push({ decl, indent });
      } else if (first.value === "def" && isNameToken(lineToks[1])) {
        const nameTok = lineToks[1]!;
        const inClass = scopeStack.some((s) => s.decl.kind === "class");
        const decl = addDecl(
          nameTok,
          inClass ? "method" : "function",
          !nameTok.value.startsWith("_"),
        );
        scopeStack.push({ decl, indent });
      } else if (
        first.value === "async" &&
        lineToks[1]?.value === "def" &&
        isNameToken(lineToks[2])
      ) {
        const nameTok = lineToks[2]!;
        const inClass = scopeStack.some((s) => s.decl.kind === "class");
        const decl = addDecl(
          nameTok,
          inClass ? "method" : "function",
          !nameTok.value.startsWith("_"),
        );
        scopeStack.push({ decl, indent });
      }

      lastNonEmptyLine = lineNum;
    }

    closeToIndent(-1, lastNonEmptyLine || totalLines);
    return { symbols, declTokenKeys };
  }

  // Brace-scoped languages (TS/JS, Go, Rust, Java, Kotlin, C#, C/C++, Swift, Scala, unknown)
  let braceDepth = 0;
  let parenDepth = 0;
  const scopeStack: BraceScopeEntry[] = [];
  let pendingScope: { decl?: InternalSymbolDecl; scopeKind: BraceScopeEntry["scopeKind"] } | null =
    null;

  function insideClassOrImpl(): BraceScopeEntry["scopeKind"] | null {
    for (let s = scopeStack.length - 1; s >= 0; s--) {
      const kind = scopeStack[s]!.scopeKind;
      if (kind === "class" || kind === "impl") return kind;
      if (kind === "function") return null;
    }
    return null;
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];

    if (tok.kind === "punct") {
      if (tok.value === "(") {
        parenDepth += 1;
      } else if (tok.value === ")") {
        if (parenDepth > 0) parenDepth -= 1;
      } else if (tok.value === "{") {
        braceDepth += 1;
        // Bind pending declaration's body brace when outside parameter parens and inline TS return types.
        const isInlineReturnType =
          pendingScope?.scopeKind === "function" && prev?.value === ":";
        if (pendingScope && parenDepth === 0 && !isInlineReturnType) {
          scopeStack.push({
            decl: pendingScope.decl,
            scopeKind: pendingScope.scopeKind,
            braceDepth,
          });
          pendingScope = null;
        }
      } else if (tok.value === "}") {
        const top = scopeStack[scopeStack.length - 1];
        if (top && top.braceDepth === braceDepth) {
          scopeStack.pop();
          if (top.decl) {
            top.decl.endLine = Math.max(top.decl.startLine, tok.line);
          }
        }
        if (braceDepth > 0) braceDepth -= 1;
      } else if (tok.value === ";" && parenDepth === 0 && pendingScope) {
        // Semicolon ended a non-body declaration (e.g. `declare function ...;` or `type Foo = bar;`).
        pendingScope = null;
      }
      continue;
    }

    if (parenDepth > 0) continue;

    // --- TypeScript / JavaScript ---
    if (language === "typescript" || language === "javascript") {
      if (tok.value === "function" && isNameToken(next)) {
        const exported = lineHasModifierBefore(tokens, tok.line, i, "export");
        const decl = addDecl(next, "function", exported);
        pendingScope = { decl, scopeKind: "function" };
        i += 1;
        continue;
      }
      if (tok.value === "class" && isNameToken(next)) {
        const exported = lineHasModifierBefore(tokens, tok.line, i, "export");
        const decl = addDecl(next, "class", exported);
        pendingScope = { decl, scopeKind: "class" };
        i += 1;
        continue;
      }
      if (tok.value === "interface" && isNameToken(next)) {
        const exported = lineHasModifierBefore(tokens, tok.line, i, "export");
        const decl = addDecl(next, "interface", exported);
        pendingScope = { decl, scopeKind: "other" };
        i += 1;
        continue;
      }
      if (tok.value === "type" && isNameToken(next)) {
        const afterName = tokens[i + 2];
        if (afterName?.value === "=" || afterName?.value === "<") {
          const exported = lineHasModifierBefore(tokens, tok.line, i, "export");
          const decl = addDecl(next, "type", exported);
          pendingScope = { decl, scopeKind: "other" };
          i += 1;
          continue;
        }
      }
      if (
        (tok.value === "const" || tok.value === "let") &&
        isNameToken(next) &&
        lineHasModifierBefore(tokens, tok.line, i, "export")
      ) {
        const nameTok = next;
        let eqIdx = -1;
        for (let j = i + 2; j < Math.min(tokens.length, i + 24); j++) {
          const t = tokens[j]!;
          if (t.value === ";" || (t.line > nameTok.line && t.value === "=")) {
            if (t.value === "=") eqIdx = j;
            break;
          }
          if (t.value === "=") {
            eqIdx = j;
            break;
          }
        }
        const decl = addDecl(nameTok, "function", true);
        // Check if RHS is an arrow/function expression or object literal with body brace on this decl.
        if (eqIdx !== -1) {
          const rhsFirst = tokens[eqIdx + 1];
          const isFuncExpr = rhsFirst?.value === "function" || (rhsFirst?.value === "async" && tokens[eqIdx + 2]?.value === "function");
          let isArrow = false;
          let pDepth = 0;
          let bDepth = 0;
          for (let j = eqIdx + 1; j < Math.min(tokens.length, eqIdx + 40); j++) {
            const t = tokens[j]!;
            if (t.value === "(") pDepth += 1;
            else if (t.value === ")" && pDepth > 0) pDepth -= 1;
            else if (t.value === "{") {
              if (pDepth === 0 && bDepth === 0) break;
              bDepth += 1;
            } else if (t.value === "}" && bDepth > 0) bDepth -= 1;
            else if (t.value === ";" && pDepth === 0 && bDepth === 0) break;
            else if (
              t.value === "=" &&
              tokens[j + 1]?.value === ">" &&
              pDepth === 0 &&
              bDepth === 0
            ) {
              isArrow = true;
              break;
            }
          }
          if (isFuncExpr || isArrow) {
            pendingScope = { decl, scopeKind: "function" };
          }
        }
        i += 1;
        continue;
      }

      // Class methods inside a class body
      if (
        insideClassOrImpl() === "class" &&
        tok.kind === "ident" &&
        !CONTROL_KEYWORDS.has(tok.value) &&
        next?.value === "(" &&
        (prev?.value === undefined ||
          prev.value === ";" ||
          prev.value === "{" ||
          prev.value === "}" ||
          prev.line < tok.line ||
          ["public", "private", "protected", "static", "readonly", "override", "async", "get", "set"].includes(
            prev.value,
          ))
      ) {
        const closeParen = findMatchingClose(tokens, i + 1, "(", ")");
        if (closeParen !== -1) {
          let probe = closeParen + 1;
          while (probe < tokens.length && tokens[probe]!.value !== "{" && tokens[probe]!.value !== ";") {
            if (tokens[probe]!.line > tok.line + 4) break;
            probe += 1;
          }
          if (tokens[probe]?.value === "{") {
            const isPrivate = lineHasModifierBefore(tokens, tok.line, i, "private");
            const decl = addDecl(tok, "method", !isPrivate);
            pendingScope = { decl, scopeKind: "function" };
            continue;
          }
        }
      }
      continue;
    }

    // --- Go ---
    if (language === "go") {
      if (tok.value === "func") {
        let nameTok: CodeToken | undefined;
        let kind: CodeSymbolDecl["kind"] = "function";
        if (next?.value === "(") {
          const closeRecv = findMatchingClose(tokens, i + 1, "(", ")");
          if (closeRecv !== -1 && isNameToken(tokens[closeRecv + 1])) {
            nameTok = tokens[closeRecv + 1];
            kind = "method";
          }
        } else if (isNameToken(next)) {
          nameTok = next;
        }
        if (nameTok) {
          const exported = /^[A-Z]/.test(nameTok.value);
          const decl = addDecl(nameTok, kind, exported);
          pendingScope = { decl, scopeKind: "function" };
        }
        continue;
      }
      if (tok.value === "type" && isNameToken(next)) {
        const kindTok = tokens[i + 2];
        const kind: CodeSymbolDecl["kind"] =
          kindTok?.value === "interface"
            ? "interface"
            : kindTok?.value === "struct"
              ? "class"
              : "type";
        const exported = /^[A-Z]/.test(next.value);
        const decl = addDecl(next, kind, exported);
        pendingScope = {
          decl,
          scopeKind: kind === "class" ? "class" : "other",
        };
        i += 1;
        continue;
      }
      continue;
    }

    // --- Rust ---
    if (language === "rust") {
      const hasPub = () => {
        for (let j = i - 1; j >= 0; j--) {
          const t = tokens[j]!;
          if (t.line !== tok.line) break;
          if (t.value === ";" || t.value === "{" || t.value === "}") break;
          if (t.value === "pub") return true;
        }
        return false;
      };
      if (tok.value === "impl") {
        pendingScope = { scopeKind: "impl" };
        continue;
      }
      if (tok.value === "fn" && isNameToken(next)) {
        const inImpl = insideClassOrImpl() === "impl";
        const decl = addDecl(next, inImpl ? "method" : "function", hasPub());
        pendingScope = { decl, scopeKind: "function" };
        i += 1;
        continue;
      }
      if (tok.value === "struct" && isNameToken(next)) {
        const decl = addDecl(next, "class", hasPub());
        pendingScope = { decl, scopeKind: "class" };
        i += 1;
        continue;
      }
      if (tok.value === "trait" && isNameToken(next)) {
        const decl = addDecl(next, "interface", hasPub());
        pendingScope = { decl, scopeKind: "other" };
        i += 1;
        continue;
      }
      if ((tok.value === "enum" || tok.value === "type") && isNameToken(next)) {
        const decl = addDecl(next, "type", hasPub());
        pendingScope = { decl, scopeKind: "other" };
        i += 1;
        continue;
      }
      continue;
    }

    // --- Java / Kotlin / C# / C / C++ / Swift / Scala / other brace languages ---
    if ((tok.value === "class" || tok.value === "struct") && isNameToken(next)) {
      const isPrivate = lineHasModifierBefore(tokens, tok.line, i, "private");
      const isPublic = lineHasModifierBefore(tokens, tok.line, i, "public");
      const decl = addDecl(next, "class", isPublic || !isPrivate);
      pendingScope = { decl, scopeKind: "class" };
      i += 1;
      continue;
    }
    if (
      (tok.value === "interface" || tok.value === "trait" || tok.value === "protocol") &&
      isNameToken(next)
    ) {
      const isPrivate = lineHasModifierBefore(tokens, tok.line, i, "private");
      const isPublic = lineHasModifierBefore(tokens, tok.line, i, "public");
      const decl = addDecl(next, "interface", isPublic || !isPrivate);
      pendingScope = { decl, scopeKind: "other" };
      i += 1;
      continue;
    }
    if ((tok.value === "enum" || tok.value === "type") && isNameToken(next)) {
      const isPrivate = lineHasModifierBefore(tokens, tok.line, i, "private");
      const isPublic = lineHasModifierBefore(tokens, tok.line, i, "public");
      const decl = addDecl(next, "type", isPublic || !isPrivate);
      pendingScope = { decl, scopeKind: "other" };
      i += 1;
      continue;
    }
    if (
      (tok.value === "fun" || tok.value === "func" || tok.value === "def") &&
      isNameToken(next)
    ) {
      const isPrivate = lineHasModifierBefore(tokens, tok.line, i, "private");
      const inClass = insideClassOrImpl() === "class";
      const decl = addDecl(next, inClass ? "method" : "function", !isPrivate);
      pendingScope = { decl, scopeKind: "function" };
      i += 1;
      continue;
    }
    if (
      tok.kind === "ident" &&
      !CONTROL_KEYWORDS.has(tok.value) &&
      next?.value === "(" &&
      prev &&
      prev.kind !== "punct" &&
      prev.value !== "new" &&
      prev.value !== "return" &&
      prev.value !== "throw" &&
      prev.line === tok.line
    ) {
      const closeParen = findMatchingClose(tokens, i + 1, "(", ")");
      if (closeParen !== -1) {
        let probe = closeParen + 1;
        while (
          probe < tokens.length &&
          tokens[probe]!.value !== "{" &&
          tokens[probe]!.value !== ";"
        ) {
          if (tokens[probe]!.line > tok.line + 3) break;
          probe += 1;
        }
        if (tokens[probe]?.value === "{") {
          const isPrivate = lineHasModifierBefore(tokens, tok.line, i, "private");
          const isPublic = lineHasModifierBefore(tokens, tok.line, i, "public");
          const inClass = insideClassOrImpl() === "class";
          const decl = addDecl(tok, inClass ? "method" : "function", isPublic || !isPrivate);
          pendingScope = { decl, scopeKind: "function" };
        }
      }
    }
  }

  for (const open of scopeStack) {
    if (open.decl) {
      open.decl.endLine = Math.max(open.decl.startLine, totalLines);
    }
  }

  return { symbols, declTokenKeys };
}

function findEnclosingSymbol(
  symbols: readonly InternalSymbolDecl[],
  line: number,
  col: number,
): string | undefined {
  let best: InternalSymbolDecl | undefined;
  let bestSpan = Number.POSITIVE_INFINITY;
  for (const decl of symbols) {
    if (line < decl.startLine || line > decl.endLine) continue;
    if (line === decl.startLine && col === decl.nameCol) continue;
    const span = decl.endLine - decl.startLine;
    if (span < bestSpan || (span === bestSpan && decl.startLine >= (best?.startLine ?? 0))) {
      best = decl;
      bestSpan = span;
    }
  }
  return best?.name;
}

function buildCodeGraphInternal(
  filePath: string,
  source: string,
): { graph: FileCodeGraph; declTokenKeys: Set<string>; refCols: number[] } {
  const language = detectLanguage(filePath);
  const normalized = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.length === 0 ? [] : normalized.split("\n");
  const tokens = tokenizeCode(normalized, filePath);
  const { imports, importLines } = extractImports(language, lines, tokens);
  const { symbols: internalSymbols, declTokenKeys } = extractDeclarations(language, lines, tokens);

  const references: CodeReference[] = [];
  const refCols: number[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok.kind !== "ident") continue;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];

    let kind: CodeReference["kind"];
    if (importLines.has(tok.line)) {
      kind = "import";
    } else if (prev?.value === "new") {
      kind = "new";
    } else if (next?.value === "(" || isFollowedByGenericCall(tokens, i)) {
      kind = "call";
    } else if (
      prev?.value === ":" ||
      prev?.value === "extends" ||
      prev?.value === "implements" ||
      prev?.value === "as" ||
      prev?.value === "satisfies"
    ) {
      kind = "type_ref";
    } else {
      kind = "reference";
    }

    const callerSymbol = findEnclosingSymbol(internalSymbols, tok.line, tok.col);
    const rawLine = lines[tok.line - 1] ?? "";
    const ref: CodeReference = {
      symbol: tok.value,
      line: tok.line,
      kind,
      snippet: cap(rawLine, 180),
      ...(callerSymbol !== undefined ? { callerSymbol } : {}),
    };
    references.push(ref);
    refCols.push(tok.col);
  }

  const symbols: CodeSymbolDecl[] = internalSymbols.map(
    ({ name, kind, startLine, endLine, exported, signature }) => ({
      name,
      kind,
      startLine,
      endLine,
      exported,
      signature,
    }),
  );

  return {
    graph: {
      path: filePath,
      language,
      symbols,
      imports,
      references,
    },
    declTokenKeys,
    refCols,
  };
}

/**
 * Extracts declarations, import bindings, and classified identifier references
 * with enclosing caller symbols from source code without external dependencies.
 */
export function extractCodeGraph(filePath: string, source: string): FileCodeGraph {
  return buildCodeGraphInternal(filePath, source).graph;
}

/**
 * Finds exact lexical/call-graph references for `symbol` in `source`, skipping
 * comments, strings, substrings, and declaration identifier tokens.
 */
export function findSymbolReferencesInSource(
  filePath: string,
  source: string,
  symbol: string,
  options?: { excludeDefinitionLine?: number; maxReferences?: number },
): CodeReference[] {
  if (!symbol || !VALID_SYMBOL_RE.test(symbol)) return [];
  const maxReferences = options?.maxReferences ?? 25;
  if (maxReferences <= 0) return [];

  const { graph, declTokenKeys, refCols } = buildCodeGraphInternal(filePath, source);
  const excludeDefLine = options?.excludeDefinitionLine;
  const lineDefinesSymbol =
    excludeDefLine !== undefined &&
    graph.symbols.some((decl) => decl.name === symbol && decl.startLine === excludeDefLine);

  const out: CodeReference[] = [];
  for (let i = 0; i < graph.references.length; i++) {
    const ref = graph.references[i]!;
    if (ref.symbol !== symbol) continue;
    const col = refCols[i]!;
    if (declTokenKeys.has(`${ref.line}:${col}`)) continue;
    if (lineDefinesSymbol && ref.line === excludeDefLine) continue;
    out.push(ref);
    if (out.length >= maxReferences) break;
  }
  return out;
}
