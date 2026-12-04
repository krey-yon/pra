import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type {
  Finding,
  MemoryGateway,
  PrMemoryContext,
  RepoRule,
  RememberedFinding,
  Run,
  SnapshotFile,
} from "../execution/contracts.ts";

const stopWords = new Set([
  "the",
  "this",
  "that",
  "with",
  "from",
  "when",
  "where",
  "which",
  "could",
  "should",
  "would",
  "may",
  "might",
  "line",
  "file",
  "code",
  "function",
  "method",
  "value",
  "error",
  "return",
  "returns",
  "check",
  "checks",
  "missing",
  "without",
  "into",
  "before",
  "after",
  "here",
  "there",
  "also",
  "only",
]);

/** Stable path + normalized content fingerprint that tolerates small line shifts across commits. */
export function fingerprintFinding(path: string, body: string): string {
  const cleanBody = body
    .replace(/```suggestion[\s\S]*?```/g, " ")
    .replace(/\bline\s+\d+\b/gi, " ")
    .toLowerCase()
    .replace(/[^a-z0-9_./-]+/g, " ");
  const tokens = cleanBody
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !stopWords.has(token))
    .slice(0, 14);
  const digest = createHash("sha256")
    .update(`${path.trim().toLowerCase()}\0${tokens.join(" ")}`)
    .digest("hex")
    .slice(0, 16);
  return `${path.trim().toLowerCase()}#${digest}`;
}

export function normalizePatternKey(text: string): string {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9_./-]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !stopWords.has(token))
    .slice(0, 10);
  if (!tokens.length) {
    return createHash("sha256").update(text).digest("hex").slice(0, 16);
  }
  return createHash("sha256").update(tokens.join(" ")).digest("hex").slice(0, 16);
}

export type LearningIntent =
  | { kind: "remember"; ruleText: string }
  | { kind: "forget"; patternText: string }
  | { kind: "dismiss"; disposition: "false_positive" | "wontfix"; reason: string }
  | { kind: "none" };

const falsePositivePattern = /\b(false\s+positive|not\s+a\s+bug|not\s+an\s+issue)\b/i;
const wontfixPattern =
  /\b(by\s+design|intentional(?:ly)?|won'?t\s*fix|expected\s+behavior|accepted\s+risk|ignore\s+this)\b/i;

export function parseLearningIntent(question: string | null | undefined): LearningIntent {
  const text = question?.trim();
  if (!text) return { kind: "none" };
  const remember = /^\/remember\s+([\s\S]+)$/i.exec(text);
  if (remember) {
    const ruleText = remember[1]!.trim().slice(0, 500);
    if (ruleText) return { kind: "remember", ruleText };
  }
  const forget = /^\/forget\s+([\s\S]+)$/i.exec(text);
  if (forget) {
    const patternText = forget[1]!.trim().slice(0, 500);
    if (patternText) return { kind: "forget", patternText };
  }
  if (falsePositivePattern.test(text)) {
    return { kind: "dismiss", disposition: "false_positive", reason: text.slice(0, 500) };
  }
  if (wontfixPattern.test(text)) {
    return { kind: "dismiss", disposition: "wontfix", reason: text.slice(0, 500) };
  }
  return { kind: "none" };
}

export class NoopAgentMemory implements MemoryGateway {
  async loadContext(): Promise<PrMemoryContext> {
    return { prFindings: [], repoRules: [] };
  }
  async recordReview(): Promise<{ resolvedCount: number }> {
    return { resolvedCount: 0 };
  }
  async applyFeedback(): Promise<{ handled: boolean }> {
    return { handled: false };
  }
}

export class PostgresAgentMemory implements MemoryGateway {
  readonly pool: Pool;
  constructor(pool: Pool) {
    this.pool = pool;
  }

  async loadContext(run: Run): Promise<PrMemoryContext> {
    const scope = [run.sourceHost, run.installationId, run.owner, run.repository];
    const [prRows, ruleRows] = await Promise.all([
      this.pool.query<{
        fingerprint: string;
        file_path: string;
        line: number;
        severity: Finding["severity"];
        body: string;
        status: RememberedFinding["status"];
        head_sha: string;
        resolution_note: string | null;
      }>(
        `SELECT fingerprint,file_path,line,severity,body,status,head_sha,resolution_note
         FROM strivon.pr_finding_memory
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5
         ORDER BY updated_at DESC LIMIT 40`,
        [...scope, run.prNumber],
      ),
      this.pool.query<{
        kind: RepoRule["kind"];
        pattern_key: string;
        rule_text: string;
        hit_count: number;
      }>(
        `SELECT kind,pattern_key,rule_text,hit_count
         FROM strivon.repo_memory
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND active=true
         ORDER BY hit_count DESC,updated_at DESC LIMIT 20`,
        scope,
      ),
    ]);
    return {
      prFindings: prRows.rows.map((row) => ({
        fingerprint: row.fingerprint,
        path: row.file_path,
        line: row.line,
        severity: row.severity,
        body: row.body,
        status: row.status,
        headSha: row.head_sha,
        resolutionNote: row.resolution_note,
      })),
      repoRules: ruleRows.rows.map((row) => ({
        kind: row.kind,
        patternKey: row.pattern_key,
        ruleText: row.rule_text,
        hitCount: row.hit_count,
      })),
    };
  }

  async recordReview(
    run: Run,
    headSha: string,
    findings: Finding[],
    changedFiles: Pick<SnapshotFile, "path" | "changedLines" | "hunkRightLines">[],
  ): Promise<{ resolvedCount: number }> {
    const scope = [run.sourceHost, run.installationId, run.owner, run.repository, run.prNumber];
    const existing = await this.pool.query<{
      fingerprint: string;
      file_path: string;
      line: number;
    }>(
      `SELECT fingerprint,file_path,line FROM strivon.pr_finding_memory
       WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5 AND status='open'`,
      scope,
    );
    const activeFingerprints = new Set<string>();
    for (const f of findings) {
      const fingerprint = fingerprintFinding(f.path, f.body);
      activeFingerprints.add(fingerprint);
      await this.pool.query(
        `INSERT INTO strivon.pr_finding_memory
         (source_host,installation_id,owner,repository,pr_number,run_id,fingerprint,file_path,line,severity,body,head_sha,status)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'open')
         ON CONFLICT ON CONSTRAINT pr_finding_memory_identity DO UPDATE SET
           run_id=EXCLUDED.run_id,
           line=EXCLUDED.line,
           severity=EXCLUDED.severity,
           body=EXCLUDED.body,
           head_sha=EXCLUDED.head_sha,
           status=CASE
             WHEN strivon.pr_finding_memory.status IN ('dismissed', 'false_positive', 'wontfix')
               THEN strivon.pr_finding_memory.status
             ELSE 'open'
           END,
           updated_at=clock_timestamp()`,
        [...scope, run.id, fingerprint, f.path, f.line, f.severity, f.body.slice(0, 4000), headSha],
      );
    }

    let resolvedCount = 0;
    for (const old of existing.rows) {
      if (activeFingerprints.has(old.fingerprint)) continue;
      const touched = changedFiles.find((file) => {
        if (file.path !== old.file_path) return false;
        const lines = file.hunkRightLines?.length ? file.hunkRightLines : file.changedLines;
        return lines.some((line) => Math.abs(line - old.line) <= 8);
      });
      if (!touched) continue;
      const updated = await this.pool.query(
        `UPDATE strivon.pr_finding_memory
         SET status='resolved',resolution_note=$7,updated_at=clock_timestamp()
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5 AND fingerprint=$6 AND status='open'`,
        [...scope, old.fingerprint, `Addressed around commit ${headSha.slice(0, 7)}`],
      );
      if (updated.rowCount) resolvedCount += updated.rowCount;
    }
    return { resolvedCount };
  }

  async applyFeedback(run: Run): Promise<{ handled: boolean; responseBody?: string }> {
    const intent = parseLearningIntent(run.question);
    const repoScope = [run.sourceHost, run.installationId, run.owner, run.repository];
    if (intent.kind === "remember") {
      const key = normalizePatternKey(intent.ruleText);
      await this.pool.query(
        `INSERT INTO strivon.repo_memory
         (source_host,installation_id,owner,repository,kind,pattern_key,rule_text,source_pr_number,source_actor)
         VALUES($1,$2,$3,$4,'convention',$5,$6,$7,$8)
         ON CONFLICT ON CONSTRAINT repo_memory_identity DO UPDATE SET
           rule_text=EXCLUDED.rule_text,
           source_pr_number=EXCLUDED.source_pr_number,
           source_actor=EXCLUDED.source_actor,
           hit_count=strivon.repo_memory.hit_count+1,
           active=true,
           updated_at=clock_timestamp()`,
        [...repoScope, key, intent.ruleText, run.prNumber, run.actor],
      );
      return {
        handled: true,
        responseBody: `Saved repository review convention for \`${run.owner}/${run.repository}\`:\n> ${intent.ruleText}`,
      };
    }

    if (intent.kind === "forget") {
      const terms = intent.patternText
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length >= 3)
        .slice(0, 5);
      const rules = await this.pool.query<{ id: string; rule_text: string }>(
        `SELECT id,rule_text FROM strivon.repo_memory
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND active=true`,
        repoScope,
      );
      const matched = rules.rows.filter((r) => {
        const lower = r.rule_text.toLowerCase();
        return terms.length > 0 && terms.every((t) => lower.includes(t));
      });
      for (const row of matched) {
        await this.pool.query(
          "UPDATE strivon.repo_memory SET active=false,updated_at=clock_timestamp() WHERE id=$1",
          [row.id],
        );
      }
      return {
        handled: true,
        responseBody: matched.length
          ? `Disabled ${matched.length} matching repository memory rule(s).`
          : "No active repository memory rule matched that description.",
      };
    }

    if (intent.kind === "dismiss" && (run.replyToCommentId != null || run.commentPath)) {
      let target: { id: string; line: number; body: string } | undefined;
      if (run.replyToCommentId != null) {
        const byComment = await this.pool.query<{ id: string; line: number; body: string }>(
          `SELECT id,line,body FROM strivon.pr_finding_memory
           WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5
             AND external_comment_id=$6 AND status='open'
           ORDER BY updated_at DESC LIMIT 1`,
          [...repoScope, run.prNumber, run.replyToCommentId],
        );
        target = byComment.rows[0];
      }
      if (!target && run.commentPath) {
        const openRows = await this.pool.query<{ id: string; line: number; body: string }>(
          `SELECT id,line,body FROM strivon.pr_finding_memory
           WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5
             AND file_path=$6 AND status='open'
           ORDER BY ABS(line - $7) ASC, updated_at DESC LIMIT 1`,
          [...repoScope, run.prNumber, run.commentPath, run.commentLine ?? 0],
        );
        target = openRows.rows[0];
      }
      if (target) {
        await this.pool.query(
          `UPDATE strivon.pr_finding_memory
           SET status=$2,resolution_note=$3,updated_at=clock_timestamp()
           WHERE id=$1`,
          [target.id, intent.disposition, intent.reason],
        );
      }
      // Also let an in-thread reply answer briefly if it wasn't just "/remember" or "/forget"
      return { handled: false };
    }

    return { handled: false };
  }
}
