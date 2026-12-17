import type { Pool } from "pg";

/** All read models are scoped through the owner's synchronized installation/repository rows. */
export class ConsoleQueries {
  readonly pool: Pool;
  constructor(pool: Pool) {
    this.pool = pool;
  }

  async repositorySpend(orgId: string): Promise<
    {
      owner: string;
      name: string;
      monthlyBudgetUsd: number | null;
      budgetPolicy: "hold" | "fallback";
      monthlySpendUsd: number | null;
    }[]
  > {
    const result = await this.pool.query(
      `SELECT cr.owner,cr.name,
              cr.monthly_budget_usd,
              cr.budget_policy,
              COALESCE(sum(CASE WHEN (r.output->'usage'->>'costUsd') ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (r.output->'usage'->>'costUsd')::numeric ELSE 0 END),0)::text AS month_cost,
              count(*) FILTER (WHERE r.output->'usage'->>'costUsd' IS NOT NULL
                AND r.output->'usage'->>'costUsd' <> 'null')::int AS priced_runs
       FROM strivon.console_repository cr
       LEFT JOIN strivon.review_run r ON r.source_host='github.com'
         AND r.installation_id=cr.installation_id AND r.owner=cr.owner AND cr.name=r.repository
         AND r.command='review' AND r.status='completed'
         AND r.queued_at >= date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
       WHERE cr.org_id=$1
       GROUP BY cr.owner,cr.name,cr.monthly_budget_usd,cr.budget_policy`,
      [orgId],
    );
    return result.rows.map((row: Record<string, unknown>) => ({
      owner: String(row.owner),
      name: String(row.name),
      monthlyBudgetUsd:
        row.monthly_budget_usd === null || row.monthly_budget_usd === undefined
          ? null
          : Number(row.monthly_budget_usd),
      budgetPolicy: row.budget_policy === "fallback" ? ("fallback" as const) : ("hold" as const),
      monthlySpendUsd: Number(row.priced_runs) > 0 ? Number(row.month_cost) : null,
    }));
  }
  async reviews(orgId: string, days = 30) {
    const result = await this.pool.query(
      `SELECT r.id,r.owner,r.repository,r.pr_number,r.command,r.status,r.head_sha,
      r.queued_at,r.published_at,COALESCE(jsonb_array_length(r.output->'findings'),0) AS findings,
      r.output->'mergeSignal'->>'grade' AS merge_grade,
      (r.output->'mergeSignal'->>'score')::int AS merge_score,
      r.last_error_code,r.attempts,
      COALESCE((r.output->>'dryRun')::boolean,false) AS dry_run
      FROM strivon.review_run r WHERE ${scope} AND r.queued_at >= clock_timestamp()-make_interval(days=>$2)
      ORDER BY r.queued_at DESC LIMIT 100`,
      [orgId, days],
    );
    return result.rows.map(run);
  }
  async findings(orgId: string) {
    const result = await this.pool.query(
      `SELECT r.id AS run_id,r.owner,r.repository,r.pr_number,r.head_sha,r.published_at,
      f.value AS finding,f.ordinality FROM strivon.review_run r
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.output->'findings','[]'::jsonb)) WITH ORDINALITY f(value,ordinality)
      WHERE ${scope} AND r.status='completed' AND r.command='review'
      ORDER BY r.published_at DESC,f.ordinality LIMIT 250`,
      [orgId],
    );
    return result.rows.map((r) => ({
      id: `${r.run_id}:${r.ordinality}`,
      runId: r.run_id,
      owner: r.owner,
      repository: r.repository,
      prNumber: Number(r.pr_number),
      publishedAt: iso(r.published_at),
      path: String(r.finding.path ?? ""),
      line: Number(r.finding.line),
      body: String(r.finding.body ?? ""),
      severity: String(r.finding.severity ?? "low"),
      githubUrl: githubUrl(r),
      headSha: r.head_sha,
    }));
  }

  async feedbackScores(orgId: string, days = 30) {
    const result = await this.pool.query<{
      owner: string;
      repository: string;
      model: string;
      resolved: number;
      dismissed: number;
      open: number;
      total: number;
    }>(
      `SELECT m.owner,m.repository,
              COALESCE(r.output->'usage'->>'resolvedModel',r.output->'usage'->>'model','unknown') AS model,
              count(*) FILTER (WHERE m.status='resolved')::int AS resolved,
              count(*) FILTER (WHERE m.status='dismissed')::int AS dismissed,
              count(*) FILTER (WHERE m.status='open')::int AS open,
              count(*)::int AS total
       FROM strivon.pr_finding_memory m
       LEFT JOIN strivon.review_run r ON r.id=m.run_id
       WHERE EXISTS (
         SELECT 1 FROM strivon.console_repository cr
         WHERE cr.org_id=$1 AND cr.installation_id=m.installation_id
           AND cr.owner=m.owner AND cr.name=m.repository
       ) AND m.updated_at >= clock_timestamp()-make_interval(days=>$2)
       GROUP BY m.owner,m.repository,3`,
      [orgId, days],
    );
    const rows = result.rows.map((row) => {
      const closed = row.resolved + row.dismissed;
      return {
        owner: row.owner,
        repository: row.repository,
        model: String(row.model || "unknown"),
        resolved: Number(row.resolved),
        dismissed: Number(row.dismissed),
        open: Number(row.open),
        total: Number(row.total),
        resolutionRate: closed > 0 ? Number((row.resolved / closed).toFixed(3)) : null,
        dismissalRate: closed > 0 ? Number((row.dismissed / closed).toFixed(3)) : null,
      };
    });
    const resolved = rows.reduce((sum, row) => sum + row.resolved, 0);
    const dismissed = rows.reduce((sum, row) => sum + row.dismissed, 0);
    const open = rows.reduce((sum, row) => sum + row.open, 0);
    const closed = resolved + dismissed;
    const byModelMap = new Map<
      string,
      { model: string; resolved: number; dismissed: number; open: number; total: number }
    >();
    for (const row of rows) {
      const current = byModelMap.get(row.model) ?? {
        model: row.model,
        resolved: 0,
        dismissed: 0,
        open: 0,
        total: 0,
      };
      current.resolved += row.resolved;
      current.dismissed += row.dismissed;
      current.open += row.open;
      current.total += row.total;
      byModelMap.set(row.model, current);
    }
    const byModel = [...byModelMap.values()].map((entry) => {
      const closedForModel = entry.resolved + entry.dismissed;
      return {
        ...entry,
        resolutionRate:
          closedForModel > 0 ? Number((entry.resolved / closedForModel).toFixed(3)) : null,
        dismissalRate:
          closedForModel > 0 ? Number((entry.dismissed / closedForModel).toFixed(3)) : null,
      };
    });
    return {
      resolved,
      dismissed,
      open,
      resolutionRate: closed > 0 ? Number((resolved / closed).toFixed(3)) : null,
      dismissalRate: closed > 0 ? Number((dismissed / closed).toFixed(3)) : null,
      byRepo: rows,
      byModel,
    };
  }

  /** Recent outbox messages that exhausted dispatch attempts and were dead-lettered. */
  async failedOutbox(limit = 100) {
    const result = await this.pool.query(
      `SELECT id,delivery_id,topic,attempts,last_error_code,created_at,available_at,failed_at
       FROM strivon.outbox_message
       WHERE failed_at IS NOT NULL
       ORDER BY failed_at DESC LIMIT $1`,
      [Math.min(500, Math.max(1, Math.floor(limit)))],
    );
    return result.rows.map((row: Record<string, unknown>) => ({
      id: String(row.id),
      deliveryId: String(row.delivery_id),
      topic: String(row.topic),
      attempts: Number(row.attempts ?? 0),
      lastErrorCode: typeof row.last_error_code === "string" ? row.last_error_code : null,
      createdAt: iso(row.created_at),
      availableAt: iso(row.available_at),
      failedAt: iso(row.failed_at),
    }));
  }
  async runTimeline(orgId: string, runId: string, limit = 500) {
    if (!/^[a-f0-9-]{36}$/i.test(runId)) return [];
    const result = await this.pool.query<{
      sequence: string;
      event: string;
      occurred_at: Date | string;
      payload: unknown;
    }>(
      `SELECT e.sequence,e.event,e.occurred_at,e.payload
       FROM strivon.run_event e JOIN strivon.review_run r ON r.id=e.run_id
       WHERE r.id=$2 AND ${scope}
       ORDER BY e.sequence ASC LIMIT $3`,
      [orgId, runId, Math.min(1000, Math.max(1, Math.floor(limit)))],
    );
    return result.rows.map((row) => ({
      sequence: Number(row.sequence),
      event: row.event,
      occurredAt: iso(row.occurred_at),
      payload:
        row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
          ? (row.payload as Record<string, unknown>)
          : {},
    }));
  }
  async activity(orgId: string) {
    const result = await this.pool.query(
      `SELECT e.sequence,e.run_id,e.event,e.occurred_at,r.owner,r.repository,r.pr_number
      FROM strivon.run_event e JOIN strivon.review_run r ON r.id=e.run_id WHERE ${scope}
      ORDER BY e.sequence DESC LIMIT 150`,
      [orgId],
    );
    return result.rows.map((r) => ({
      id: String(r.sequence),
      runId: r.run_id,
      event: r.event,
      occurredAt: iso(r.occurred_at),
      owner: r.owner,
      repository: r.repository,
      prNumber: Number(r.pr_number),
    }));
  }
  async dashboard(orgId: string, days: number) {
    const result = await this.pool.query(
      `SELECT
      count(*) FILTER (WHERE r.command='review' AND r.status='completed')::int AS published_reviews,
      count(*) FILTER (WHERE r.command='review' AND r.status IN ('completed','failed','superseded'))::int AS eligible,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM (r.published_at-r.queued_at))) FILTER
        (WHERE r.command='review' AND r.status='completed' AND r.published_at IS NOT NULL) AS p95,
      COALESCE(sum(jsonb_array_length(COALESCE(r.output->'findings','[]'::jsonb))) FILTER
        (WHERE r.command='review' AND r.status='completed'),0)::int AS findings,
      COALESCE(sum((r.output->'usage'->>'inputTokens')::bigint),0)::text AS input_tokens,
      COALESCE(sum((r.output->'usage'->>'outputTokens')::bigint),0)::text AS output_tokens,
      count(*) FILTER (WHERE r.output->'usage'->>'inputTokens' IS NOT NULL)::int AS known_usage,
      count(*) FILTER (WHERE r.output IS NOT NULL)::int AS generated,
      COALESCE(sum(CASE WHEN (r.output->'usage'->>'costUsd') ~ '^[0-9]+(\\.[0-9]+)?$'
        THEN (r.output->'usage'->>'costUsd')::numeric ELSE 0 END),0)::text AS cost_usd,
      count(*) FILTER (WHERE r.output->'usage'->>'costUsd' IS NOT NULL
        AND r.output->'usage'->>'costUsd' <> 'null')::int AS priced_runs
      FROM strivon.review_run r WHERE ${scope} AND r.queued_at>=clock_timestamp()-make_interval(days=>$2)`,
      [orgId, days],
    );
    const repos = await this.pool.query(
      `SELECT count(*) FILTER(WHERE cr.enabled)::int AS enabled,
       count(*) FILTER(WHERE EXISTS(SELECT 1 FROM strivon.review_run r WHERE r.source_host='github.com'
         AND r.installation_id=cr.installation_id AND r.owner=cr.owner AND r.repository=cr.name
         AND r.command='review' AND r.first_started_at>=clock_timestamp()-make_interval(days=>$2)))::int AS active
       FROM strivon.console_repository cr WHERE cr.org_id=$1`,
      [orgId, days],
    );
    const daily = await this.pool.query(
      `SELECT to_char(r.queued_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,
       count(*)::int AS received,count(*) FILTER(WHERE r.status='completed')::int AS completed
       FROM strivon.review_run r WHERE ${scope} AND r.command='review'
       AND r.queued_at>=clock_timestamp()-make_interval(days=>$2)
       GROUP BY 1 ORDER BY 1`,
      [orgId, days],
    );
    const severities = await this.pool.query(
      `SELECT f.value->>'severity' AS severity,count(*)::int AS count
       FROM strivon.review_run r CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.output->'findings','[]'::jsonb)) f(value)
       WHERE ${scope} AND r.command='review' AND r.status='completed'
       AND r.published_at>=clock_timestamp()-make_interval(days=>$2) GROUP BY 1`,
      [orgId, days],
    );
    const monthlySpend = await this.pool.query<{ month_cost: string; priced_runs: number }>(
      `SELECT COALESCE(sum(CASE WHEN (r.output->'usage'->>'costUsd') ~ '^[0-9]+(\\.[0-9]+)?$'
         THEN (r.output->'usage'->>'costUsd')::numeric ELSE 0 END),0)::text AS month_cost,
         count(*) FILTER (WHERE r.output->'usage'->>'costUsd' IS NOT NULL
           AND r.output->'usage'->>'costUsd' <> 'null')::int AS priced_runs
       FROM strivon.review_run r WHERE ${scope} AND r.command='review' AND r.status='completed'
         AND r.queued_at >= date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
      [orgId],
    );
    const queue = await this.pool.query(
      `SELECT r.status,count(*)::int AS count FROM strivon.review_run r
       WHERE ${scope} AND r.status IN ('queued','running','prepared','publishing','reconciling','held') GROUP BY r.status`,
      [orgId],
    );
    const r = result.rows[0];
    return {
      kpis: {
        publishedReviews: r.published_reviews,
        completionRate: r.eligible ? r.published_reviews / r.eligible : null,
        p95LatencySeconds: r.p95 === null ? null : Number(r.p95),
        publishedFindings: r.findings,
        estimatedCostUsd: r.priced_runs > 0 ? Number(r.cost_usd) : null,
        activeRepositories: repos.rows[0].active,
        enabledRepositories: repos.rows[0].enabled,
        inputTokens: Number(r.input_tokens),
        outputTokens: Number(r.output_tokens),
        usageCoverage: r.generated ? r.known_usage / r.generated : null,
      },
      dailyReviews: daily.rows,
      severityDistribution: severities.rows,
      queue: queue.rows,
      recentRuns: (await this.reviews(orgId, days)).slice(0, 12),
      feedback: await this.feedbackScores(orgId, days),
      monthlySpendUsd:
        (monthlySpend.rows[0]?.priced_runs ?? 0) > 0
          ? Number(monthlySpend.rows[0]?.month_cost ?? 0)
          : null,
      days,
      asOf: new Date().toISOString(),
      usageNote:
        "Usage covers saved successful model responses; failed attempts may have unknown usage. Cost is Unavailable when model pricing is not configured.",
    };
  }
}
const scope = `EXISTS (SELECT 1 FROM strivon.console_repository cr WHERE cr.org_id=$1 AND cr.installation_id=r.installation_id
  AND cr.owner=r.owner AND cr.name=r.repository) AND r.source_host='github.com'`;
function iso(value: unknown): string | null {
  return value instanceof Date ? value.toISOString() : typeof value === "string" ? value : null;
}
function githubUrl(r: Record<string, unknown>): string {
  return `https://github.com/${encodeURIComponent(String(r.owner))}/${encodeURIComponent(String(r.repository))}/pull/${r.pr_number}`;
}
function run(r: Record<string, unknown>) {
  return {
    id: r.id,
    owner: r.owner,
    repository: r.repository,
    prNumber: Number(r.pr_number),
    command: r.command,
    status: r.status,
    headSha: r.head_sha,
    queuedAt: iso(r.queued_at),
    publishedAt: iso(r.published_at),
    findings: Number(r.findings),
    mergeGrade: typeof r.merge_grade === "string" ? r.merge_grade : null,
    mergeScore:
      r.merge_score === null || r.merge_score === undefined ? null : Number(r.merge_score),
    lastErrorCode: typeof r.last_error_code === "string" ? r.last_error_code : null,
    attempts: Number(r.attempts ?? 0),
    dryRun: Boolean(r.dry_run),
    githubUrl: githubUrl(r),
  };
}
