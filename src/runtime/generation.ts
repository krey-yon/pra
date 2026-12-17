import {
  createModels,
  createProvider,
  type Api,
  type AssistantMessage,
  type Context,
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
} from "../execution/contracts.ts";
import { runBoundedAgentLoop } from "./agent-loop.ts";
import { endpoint, invalid, type ModelConfig } from "./config.ts";
import { generatePrDiagram } from "./diagram/generator.ts";
import { buildTestContextSummary, groupFilesForReview } from "./diff-context.ts";
import {
  cleanHtmlComments,
  parseAndAnchorReview,
  partitionFindingsByAnchor,
} from "./line-anchor.ts";
import { computeMergeSignal } from "./merge-signal.ts";
import { reviewBudget } from "./model-budget.ts";
import {
  buildAskSystemPrompt,
  buildChecksSystemPrompt,
  buildDescribeSystemPrompt,
  buildReviewSystemPrompt,
  formatContextPrompt,
} from "./prompts.ts";
import { factories, normalizeModelBaseUrl, withModelCompat } from "./provider-catalog.ts";
import { resolveModelCost, roundCostUsd } from "./pricing.ts";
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
    if (
      config.pricing !== undefined &&
      resolveModelCost(config.provider, config.modelId, known.cost, config.pricing) === null
    ) {
      throw invalid();
    }
    const cost =
      resolveModelCost(config.provider, config.modelId, known.cost, config.pricing) ?? known.cost;
    return withModelCompat({
      ...known,
      baseUrl:
        config.baseUrl === undefined
          ? known.baseUrl
          : normalizeModelBaseUrl(endpoint(config.baseUrl), known.api),
      cost,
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
    cost: resolveModelCost(config.provider, config.modelId, undefined, config.pricing) ?? {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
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
    costUsd:
      base.costUsd === null ||
      base.costUsd === undefined ||
      extra.costUsd === null ||
      extra.costUsd === undefined
        ? null
        : roundCostUsd(base.costUsd + extra.costUsd),
  };
}

export type GenerationOptions = {
  utilityModelConfig?: ModelConfig;
  utilityComplete?: Completion;
};

export function createGeneration(
  config: ModelConfig,
  injected?: Completion,
  options: GenerationOptions = {},
): GenerationGateway {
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

  const utilityModel = options.utilityModelConfig ? getModel(options.utilityModelConfig) : null;
  let utilityComplete: Completion | null = null;
  if (utilityModel && options.utilityModelConfig) {
    if (options.utilityComplete) {
      utilityComplete = options.utilityComplete;
    } else if (injected) {
      utilityComplete = injected;
    } else {
      const utilityApi = apis[utilityModel.api as keyof typeof apis];
      if (!utilityApi) throw invalid();
      const utilityModels = createModels();
      const utilityConfig = options.utilityModelConfig;
      utilityModels.setProvider(
        createProvider({
          id: utilityConfig.provider,
          models: [utilityModel],
          baseUrl: utilityModel.baseUrl,
          auth: {
            apiKey: {
              name: "Host model credential",
              resolve: async () => ({ auth: { apiKey: utilityConfig.apiKey } }),
            },
          },
          api: utilityApi(),
        }),
      );
      utilityComplete = (m, c, o) => utilityModels.completeSimple(m, c, o);
    }
  }
  const utilityRoute =
    utilityModel && utilityComplete && options.utilityModelConfig
      ? { model: utilityModel, complete: utilityComplete, config: options.utilityModelConfig }
      : undefined;

  return {
    async generate(run, snapshot, signal) {
      if (signal.aborted) throw new AppError("model_aborted", "model request aborted");
      const policy = snapshot.repoPolicy ?? DEFAULT_REPO_POLICY;
      const hasTools = snapshot.repoTools !== undefined;

      if (run.command === "review") {
        const { maxTokens, inputBytes: budget } = reviewBudget(
          model.contextWindow,
          model.maxTokens,
        );
        return generateReview({
          run,
          snapshot,
          model,
          complete,
          config,
          budget,
          maxTokens,
          compactionThresholdBytes: Math.floor(budget * 0.72),
          policy,
          hasTools,
          utility: utilityRoute
            ? { model: utilityRoute.model, complete: utilityRoute.complete }
            : undefined,
          signal,
        });
      }

      const useUtility =
        (run.command === "describe" || run.command === "diagram") && utilityRoute !== undefined;
      const activeModel = useUtility ? utilityRoute.model : model;
      const activeComplete = useUtility ? utilityRoute.complete : complete;
      const activeConfig = useUtility ? utilityRoute.config : config;
      const { maxTokens, inputBytes: budget } = reviewBudget(
        activeModel.contextWindow,
        activeModel.maxTokens,
      );
      const compactionThresholdBytes = Math.floor(budget * 0.72);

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
          model: activeModel,
          complete: activeComplete,
          provider: activeConfig.provider,
          modelId: activeConfig.modelId,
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
          : run.command === "checks"
            ? buildChecksSystemPrompt(hasTools)
            : buildAskSystemPrompt(hasTools, Boolean(run.replyToCommentId));

      const loopResult = await runBoundedAgentLoop({
        model: activeModel,
        complete: activeComplete,
        systemPrompt,
        userPrompt: packed.text,
        maxTokens,
        compactionThresholdBytes,
        maxTurns: run.command === "describe" ? 3 : run.command === "checks" ? 4 : 4,
        provider: activeConfig.provider,
        modelId: activeConfig.modelId,
        repoTools: snapshot.repoTools,
        trace: snapshot.trace,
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
  utility?: { model: Model<Api>; complete: Completion };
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
  const relatedTests =
    snapshot.files.length > 0 && !signal.aborted
      ? await buildTestContextSummary({
          files: snapshot.files,
          repoTools: snapshot.repoTools,
          signal,
        }).catch(() => "")
      : "";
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

  if (bundles.length === 0) {
    // PR had only ignored files (e.g. lockfiles/assets). Run single metadata-level summary cleanly.
    const packed = formatContextPrompt({
      run,
      snapshot,
      files: [],
      budgetBytes: budget,
      relatedTests,
    });
    const res = await runBoundedAgentLoop({
      model,
      complete,
      systemPrompt,
      userPrompt: packed.text,
      maxTokens,
      compactionThresholdBytes,
      maxTurns: 2,
      provider: config.provider,
      modelId: config.modelId,
      repoTools: snapshot.repoTools,
      trace: snapshot.trace,
      signal,
    });
    if (!res.text.trim() || res.text.length > 30_000) throw outputError();
    const parsed = parseAndAnchorReview(res.text, [], policy.maxFindings, {
      allowOutOfDiff: hasTools,
    });
    totalUsage = res.usage;
    partial = partial || packed.partial;
    collectedEvidence.push(...res.toolEvidence);
    bundleSummaries.push(parsed.body);
    rawFindings.push(...parsed.findings);
  } else {
    for (let i = 0; i < bundles.length; i++) {
      const bundleFiles = bundles[i]!;
      const bundleLabel = bundles.length > 1 ? `Batch ${i + 1} of ${bundles.length}` : undefined;
      const packed = formatContextPrompt({
        run,
        snapshot,
        files: bundleFiles,
        budgetBytes: budget,
        bundleLabel,
        relatedTests,
      });
      if (
        Buffer.byteLength(packed.text, "utf8") > budget ||
        (bundleFiles.length > 0 && packed.includedFiles.length === 0)
      ) {
        throw new AppError("model_context_limit", "review context exceeds selected model budget");
      }
      if (packed.partial) partial = true;

      const res = await runBoundedAgentLoop({
        model,
        complete,
        systemPrompt,
        userPrompt: packed.text,
        maxTokens,
        compactionThresholdBytes,
        maxTurns: hasTools ? (bundles.length > 1 ? 4 : 6) : 1,
        provider: config.provider,
        modelId: config.modelId,
        repoTools: snapshot.repoTools,
        trace: snapshot.trace,
        signal,
      });
      if (!res.text.trim() || res.text.length > 30_000) throw outputError();
      const parsed = parseAndAnchorReview(res.text, packed.includedFiles, policy.maxFindings, {
        allowOutOfDiff: hasTools,
      });
      totalUsage = addUsage(totalUsage, res.usage);
      collectedEvidence.push(...res.toolEvidence);
      bundleSummaries.push(parsed.body);
      rawFindings.push(...parsed.findings);
    }
  }

  let { findings } = filterFindings(rawFindings, snapshot, policy);
  if (policy.verifyFindings && findings.length > 0) {
    findings = verifyCitationsDeterministically(findings, snapshot, collectedEvidence).findings;
  }

  let verificationStatus: GeneratedOutput["verificationStatus"];
  let degradedVerification = false;
  if (hasTools && policy.verifyFindings && findings.length > 0 && !signal.aborted) {
    const reflected = await reflectOnFindings({
      findings,
      snapshot,
      toolEvidence: collectedEvidence,
      model,
      complete,
      ...(options.utility
        ? { utilityModel: options.utility.model, utilityComplete: options.utility.complete }
        : {}),
      signal,
    });
    findings = reflected.findings;
    totalUsage = addUsage(totalUsage, reflected.usageDelta);
    if (reflected.status !== "skipped") {
      verificationStatus = reflected.degraded ? "degraded" : "applied";
      degradedVerification = reflected.degraded;
    }
  }

  const partitioned = partitionFindingsByAnchor(findings, snapshot.files);
  findings = partitioned.inlineFindings;
  const annotationFindings = partitioned.annotationFindings;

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

  const renderOptions: NonNullable<GeneratedOutput["renderOptions"]> = {};
  if (policy.enableFixLinks === false) renderOptions.enableFixLinks = false;
  if (policy.enableTriggerButtons === false) renderOptions.enableTriggerButtons = false;
  if (policy.commentMode && policy.commentMode !== "sticky") {
    renderOptions.commentMode = policy.commentMode;
  }
  if (policy.describeMode && policy.describeMode !== "comment") {
    renderOptions.describeMode = policy.describeMode;
  }
  return {
    body,
    findings,
    partial,
    usage: totalUsage,
    ...(verificationStatus ? { verificationStatus } : {}),
    ...(degradedVerification ? { degradedVerification: true } : {}),
    ...(annotationFindings.length ? { annotationFindings } : {}),
    mergeSignal,
    riskCategories: riskProfile.categories,
    ...(Object.keys(renderOptions).length ? { renderOptions } : {}),
  };
}

function outputError(): AppError {
  return new AppError("invalid_model_output", "model returned invalid structured output");
}
