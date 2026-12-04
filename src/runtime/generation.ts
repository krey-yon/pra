import {
  createModels,
  createProvider,
  type Api,
  type AssistantMessage,
  type CacheRetention,
  type Context,
  type Message,
  type Model,
  type SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { AppError } from "../errors/app-error.ts";
import type {
  Finding,
  GeneratedOutput,
  GenerationGateway,
  ModelUsage,
  Run,
  Snapshot,
  SnapshotFile,
} from "../execution/contracts.ts";
import { logError } from "../log/log.ts";
import { mergeUsage, runBoundedAgentLoop } from "./agent-loop.ts";
import { endpoint, invalid, type ModelConfig } from "./config.ts";
import { generatePrDiagram } from "./diagram/generator.ts";
import { groupFilesForReview } from "./diff-context.ts";
import { cleanHtmlComments, parseAndAnchorReview } from "./line-anchor.ts";
import { computeMergeSignal } from "./merge-signal.ts";
import { reviewBudget } from "./model-budget.ts";
import {
  buildAskSystemPrompt,
  buildDescribeSystemPrompt,
  buildReviewSystemPrompt,
  formatContextPrompt,
} from "./prompts.ts";
import { factories, normalizeModelBaseUrl, withModelCompat } from "./provider-catalog.ts";
import { evaluateHygieneGates } from "./hygiene-gates.ts";
import { DEFAULT_REPO_POLICY } from "./repo-policy.ts";
import { buildRiskProfile } from "./risk-profile.ts";
import { buildSymbolImpactSummary } from "./symbol-impact.ts";
import { filterFindings, reflectOnFindings, verifyCitationsDeterministically } from "./verifier.ts";

export type Completion = (
  model: Model<Api>,
  context: Context,
  options: SimpleStreamOptions,
) => Promise<AssistantMessage>;

const apis = {
  "openai-completions": openAICompletionsApi,
  "openai-responses": openAIResponsesApi,
  "anthropic-messages": anthropicMessagesApi,
  "google-generative-ai": googleGenerativeAIApi,
};

function getModel(config: ModelConfig): Model<Api> {
  const factory = Object.hasOwn(factories, config.provider)
    ? factories[config.provider as keyof typeof factories]
    : undefined;
  const known = factory?.()
    .getModels()
    .find((m) => m.id === config.modelId);
  if (known) {
    if (config.api !== undefined && config.api !== known.api) throw invalid();
    return withModelCompat({
      ...known,
      baseUrl:
        config.baseUrl === undefined
          ? known.baseUrl
          : normalizeModelBaseUrl(endpoint(config.baseUrl), known.api),
    });
  }
  if (
    !config.baseUrl ||
    !config.api ||
    !Object.hasOwn(apis, config.api) ||
    !config.contextWindow ||
    !config.maxTokens ||
    config.maxTokens >= config.contextWindow
  )
    throw invalid();
  return withModelCompat({
    id: config.modelId,
    name: config.modelId,
    provider: config.provider,
    baseUrl: normalizeModelBaseUrl(endpoint(config.baseUrl), config.api),
    api: config.api as Api,
    contextWindow: config.contextWindow,
    maxTokens: config.maxTokens,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  });
}

function addUsage(
  base: ModelUsage | null,
  extra: ModelUsage | null | undefined,
): ModelUsage | null {
  if (!extra) return base;
  if (!base) return extra;
  return {
    provider: base.provider,
    model: base.model,
    resolvedModel: extra.resolvedModel || base.resolvedModel,
    inputTokens:
      base.inputTokens === null && extra.inputTokens === null
        ? null
        : (base.inputTokens ?? 0) + (extra.inputTokens ?? 0),
    outputTokens:
      base.outputTokens === null && extra.outputTokens === null
        ? null
        : (base.outputTokens ?? 0) + (extra.outputTokens ?? 0),
    cacheReadTokens:
      base.cacheReadTokens === null && extra.cacheReadTokens === null
        ? null
        : (base.cacheReadTokens ?? 0) + (extra.cacheReadTokens ?? 0),
    cacheWriteTokens:
      base.cacheWriteTokens === null && extra.cacheWriteTokens === null
        ? null
        : (base.cacheWriteTokens ?? 0) + (extra.cacheWriteTokens ?? 0),
  };
}

export function createGeneration(config: ModelConfig, injected?: Completion): GenerationGateway {
  const model = getModel(config);
  const api = apis[model.api as keyof typeof apis];
  if (!api) throw invalid();
  const models = createModels();
  models.setProvider(
    createProvider({
      id: config.provider,
      models: [model],
      baseUrl: model.baseUrl,
      auth: {
        apiKey: {
          name: "Host model credential",
          resolve: async () => ({ auth: { apiKey: config.apiKey } }),
        },
      },
      api: api(),
    }),
  );
  const complete: Completion = injected ?? ((m, c, o) => models.completeSimple(m, c, o));

  return {
    async generate(run, snapshot, signal) {
      if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
      const { maxTokens, inputBytes: budget } = reviewBudget(model.contextWindow, model.maxTokens);
      const policy = snapshot.repoPolicy ?? DEFAULT_REPO_POLICY;
      const hasTools = snapshot.repoTools !== undefined;
      const compactionThresholdBytes = Math.floor(budget * 0.72);

      if (run.command === "review") {
        return generateReview({
          run,
          snapshot,
          model,
          complete,
          config,
          budget,
          maxTokens,
          compactionThresholdBytes,
          policy,
          hasTools,
          signal,
        });
      }

      if (run.command === "diagram") {
        if (hasTools && !snapshot.impactSummary && snapshot.files.length > 0 && !signal.aborted) {
          const impact = await buildSymbolImpactSummary({
            files: snapshot.files,
            repoTools: snapshot.repoTools,
            signal,
          });
          if (impact) snapshot.impactSummary = impact;
        }
        const diagResult = await generatePrDiagram({
          run,
          snapshot,
          model,
          complete,
          provider: config.provider,
          modelId: config.modelId,
          budget,
          maxTokens,
          compactionThresholdBytes,
          signal,
        });
        return {
          body: diagResult.diagram.explanation,
          findings: [],
          partial: diagResult.partial,
          usage: diagResult.usage,
          diagram: diagResult.diagram,
        };
      }

      const packed = formatContextPrompt({
        run,
        snapshot,
        files: snapshot.files,
        budgetBytes: budget,
      });
      if (
        Buffer.byteLength(packed.text, "utf8") > budget ||
        (snapshot.files.length > 0 && packed.includedFiles.length === 0)
      ) {
        throw new AppError("model_context_limit", "review context exceeds selected model budget");
      }

      const systemPrompt =
        run.command === "describe"
          ? buildDescribeSystemPrompt(hasTools)
          : buildAskSystemPrompt(hasTools, Boolean(run.replyToCommentId));

      const loopResult = await runBoundedAgentLoop({
        model,
        complete,
        systemPrompt,
        userPrompt: packed.text,
        maxTokens,
        compactionThresholdBytes,
        maxTurns: run.command === "describe" ? 3 : 4,
        provider: config.provider,
        modelId: config.modelId,
        repoTools: snapshot.repoTools,
        sessionId: `${run.owner}/${run.repository}#${run.prNumber}:${snapshot.headSha}`,
        cacheRetention: "short",
        signal,
      });

      if (!loopResult.text.trim() || loopResult.text.length > 30_000) throw outputError();
      const body = cleanHtmlComments(loopResult.text).trim();
      if (!body) throw outputError();

      const output: GeneratedOutput = {
        body,
        findings: [],
        partial: snapshot.partial || packed.partial,
        usage: loopResult.usage,
      };
      if (output.partial) {
        output.body +=
          "\n\nCoverage is partial: some files or context were omitted by the configured review limits.";
      }
      return output;
    },
  };
}

async function generateReview(options: {
  run: Run;
  snapshot: Snapshot;
  model: Model<Api>;
  complete: Completion;
  config: ModelConfig;
  budget: number;
  maxTokens: number;
  compactionThresholdBytes: number;
  policy: NonNullable<Snapshot["repoPolicy"]>;
  hasTools: boolean;
  signal: AbortSignal;
}): Promise<GeneratedOutput> {
  const {
    run,
    snapshot,
    model,
    complete,
    config,
    budget,
    maxTokens,
    compactionThresholdBytes,
    policy,
    hasTools,
    signal,
  } = options;

  const riskProfile = buildRiskProfile(snapshot.files);
  if (hasTools && !snapshot.impactSummary && snapshot.files.length > 0 && !signal.aborted) {
    const impact = await buildSymbolImpactSummary({
      files: snapshot.files,
      repoTools: snapshot.repoTools,
      signal,
    });
    if (impact) snapshot.impactSummary = impact;
  }

  const systemPrompt = buildReviewSystemPrompt({
    mode: run.reviewMode === "improve" ? "improve" : "review",
    enableSuggestions: policy.enableSuggestions,
    hasTools,
    riskGuidance: riskProfile.guidance,
  });

  // Divide-and-conquer file bundles for large PRs when tools/live runtime are enabled;
  // single-pass packing when offline or PR fits within one bundle.
  const bundleLimitBytes = Math.max(4_000, Math.floor(budget * 0.72));
  const bundles = hasTools
    ? groupFilesForReview(snapshot.files, bundleLimitBytes, 10).slice(0, 4)
    : [snapshot.files];

  const omittedBundles =
    hasTools && groupFilesForReview(snapshot.files, bundleLimitBytes, 10).length > 4;

  const bundleSummaries: string[] = [];
  const rawFindings: Finding[] = [];
  const collectedEvidence: string[] = [];
  let partial = snapshot.partial || omittedBundles;
  let totalUsage: ModelUsage | null = null;

  const bundleSpecs: Array<{
    bundleFiles: SnapshotFile[];
    bundleLabel?: string;
    maxTurns: number;
    allowPartialDropOnRepair: boolean;
  }> =
    bundles.length === 0
      ? [{ bundleFiles: [], maxTurns: 2, allowPartialDropOnRepair: false }]
      : bundles.map((bundleFiles, i) => ({
          bundleFiles,
          bundleLabel: bundles.length > 1 ? `Batch ${i + 1} of ${bundles.length}` : undefined,
          maxTurns: hasTools ? (bundles.length > 1 ? 4 : 6) : 1,
          allowPartialDropOnRepair: true,
        }));

  for (const spec of bundleSpecs) {
    const result = await runAndAnchorBundle({
      run,
      snapshot,
      bundleFiles: spec.bundleFiles,
      bundleLabel: spec.bundleLabel,
      maxTurns: spec.maxTurns,
      allowPartialDropOnRepair: spec.allowPartialDropOnRepair,
      model,
      complete,
      config,
      systemPrompt,
      budget,
      maxTokens,
      compactionThresholdBytes,
      maxFindings: policy.maxFindings,
      signal,
    });
    totalUsage = addUsage(totalUsage, result.usage);
    partial = partial || result.partial;
    collectedEvidence.push(...result.toolEvidence);
    bundleSummaries.push(result.body);
    rawFindings.push(...result.findings);
  }

  let { findings } = filterFindings(rawFindings, snapshot, policy);
  if (policy.verifyFindings && findings.length > 0) {
    findings = verifyCitationsDeterministically(findings, snapshot, collectedEvidence).findings;
  }

  if (hasTools && policy.verifyFindings && findings.length > 0 && !signal.aborted) {
    const reflected = await reflectOnFindings({
      findings,
      snapshot,
      toolEvidence: collectedEvidence,
      model,
      complete,
      signal,
    });
    findings = reflected.findings;
    totalUsage = addUsage(totalUsage, reflected.usageDelta);
  }

  const uniqueSummaries = [...new Set(bundleSummaries.map((s) => s.trim()).filter(Boolean))];
  let body = cleanHtmlComments(uniqueSummaries.join("\n\n")).trim();
  if (!body) throw outputError();

  if (partial) {
    body +=
      "\n\nCoverage is partial: some files or context were omitted by the configured review limits.";
  }

  const mergeSignal = computeMergeSignal({
    files: snapshot.files,
    findings,
    riskCategories: riskProfile.categories,
    riskTags: riskProfile.summary ? riskProfile.summary.split(", ").filter(Boolean) : [],
    partial,
  });

  const hygiene = evaluateHygieneGates(snapshot, policy);

  return {
    body,
    findings,
    partial,
    usage: totalUsage,
    mergeSignal,
    riskCategories: riskProfile.categories,
    ...(hygiene.checks.length > 0 ? { hygiene } : {}),
    ...(policy.enableFixLinks === false || policy.enableTriggerButtons === false
      ? {
          renderOptions: {
            ...(policy.enableFixLinks === false ? { enableFixLinks: false } : {}),
            ...(policy.enableTriggerButtons === false ? { enableTriggerButtons: false } : {}),
          },
        }
      : {}),
  };
}

type BundleRunResult = {
  body: string;
  findings: Finding[];
  partial: boolean;
  usage: ModelUsage | null;
  toolEvidence: string[];
};

async function runAndAnchorBundle(options: {
  run: Run;
  snapshot: Snapshot;
  bundleFiles: SnapshotFile[];
  bundleLabel?: string;
  maxTurns: number;
  allowPartialDropOnRepair: boolean;
  model: Model<Api>;
  complete: Completion;
  config: ModelConfig;
  systemPrompt: string;
  budget: number;
  maxTokens: number;
  compactionThresholdBytes: number;
  maxFindings: number;
  signal: AbortSignal;
}): Promise<BundleRunResult> {
  const {
    run,
    snapshot,
    bundleFiles,
    bundleLabel,
    maxTurns,
    allowPartialDropOnRepair,
    model,
    complete,
    config,
    systemPrompt,
    budget,
    maxTokens,
    compactionThresholdBytes,
    maxFindings,
    signal,
  } = options;

  const packed = formatContextPrompt({
    run,
    snapshot,
    files: bundleFiles,
    budgetBytes: budget,
    bundleLabel,
  });
  if (
    Buffer.byteLength(packed.text, "utf8") > budget ||
    (bundleFiles.length > 0 && packed.includedFiles.length === 0)
  ) {
    throw new AppError("model_context_limit", "review context exceeds selected model budget");
  }

  const sessionId = `${run.owner}/${run.repository}#${run.prNumber}:${snapshot.headSha}`;
  const res = await runBoundedAgentLoop({
    model,
    complete,
    systemPrompt,
    userPrompt: packed.text,
    maxTokens,
    compactionThresholdBytes,
    maxTurns,
    provider: config.provider,
    modelId: config.modelId,
    repoTools: snapshot.repoTools,
    sessionId,
    cacheRetention: "short",
    signal,
  });

  const anchorFiles = bundleFiles.length === 0 ? [] : packed.includedFiles;
  let usage = res.usage;

  try {
    const parsed = validateAndAnchorReview(res.text, anchorFiles, maxFindings, false);
    return {
      body: parsed.body,
      findings: parsed.findings,
      partial: packed.partial,
      usage,
      toolEvidence: res.toolEvidence,
    };
  } catch (err) {
    if (!(err instanceof AppError) || err.code !== "invalid_model_output") {
      throw err;
    }

    const repair = await runRepairTurn({
      model,
      complete,
      systemPrompt,
      initialUserPrompt: packed.text,
      priorAssistantText: res.text,
      errorReason: err.message,
      anchorFiles,
      maxTokens,
      provider: config.provider,
      modelId: config.modelId,
      sessionId,
      cacheRetention: "short",
      signal,
    });
    usage = addUsage(usage, repair.usage);

    const parsed = validateAndAnchorReview(
      repair.text,
      anchorFiles,
      maxFindings,
      allowPartialDropOnRepair,
    );
    return {
      body: parsed.body,
      findings: parsed.findings,
      partial: packed.partial,
      usage,
      toolEvidence: res.toolEvidence,
    };
  }
}

function validateAndAnchorReview(
  text: string,
  files: SnapshotFile[],
  maxFindings: number,
  allowPartialDrop: boolean,
): { body: string; findings: Finding[] } {
  if (!text.trim()) {
    throw new AppError("invalid_model_output", "model returned empty output");
  }
  if (text.length > 30_000) {
    throw new AppError("invalid_model_output", "model output exceeded 30,000 character limit");
  }
  return parseAndAnchorReview(text, files, maxFindings, { allowPartialDrop });
}

function formatAnchorHints(files: readonly SnapshotFile[]): string {
  if (files.length === 0) {
    return "No diff files are available; return an empty `findings` array (`[]`) with a concise `summary`.";
  }
  return files
    .slice(0, 20)
    .map((f) => {
      const hunkLines = f.hunkRightLines?.length ? f.hunkRightLines : f.changedLines;
      const preview = hunkLines.slice(0, 40).join(", ");
      const suffix = hunkLines.length > 40 ? ", ..." : "";
      return `- ${f.path}: [${preview}${suffix}]`;
    })
    .join("\n");
}

async function runRepairTurn(options: {
  model: Model<Api>;
  complete: Completion;
  systemPrompt: string;
  initialUserPrompt: string;
  priorAssistantText: string;
  errorReason: string;
  anchorFiles: readonly SnapshotFile[];
  maxTokens: number;
  provider: string;
  modelId: string;
  sessionId?: string;
  cacheRetention?: CacheRetention;
  signal: AbortSignal;
}): Promise<{ text: string; usage: ModelUsage | null }> {
  const {
    model,
    complete,
    systemPrompt,
    initialUserPrompt,
    priorAssistantText,
    errorReason,
    anchorFiles,
    maxTokens,
    provider,
    modelId,
    sessionId,
    cacheRetention = "short",
    signal,
  } = options;
  if (signal.aborted) throw new AppError("model_aborted", "model request aborted");

  const now = Date.now();
  const messages: Message[] = [{ role: "user", content: initialUserPrompt, timestamp: now }];
  const trimmedPrior = priorAssistantText.trim();
  if (trimmedPrior) {
    const priorMessage: AssistantMessage = {
      role: "assistant",
      api: model.api,
      provider,
      model: modelId,
      content: [{ type: "text", text: trimmedPrior.slice(0, 12_000) }],
      stopReason: "stop",
      timestamp: now,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    messages.push(priorMessage);
  }

  const repairInstructions = [
    "Your previous review response failed validation and could not be published.",
    `Error: ${errorReason}`,
    ...(trimmedPrior ? [] : ["Previous output was empty."]),
    "",
    "Valid file paths and diff hunk line numbers you may anchor findings to:",
    formatAnchorHints(anchorFiles),
    "",
    'Return ONLY a single valid JSON object matching {"summary":"...","findings":[{"path":"exact repo path","line":1,"title":"short headline","category":"security|concurrency|reliability|contract","body":"evidence and fix","severity":"low|medium|high"}]} with no extra prose.',
  ].join("\n");

  messages.push({ role: "user", content: repairInstructions, timestamp: now });

  let result: AssistantMessage;
  try {
    result = await complete(
      model,
      { systemPrompt, messages },
      {
        signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
        maxTokens,
        timeoutMs: 45_000,
        maxRetries: 0,
        cacheRetention,
        ...(sessionId ? { sessionId } : {}),
        toolChoice: "none",
      },
    );
  } catch {
    logError(`model_repair_error:${provider}:${modelId}`);
    throw new AppError("model_request_failed", "model request failed");
  }

  if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
  if (result.stopReason === "error") {
    logError(`model_repair_stop_error:${provider}:${modelId}`);
    throw new AppError("model_request_failed", "model request failed");
  }
  if (result.stopReason !== "stop") {
    throw new AppError(
      result.stopReason === "aborted" ? "model_aborted" : "invalid_model_output",
      "model did not produce a complete response",
    );
  }

  const text = result.content
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");
  const usage = mergeUsage(null, result, provider, modelId);
  return { text, usage };
}

function outputError(): AppError {
  return new AppError("invalid_model_output", "model returned invalid structured output");
}
