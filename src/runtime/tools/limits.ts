/**
 * Central host limits for repository tools.
 *
 * These are initial engineering choices from the programmable-tool-calling
 * plan. Existing lower provider, parent, policy and phase limits always win.
 * Values are injected smaller in tests and measured before tuning.
 */
export const TOOL_LIMITS = {
  /** Direct loop: attempted tool calls per investigation turn. */
  maxCallsPerTurn: 6,

  /** Time: shared generation deadline, per-loop and per-tool deadlines. */
  generationDeadlineMs: 90_000,
  reviewerLoopDeadlineMs: 60_000,
  criticDeadlineMs: 25_000,
  perToolDeadlineMs: 10_000,
  finalCallReserveMs: 10_000,

  /** Input: serialized arguments per direct call, path and search query. */
  maxArgumentBytes: 8_192,
  maxPathChars: 1_000,
  maxSearchQueryChars: 120,

  /** Result: per read, per search/list and per error including envelope. */
  maxReadResultBytes: 16_384,
  maxSearchResultBytes: 8_192,
  maxListResultBytes: 8_192,
  maxErrorBytes: 1_024,
  maxReadLines: 260,

  /** Run: shared HTTP attempts, concurrency, negative cache and local scans. */
  maxHttpAttemptsPerRun: 40,
  maxConcurrentGitHubFetches: 3,
  negativeCacheTtlMs: 30_000,
  maxLocalSearchPaths: 600,
  maxLocalSearchBytes: 8 * 1024 * 1024,
  maxLocalSnapshotCacheBytes: 16 * 1024 * 1024,
} as const;
