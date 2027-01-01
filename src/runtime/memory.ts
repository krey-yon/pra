import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type {
  Finding,
  MemoryGateway,
  PrMemoryContext,
  RepoRule,
  RememberedFinding,
  ReviewThreadUpdate,
  Run,
  SnapshotFile,
} from "../execution/contracts.ts";
import { extractRightLineContents } from "./diff-context.ts";
import { matchGlob } from "./repo-policy.ts";
import { scopeGlobForPath } from "./rules.ts";
import type { RecheckEvent, RecheckEventKind, RecheckPublicationAction } from "./recheck.ts";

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

/** Stable rule bucket derived from the finding category (used with content hashes). */
export function findingRuleKey(category?: string): string {
  return (
    (category ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "")
      .slice(0, 32) || "general"
  );
}

export function codeLineHashFromContents(
  contents: ReadonlyMap<number, string>,
  line: number,
): string | null {
  const target = contents.get(line);
  if (target === undefined) return null;
  const previous = contents.get(line - 1) ?? "";
  const next = contents.get(line + 1) ?? "";
  return createHash("sha256").update(`${previous}\0${target}\0${next}`).digest("hex").slice(0, 24);
}

/** Content-anchored identity: target line +/-1 normalized context hash plus category. */
export function computeFindingContentIdentity(
  finding: Pick<Finding, "path" | "line" | "category">,
  files: readonly Pick<SnapshotFile, "path" | "previousPath" | "patch">[],
): { codeLineHash: string | null; ruleKey: string } {
  const file = files.find((f) => f.path === finding.path || f.previousPath === finding.path);
  const contents = file ? extractRightLineContents(file.patch) : new Map<number, string>();
  return {
    codeLineHash: codeLineHashFromContents(contents, finding.line),
    ruleKey: findingRuleKey(finding.category),
  };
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

/** Exact normalized form used for human-facing rule matching (no hashing). */
function normalizeRuleText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export type LearningIntent =
  | { kind: "remember"; ruleText: string }
  | { kind: "forget"; patternText: string }
  | {
      kind: "dismiss";
      disposition: "false_positive" | "wontfix";
      reason: string;
      findingId: string | null;
    }
  | { kind: "none" };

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
  // Explicit, whole-message command only. Conversational prose like
  // “I don't think this is a false positive” is never a disposition.
  const dismiss =
    /^\/dismiss\s+(false[_ -]?positive|fp|wont[_ ]?fix|won'?t\s*fix)(?:\s+([\s\S]+))?$/i.exec(text);
  if (dismiss) {
    const word = dismiss[1]!.toLowerCase().replace(/[\s'-]+/g, "_");
    const disposition = word === "fp" || word === "false_positive" ? "false_positive" : "wontfix";
    const rest = dismiss[2]?.trim() ?? "";
    const findingMatch = /(?:^|\s)finding:([A-Za-z0-9_-]{1,64})\s*$/.exec(rest);
    const findingId = findingMatch?.[1] ?? null;
    const reason = (findingId ? rest.replace(/finding:[A-Za-z0-9_-]{1,64}\s*$/, "") : rest)
      .trim()
      .slice(0, 500);
    return { kind: "dismiss", disposition, reason, findingId };
  }
  return { kind: "none" };
}

export class NoopAgentMemory implements MemoryGateway {
  async loadContext(): Promise<PrMemoryContext> {
    return { prFindings: [], repoRules: [], inventoryComplete: true };
  }
  async recordReview(): Promise<{ resolvedCount: number; resolvedFindings: RememberedFinding[] }> {
    return { resolvedCount: 0, resolvedFindings: [] };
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

  async loadContext(
    run: Run,
    changedFiles?: readonly Pick<SnapshotFile, "path">[],
  ): Promise<PrMemoryContext> {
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
        code_line_hash: string | null;
        rule_key: string | null;
        confidence: Finding["confidence"] | null;
        decision_basis: RememberedFinding["decisionBasis"];
        external_comment_id: string | null;
        thread_node_id: string | null;
      }>(
        `SELECT fingerprint,file_path,line,severity,body,status,head_sha,resolution_note,code_line_hash,rule_key,confidence,decision_basis,external_comment_id,thread_node_id,updated_at
         FROM (
           (SELECT fingerprint,file_path,line,severity,body,status,head_sha,resolution_note,code_line_hash,rule_key,confidence,decision_basis,external_comment_id,thread_node_id,updated_at
            FROM strivon.pr_finding_memory
            WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5 AND status='open'
            ORDER BY updated_at DESC)
           UNION ALL
           (SELECT fingerprint,file_path,line,severity,body,status,head_sha,resolution_note,code_line_hash,rule_key,confidence,decision_basis,external_comment_id,thread_node_id,updated_at
            FROM strivon.pr_finding_memory
            WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5 AND status<>'open'
            ORDER BY updated_at DESC LIMIT 40)
         ) findings
         ORDER BY updated_at DESC`,
        [...scope, run.prNumber],
      ),
      this.pool.query<{
        kind: RepoRule["kind"];
        pattern_key: string;
        rule_text: string;
        hit_count: number;
        path_globs: string[] | null;
      }>(
        `SELECT kind,pattern_key,rule_text,hit_count,path_globs
         FROM strivon.repo_memory
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND active=true
         ORDER BY hit_count DESC,updated_at DESC LIMIT 50`,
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
        codeLineHash: row.code_line_hash,
        ruleKey: row.rule_key,
        confidence: row.confidence,
        decisionBasis: row.decision_basis,
        externalCommentId: row.external_comment_id,
        threadNodeId: row.thread_node_id,
      })),
      repoRules: rankScopedRepoRules(
        ruleRows.rows.map((row) => ({
          kind: row.kind,
          patternKey: row.pattern_key,
          ruleText: row.rule_text,
          hitCount: row.hit_count,
          pathGlobs: row.path_globs ?? [],
        })),
        changedFiles?.map((file) => file.path) ?? [],
      ),
      inventoryComplete: true,
    };
  }

  async recordReview(
    run: Run,
    headSha: string,
    findings: Finding[],
    changedFiles: Pick<
      SnapshotFile,
      "path" | "changedLines" | "hunkRightLines" | "patch" | "previousPath"
    >[],
  ): Promise<{ resolvedCount: number; resolvedFindings: RememberedFinding[] }> {
    const scope = [run.sourceHost, run.installationId, run.owner, run.repository, run.prNumber];
    const existing = await this.pool.query<{
      id: string;
      fingerprint: string;
      file_path: string;
      line: number;
      severity: Finding["severity"];
      status: RememberedFinding["status"];
      body: string;
      head_sha: string;
      resolution_note: string | null;
      code_line_hash: string | null;
      rule_key: string | null;
      external_comment_id: string | null;
      thread_node_id: string | null;
    }>(
      `SELECT id,fingerprint,file_path,line,severity,status,body,head_sha,resolution_note,code_line_hash,rule_key,external_comment_id,thread_node_id FROM strivon.pr_finding_memory
       WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5
       ORDER BY updated_at DESC`,
      scope,
    );
    for (const f of findings) {
      const file = changedFiles.find((candidate) => candidate.path === f.path);
      const identity = file
        ? {
            codeLineHash:
              codeLineHashFromContents(extractRightLineContents(file.patch), f.line) ?? null,
            ruleKey: findingRuleKey(f.category),
          }
        : computeFindingContentIdentity(f, changedFiles);
      const fingerprint = fingerprintFinding(f.path, f.body);
      const aliases = new Set<string>([f.path]);
      if (file?.previousPath) aliases.add(file.previousPath);

      const matched =
        existing.rows.find((row) => row.fingerprint === fingerprint) ??
        existing.rows.find(
          (row) =>
            identity.codeLineHash !== null &&
            row.code_line_hash === identity.codeLineHash &&
            (row.rule_key ?? "general") === identity.ruleKey &&
            (aliases.has(row.file_path) || bodyTokenOverlap(row.body, f.body) >= 0.5),
        ) ??
        existing.rows.find(
          (row) =>
            aliases.has(row.file_path) &&
            Math.abs(row.line - f.line) <= 8 &&
            (row.code_line_hash === identity.codeLineHash ||
              bodyTokenOverlap(row.body, f.body) >= 0.55),
        );

      const decisionBasis: RememberedFinding["decisionBasis"] =
        f.origin === "deterministic"
          ? "deterministic"
          : f.verificationDecision === "confirmed"
            ? "verified_model"
            : f.verificationDecision === "unavailable" || f.verificationDecision === "incomplete"
              ? "unverified_model"
              : null;

      if (matched) {
        await this.pool.query(
          `UPDATE strivon.pr_finding_memory
           SET run_id=$2,file_path=$3,line=$4,severity=$5,body=$6,head_sha=$7,
               code_line_hash=$8,rule_key=$9,
               confidence=COALESCE($10,confidence),
               decision_basis=COALESCE($11,decision_basis),
               status=CASE WHEN status IN ('dismissed', 'false_positive', 'wontfix') THEN status ELSE 'open' END,
               resolution_note=CASE WHEN status='resolved' THEN NULL ELSE resolution_note END,
               updated_at=clock_timestamp()
           WHERE id=$1`,
          [
            matched.id,
            run.id,
            f.path,
            f.line,
            f.severity,
            f.body.slice(0, 4000),
            headSha,
            identity.codeLineHash,
            identity.ruleKey,
            f.confidence ?? null,
            decisionBasis,
          ],
        );
        continue;
      }

      await this.pool.query(
        `INSERT INTO strivon.pr_finding_memory
         (source_host,installation_id,owner,repository,pr_number,run_id,fingerprint,file_path,line,severity,body,head_sha,status,code_line_hash,rule_key,confidence,decision_basis)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'open',$13,$14,$15,$16)
         ON CONFLICT ON CONSTRAINT pr_finding_memory_identity DO UPDATE SET
           run_id=EXCLUDED.run_id,
           file_path=EXCLUDED.file_path,
           line=EXCLUDED.line,
           severity=EXCLUDED.severity,
           body=EXCLUDED.body,
           head_sha=EXCLUDED.head_sha,
           code_line_hash=EXCLUDED.code_line_hash,
           rule_key=EXCLUDED.rule_key,
           confidence=COALESCE(EXCLUDED.confidence,strivon.pr_finding_memory.confidence),
           decision_basis=COALESCE(EXCLUDED.decision_basis,strivon.pr_finding_memory.decision_basis),
           status=CASE
             WHEN strivon.pr_finding_memory.status IN ('dismissed', 'false_positive', 'wontfix')
               THEN strivon.pr_finding_memory.status
             ELSE 'open'
           END,
           updated_at=clock_timestamp()`,
        [
          ...scope,
          run.id,
          fingerprint,
          f.path,
          f.line,
          f.severity,
          f.body.slice(0, 4000),
          headSha,
          identity.codeLineHash,
          identity.ruleKey,
          f.confidence ?? null,
          decisionBasis,
        ],
      );
    }

    // Automatic resolution is disabled: an unmatched open finding stays open. A fix requires
    // positive evidence or an explicit human disposition (F5), never an eight-line neighborhood
    // and never a content hash missing from a partial patch.
    return { resolvedCount: 0, resolvedFindings: [] };
  }

  /** Stores the GitHub inline review comment / GraphQL thread ids for a published finding. */
  async linkFindingThread(
    run: Run,
    path: string,
    line: number,
    externalCommentId: string | null,
    threadNodeId: string | null,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE strivon.pr_finding_memory
       SET external_comment_id=COALESCE($8,external_comment_id),
           thread_node_id=COALESCE($9,thread_node_id),
           updated_at=clock_timestamp()
       WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5
         AND file_path=$6 AND line=$7 AND status='open'`,
      [
        run.sourceHost,
        run.installationId,
        run.owner,
        run.repository,
        run.prNumber,
        path,
        line,
        externalCommentId,
        threadNodeId,
      ],
    );
  }

  /** Syncs human GitHub review-thread resolution/dismissal state back into finding memory. */
  async syncReviewThread(update: ReviewThreadUpdate): Promise<{ updated: boolean }> {
    if (update.isBotActor) return { updated: false };
    const scope = [
      update.sourceHost,
      update.installationId,
      update.owner,
      update.repository,
      update.prNumber,
    ];
    const target = update.threadNodeId
      ? { clause: "thread_node_id=$6", value: update.threadNodeId }
      : update.commentId
        ? { clause: "external_comment_id=$6", value: update.commentId }
        : null;
    if (!target) return { updated: false };
    if (update.action === "resolved") {
      // Thread resolution is a conversation event: it may dismiss an open issue but never
      // overwrites an explicit false-positive/wontfix disposition or a recorded reason.
      const result = await this.pool.query(
        `UPDATE strivon.pr_finding_memory
         SET status='dismissed',
             resolution_note=COALESCE(resolution_note,$7),
             updated_at=clock_timestamp()
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5
           AND ${target.clause} AND status='open'`,
        [...scope, target.value, `Thread resolved in GitHub by ${update.actorLogin}`],
      );
      return { updated: (result.rowCount ?? 0) > 0 };
    }
    if (update.action === "unresolved") {
      // Only reopen a thread-driven dismissal. Never clear a fix proof or a human disposition.
      const result = await this.pool.query(
        `UPDATE strivon.pr_finding_memory
         SET status='open',resolution_note=NULL,updated_at=clock_timestamp()
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5
           AND ${target.clause} AND status='dismissed'`,
        [...scope, target.value],
      );
      return { updated: (result.rowCount ?? 0) > 0 };
    }
    return { updated: false };
  }

  async applyFeedback(run: Run): Promise<{ handled: boolean; responseBody?: string }> {
    const intent = parseLearningIntent(run.question);
    const repoScope = [run.sourceHost, run.installationId, run.owner, run.repository];
    if (intent.kind === "remember") {
      const key = normalizePatternKey(intent.ruleText);
      const pathGlobs = run.commentPath ? [scopeGlobForPath(run.commentPath)] : [];
      await this.pool.query(
        `INSERT INTO strivon.repo_memory
         (source_host,installation_id,owner,repository,kind,pattern_key,rule_text,source_pr_number,source_actor,path_globs)
         VALUES($1,$2,$3,$4,'convention',$5,$6,$7,$8,$9::text[])
         ON CONFLICT ON CONSTRAINT repo_memory_identity DO UPDATE SET
           rule_text=EXCLUDED.rule_text,
           source_pr_number=EXCLUDED.source_pr_number,
           source_actor=EXCLUDED.source_actor,
           path_globs=EXCLUDED.path_globs,
           hit_count=strivon.repo_memory.hit_count+1,
           active=true,
           updated_at=clock_timestamp()`,
        [...repoScope, key, intent.ruleText, run.prNumber, run.actor, pathGlobs],
      );
      return {
        handled: true,
        responseBody: `Saved repository review convention for \`${run.owner}/${run.repository}\`:\n> ${intent.ruleText}`,
      };
    }

    if (intent.kind === "forget") {
      if (!run.actor) {
        return {
          handled: true,
          responseBody: "Only an authorized collaborator can change repository memory.",
        };
      }
      const rules = await this.pool.query<{ id: string; rule_text: string }>(
        `SELECT id,rule_text FROM strivon.repo_memory
         WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND active=true
         ORDER BY updated_at DESC`,
        repoScope,
      );
      const wanted = normalizeRuleText(intent.patternText);
      const exact = rules.rows.filter(
        (row) => row.id === intent.patternText || normalizeRuleText(row.rule_text) === wanted,
      );
      if (exact.length === 1) {
        const target = exact[0]!;
        // Revalidate scope and active state at write time; deactivation is reversible.
        const updated = await this.pool.query(
          `UPDATE strivon.repo_memory SET active=false,updated_at=clock_timestamp()
           WHERE id=$1 AND source_host=$2 AND installation_id=$3 AND owner=$4 AND repository=$5 AND active=true`,
          [target.id, ...repoScope],
        );
        return {
          handled: true,
          responseBody: updated.rowCount
            ? `Disabled one memory rule \`${target.id}\` (reversible).\n> ${target.rule_text}`
            : "That memory rule changed before the update; nothing was disabled.",
        };
      }
      if (exact.length > 1) {
        return {
          handled: true,
          responseBody: `Ambiguous: ${exact.length} rules match exactly. No change made. Use one ID:\n${exact
            .slice(0, 5)
            .map((row) => `- \`${row.id}\` ${row.rule_text.slice(0, 100)}`)
            .join("\n")}`,
        };
      }
      const near = rules.rows
        .filter((row) => {
          const lower = normalizeRuleText(row.rule_text);
          return wanted
            .split(" ")
            .filter((t) => t.length >= 3)
            .some((token) => lower.includes(token));
        })
        .slice(0, 5);
      return {
        handled: true,
        responseBody: near.length
          ? `No exact match. Closest rules (no change made):\n${near
              .map((row) => `- \`${row.id}\` ${row.rule_text.slice(0, 100)}`)
              .join("\n")}`
          : "No active repository memory rule matched that description.",
      };
    }

    if (intent.kind === "dismiss") {
      if (!run.actor) {
        return {
          handled: true,
          responseBody: "Only an authorized collaborator can dismiss a finding.",
        };
      }
      if (intent.disposition === "wontfix" && !intent.reason) {
        return {
          handled: true,
          responseBody: "Use `/dismiss wontfix <reason>` so the decision is recorded.",
        };
      }
      // Exact linked comment or explicit scoped finding ID only — never nearest-line.
      let target: { id: string; line: number; body: string } | undefined;
      if (intent.findingId) {
        const byId = await this.pool.query<{ id: string; line: number; body: string }>(
          `SELECT id,line,body FROM strivon.pr_finding_memory
           WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5
             AND id=$6 AND status='open'`,
          [...repoScope, run.prNumber, intent.findingId],
        );
        target = byId.rows[0];
      } else if (run.replyToCommentId != null) {
        const byComment = await this.pool.query<{ id: string; line: number; body: string }>(
          `SELECT id,line,body FROM strivon.pr_finding_memory
           WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5
             AND external_comment_id=$6 AND status='open'
           ORDER BY updated_at DESC LIMIT 1`,
          [...repoScope, run.prNumber, String(run.replyToCommentId)],
        );
        target = byComment.rows[0];
      }
      if (!target) {
        return {
          handled: true,
          responseBody:
            "No exact linked open finding. Reply inside the finding thread or use `/dismiss <disposition> finding:<id>`.",
        };
      }
      const note = `${intent.reason || "No reason given"} · by ${run.actor}`.slice(0, 500);
      const updated = await this.pool.query(
        `UPDATE strivon.pr_finding_memory
         SET status=$2,resolution_note=$3,updated_at=clock_timestamp()
         WHERE id=$1 AND status='open'`,
        [target.id, intent.disposition, note],
      );
      return {
        handled: true,
        responseBody: updated.rowCount
          ? `Marked finding \`${target.id}\` as ${intent.disposition}.`
          : "The finding changed before the update; nothing was changed.",
      };
    }

    return { handled: false };
  }

  /** Appends an immutable recheck evaluation record without altering finding status from silence. */
  async appendRecheckEvent(run: Run, event: RecheckEvent): Promise<void> {
    await this.pool.query(
      `INSERT INTO strivon.pr_recheck_events (
        source_host,installation_id,owner,repository,pr_number,run_id,
        issue_id,evaluated_head,original_trigger,dependency_version_ids,
        result,publication_action,supporting_receipt_ids,contradicting_receipt_ids,
        verification_policy,prior_thread_link,preserved_disposition,
        preserved_confidence_basis,original_verified_at,reason
      ) VALUES (
        $1,$2,$3,$4,$5,$6,
        $7,$8,$9,$10::jsonb,
        $11,$12,$13::jsonb,$14::jsonb,
        $15,$16,$17,
        $18,$19,$20
      )`,
      [
        run.sourceHost,
        run.installationId,
        run.owner,
        run.repository,
        run.prNumber,
        run.id,
        event.issueId,
        event.evaluatedHead,
        event.originalTrigger,
        JSON.stringify(event.dependencyVersionIds),
        event.result,
        event.publicationAction,
        JSON.stringify(event.supportingReceiptIds),
        JSON.stringify(event.contradictingReceiptIds),
        event.verificationPolicy,
        event.priorThreadLink,
        event.preservedDisposition,
        event.preservedConfidenceBasis,
        event.originalVerifiedAt,
        event.reason,
      ],
    );
  }

  /** Lists append-only recheck events for a PR (optionally filtered to one issue). */
  async listRecheckEvents(run: Run, issueId?: string): Promise<RecheckEvent[]> {
    const params: unknown[] = [
      run.sourceHost,
      run.installationId,
      run.owner,
      run.repository,
      run.prNumber,
    ];
    let filterSql = "";
    if (issueId) {
      params.push(issueId);
      filterSql = " AND issue_id=$6";
    }
    const res = await this.pool.query<{
      issue_id: string;
      evaluated_head: string;
      original_trigger: string;
      dependency_version_ids: string[];
      result: RecheckEventKind;
      publication_action: RecheckPublicationAction;
      supporting_receipt_ids: string[];
      contradicting_receipt_ids: string[];
      verification_policy: string;
      prior_thread_link: string | null;
      preserved_disposition: RememberedFinding["status"] | null;
      preserved_confidence_basis: RememberedFinding["decisionBasis"] | null;
      original_verified_at: string | null;
      reason: string;
    }>(
      `SELECT issue_id,evaluated_head,original_trigger,dependency_version_ids,
              result,publication_action,supporting_receipt_ids,contradicting_receipt_ids,
              verification_policy,prior_thread_link,preserved_disposition,
              preserved_confidence_basis,original_verified_at,reason
       FROM strivon.pr_recheck_events
       WHERE source_host=$1 AND installation_id=$2 AND owner=$3 AND repository=$4 AND pr_number=$5${filterSql}
       ORDER BY id ASC`,
      params,
    );
    return res.rows.map((row) => ({
      issueId: row.issue_id,
      evaluatedHead: row.evaluated_head,
      originalTrigger: row.original_trigger,
      dependencyVersionIds: Array.isArray(row.dependency_version_ids) ? row.dependency_version_ids : [],
      result: row.result,
      publicationAction: row.publication_action,
      supportingReceiptIds: Array.isArray(row.supporting_receipt_ids) ? row.supporting_receipt_ids : [],
      contradictingReceiptIds: Array.isArray(row.contradicting_receipt_ids) ? row.contradicting_receipt_ids : [],
      verificationPolicy: row.verification_policy,
      priorThreadLink: row.prior_thread_link,
      preservedDisposition: row.preserved_disposition,
      preservedConfidenceBasis: row.preserved_confidence_basis,
      originalVerifiedAt: row.original_verified_at,
      reason: row.reason,
      autoExternalResolutionAllowed: false as const,
    }));
  }
}

function bodyTokenOverlap(a: string, b: string): number {
  const words = (text: string) =>
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4),
    );
  const setA = words(a);
  const setB = words(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const word of setA) if (setB.has(word)) shared++;
  return shared / Math.min(setA.size, setB.size);
}

function rankScopedRepoRules(rules: RepoRule[], changedPaths: readonly string[]): RepoRule[] {
  const hasChangedPaths = changedPaths.length > 0;
  const scopedMatch = (rule: RepoRule): boolean => {
    const globs = rule.pathGlobs ?? [];
    if (globs.length === 0) return false;
    if (!hasChangedPaths) return true;
    return globs.some((glob) => changedPaths.some((filePath) => matchGlob(glob, filePath)));
  };
  const visible = rules.filter((rule) => {
    const globs = rule.pathGlobs ?? [];
    return globs.length === 0 || !hasChangedPaths || scopedMatch(rule);
  });
  return visible
    .map((rule, index) => ({ rule, index, match: scopedMatch(rule) ? 1 : 0 }))
    .sort((a, b) => {
      if (a.match !== b.match) return b.match - a.match;
      if (a.rule.hitCount !== b.rule.hitCount) return b.rule.hitCount - a.rule.hitCount;
      return a.index - b.index;
    })
    .slice(0, 20)
    .map((entry) => entry.rule);
}
