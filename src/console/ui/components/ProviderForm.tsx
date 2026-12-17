import { useEffect, useState, type FormEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Code } from "@astryxdesign/core/Code";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch, fmtNumber, providerDisplayName } from "../api.ts";
import type { ModelOption, SavedConnection, SetupPayload } from "../types.ts";
import { InlineStatusMessage, SelectorField } from "./FormPrimitives.tsx";

const PROTOCOL_LABELS: Record<string, string> = {
  "openai-completions": "OpenAI Chat Completions",
  "openai-responses": "OpenAI Responses",
  "anthropic-messages": "Anthropic Messages",
  "google-generative-ai": "Google Generative AI",
};

export function ProviderConnectionForm({
  setup,
  connectionId,
  initialProvider,
  isSettings,
  isEmbedded = false,
  onBack,
  onSaved,
}: {
  readonly setup: SetupPayload;
  readonly connectionId: string | null;
  readonly initialProvider: string | null;
  readonly isSettings: boolean;
  readonly isEmbedded?: boolean;
  readonly onBack?: () => void;
  readonly onSaved: () => Promise<void> | void;
}) {
  const providers = setup.providers.length
    ? setup.providers
    : [
        { id: "ollama", name: "Ollama (local)" },
        { id: "vllm", name: "vLLM (local/LAN)" },
        { id: "openai", name: "OpenAI" },
        { id: "anthropic", name: "Anthropic" },
        { id: "google", name: "Google Gemini" },
        { id: "openrouter", name: "OpenRouter" },
        { id: "deepseek", name: "DeepSeek" },
        { id: "groq", name: "Groq" },
        { id: "custom", name: "Custom compatible endpoint" },
      ];

  const editing: Partial<SavedConnection> = initialProvider
    ? {}
    : setup.connections.find((c) => c.id === connectionId) || setup.provider || {};

  const [provider, setProvider] = useState(
    initialProvider || editing.provider || providers[0]?.id || "openai",
  );
  const [models, setModels] = useState<ModelOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelChoice, setModelChoice] = useState("__manual__");
  const [manualModelId, setManualModelId] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiProtocol, setApiProtocol] = useState("openai-completions");
  const [contextWindow, setContextWindow] = useState("128000");
  const [maxTokens, setMaxTokens] = useState("4096");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "idle" | "error" | "success"; text: string }>({
    kind: "idle",
    text: "",
  });

  useEffect(() => {
    if (initialProvider) {
      setProvider(initialProvider);
      setApiKey("");
    } else if (connectionId) {
      const target = setup.connections.find((c) => c.id === connectionId);
      if (target) setProvider(target.provider);
    }
  }, [connectionId, initialProvider, setup.connections]);

  useEffect(() => {
    let cancelled = false;
    setModelsLoading(true);
    setStatusMsg({ kind: "idle", text: "" });

    void apiFetch<{ models: ModelOption[] }>(`/api/models?provider=${encodeURIComponent(provider)}`)
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data.models) ? data.models : [];
        setModels(list);
        applyProviderDefaults(provider, list);
      })
      .catch(() => {
        if (cancelled) return;
        setModels([]);
        applyProviderDefaults(provider, []);
      })
      .finally(() => {
        if (!cancelled) setModelsLoading(false);
      });

    function applyProviderDefaults(chosen: string, list: ModelOption[]) {
      const saved = editing.provider === chosen ? editing : {};
      const known = list.find((m) => m.id === saved.modelId);
      const isLocalPreset = chosen === "ollama" || chosen === "vllm";
      const isCustom = chosen === "custom" || isLocalPreset;
      const manual = isCustom || (!known && Boolean(saved.modelId)) || list.length === 0;
      const availableProtocols = isCustom
        ? Object.keys(PROTOCOL_LABELS)
        : [...new Set(list.map((m) => m.api))].filter((id) => Object.hasOwn(PROTOCOL_LABELS, id));
      const nextProto = availableProtocols.includes(saved.api ?? "")
        ? (saved.api as string)
        : availableProtocols.includes(list[0]?.api ?? "")
          ? list[0]!.api
          : availableProtocols[0] || "openai-completions";

      const nativeBaseFor = (proto: string) => {
        if (
          saved.api === proto &&
          saved.baseUrl &&
          list.some((m) => m.api === proto && m.baseUrl === saved.baseUrl)
        ) {
          return saved.baseUrl;
        }
        return list.find((m) => m.api === proto && m.baseUrl)?.baseUrl || "";
      };

      const localDefaultBase =
        chosen === "ollama"
          ? "http://localhost:11434/v1"
          : chosen === "vllm"
            ? "http://localhost:8000/v1"
            : "";
      const nextBase = isLocalPreset
        ? saved.baseUrl || localDefaultBase
        : isCustom
          ? saved.baseUrl || list[0]?.baseUrl || ""
          : nativeBaseFor(nextProto);
      const savedManual = !known && Boolean(saved.modelId);

      setModelChoice(manual ? "__manual__" : saved.modelId || list[0]?.id || "__manual__");
      setManualModelId(saved.modelId || "");
      setApiProtocol(nextProto);
      setBaseUrl(nextBase);
      setContextWindow(savedManual && saved.contextWindow ? String(saved.contextWindow) : "128000");
      setMaxTokens(savedManual && saved.maxTokens ? String(saved.maxTokens) : "4096");
    }

    return () => {
      cancelled = true;
    };
  }, [provider, connectionId, initialProvider]);

  const savedForProvider = editing.provider === provider ? editing : {};
  const isLocalPreset = provider === "ollama" || provider === "vllm";
  const isCustom = provider === "custom" || isLocalPreset;
  const isManual = modelChoice === "__manual__";
  const protocols = isCustom
    ? Object.keys(PROTOCOL_LABELS)
    : [...new Set(models.map((m) => m.api))].filter((id) => Object.hasOwn(PROTOCOL_LABELS, id));
  const selectedModel = models.find((m) => m.id === modelChoice);
  const missingNativeMetadata = isManual && !isCustom && (!baseUrl || protocols.length === 0);

  function handleProtocolChange(nextProto: string) {
    setApiProtocol(nextProto);
    if (!isCustom) {
      const nextBase = models.find((m) => m.api === nextProto && m.baseUrl)?.baseUrl || "";
      setBaseUrl(nextBase);
    }
  }

  function handleManualIdChange(nextId: string) {
    setManualModelId(nextId);
    const trimmed = nextId.trim();
    if (trimmed !== "" && trimmed === savedForProvider.modelId) {
      setContextWindow(
        savedForProvider.contextWindow ? String(savedForProvider.contextWindow) : "128000",
      );
      setMaxTokens(savedForProvider.maxTokens ? String(savedForProvider.maxTokens) : "4096");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const domProvider =
      (document.getElementById("model-provider") as HTMLInputElement | null)?.value ?? provider;
    let domChoice =
      (document.getElementById("model-choice") as HTMLInputElement | null)?.value ?? modelChoice;
    const domKey =
      (document.getElementById("model-api-key") as HTMLInputElement | null)?.value ?? apiKey;
    const domManualId =
      (document.getElementById("model-id") as HTMLInputElement | null)?.value ?? manualModelId;
    const domBaseUrl =
      (document.getElementById("model-base-url") as HTMLInputElement | null)?.value ?? baseUrl;
    const domApi =
      (document.getElementById("model-api") as HTMLInputElement | null)?.value ?? apiProtocol;
    const domContext =
      (document.getElementById("model-context-window") as HTMLInputElement | null)?.value ??
      contextWindow;
    const domMaxTokens =
      (document.getElementById("model-max-tokens") as HTMLInputElement | null)?.value ?? maxTokens;

    setBusy(true);
    setStatusMsg({ kind: "idle", text: "" });

    if (modelsLoading) {
      try {
        const res = await apiFetch<{ models: ModelOption[] }>(
          `/api/models?provider=${encodeURIComponent(domProvider)}`,
        );
        const list = Array.isArray(res.models) ? res.models : [];
        if (list[0]?.id) domChoice = list[0].id;
      } catch {
        // Fall back to manual or current state if catalog fetch fails.
      }
    }

    const manualMode = domChoice === "__manual__";
    const payload: Record<string, unknown> = {
      connectionId: connectionId || undefined,
      provider: domProvider,
      modelId: manualMode ? domManualId.trim() : domChoice,
      apiKey: domKey.trim(),
    };
    if (manualMode) {
      payload.baseUrl = domBaseUrl.trim();
      payload.api = domApi;
      payload.contextWindow = Number(domContext);
      payload.maxTokens = Number(domMaxTokens);
    }

    try {
      await apiFetch("/api/setup/provider", { method: "POST", body: payload });
      setApiKey("");
      await onSaved();
    } catch (error) {
      setStatusMsg({
        kind: "error",
        text: error instanceof Error ? error.message : "Model connection test failed.",
      });
    } finally {
      setBusy(false);
    }
  }

  const formContent = (
    <form id="provider-form" method="post" onSubmit={(e) => void handleSubmit(e)}>
      <VStack gap={4}>
        {!isSettings ? (
          <VStack gap={0.5}>
            <Heading level={2}>Your model provider</Heading>
            <Text size="sm" color="secondary">
              Select a provider and model. Verification sends one small test probe with no code.
            </Text>
          </VStack>
        ) : null}

        <FormLayout>
          <SelectorField
            id="model-provider"
            label="Provider"
            hasSearch
            value={provider}
            onChange={(val) => {
              setProvider(val);
              setApiKey("");
            }}
            options={providers.map((p) => ({
              value: p.id,
              label: p.name || providerDisplayName(p.id, providers),
              description: p.id === "custom" ? "Custom OpenAI/Anthropic/Google endpoint" : p.id,
            }))}
          />

          {modelsLoading ? (
            <Text size="sm" color="secondary" role="status">
              Loading model choices…
            </Text>
          ) : (
            <VStack gap={3}>
              {!isCustom ? (
                <SelectorField
                  id="model-choice"
                  label="Model"
                  hasSearch
                  value={modelChoice}
                  onChange={setModelChoice}
                  options={[
                    ...models.map((m) => ({
                      value: m.id,
                      label: m.name || m.id,
                      description: `${m.id} · ${fmtNumber(m.contextWindow)} ctx`,
                    })),
                    {
                      value: "__manual__",
                      label: "Enter a model ID manually",
                      description: "Use any model ID available on this provider",
                    },
                  ]}
                />
              ) : (
                <input
                  type="hidden"
                  id="model-choice"
                  name="model-choice"
                  value="__manual__"
                  readOnly
                />
              )}

              {selectedModel && !isManual ? (
                <Text id="model-metadata" size="sm" color="secondary" hasTabularNumbers>
                  {fmtNumber(selectedModel.contextWindow)} token context · {selectedModel.api}
                </Text>
              ) : null}

              {isManual ? (
                <VStack gap={3} padding={3} className="strivon-subpanel">
                  <Grid columns={{ minWidth: 200, max: 2, repeat: "fit" }} gap={3}>
                    <TextInput
                      id="model-id"
                      htmlName="model-id"
                      label="Exact model ID"
                      value={manualModelId}
                      onChange={handleManualIdChange}
                      placeholder={isCustom ? "e.g. gpt-4o-mini" : "e.g. qwen/qwen3.8-27b"}
                      autoComplete="off"
                      isRequired={isManual}
                    />
                    {isCustom || protocols.length > 1 ? (
                      <SelectorField
                        id="model-api"
                        label="API protocol"
                        value={apiProtocol}
                        onChange={handleProtocolChange}
                        options={(protocols.length ? protocols : ["openai-completions"]).map(
                          (id) => ({
                            value: id,
                            label: PROTOCOL_LABELS[id] || id,
                          }),
                        )}
                        isRequired={isManual}
                      />
                    ) : (
                      <input
                        type="hidden"
                        id="model-api"
                        name="model-api"
                        value={apiProtocol}
                        readOnly
                      />
                    )}
                  </Grid>

                  {isCustom ? (
                    <TextInput
                      id="model-base-url"
                      htmlName="model-base-url"
                      type="url"
                      label="API base URL"
                      value={baseUrl}
                      onChange={setBaseUrl}
                      placeholder="https://api.example.com/v1"
                      description="Base URL only (trailing /chat/completions, /responses, or /messages are stripped automatically)."
                      isRequired={isCustom}
                    />
                  ) : (
                    <>
                      <input
                        type="hidden"
                        id="model-base-url"
                        name="model-base-url"
                        value={baseUrl}
                        readOnly
                      />
                      <Text size="sm" color="secondary">
                        Endpoint: <Code>{baseUrl || "Loading…"}</Code> (
                        {PROTOCOL_LABELS[apiProtocol] || apiProtocol})
                      </Text>
                    </>
                  )}

                  <Collapsible
                    defaultIsOpen={false}
                    trigger={
                      <HStack hAlign="between" vAlign="center" width="100%" gap={2}>
                        <Text size="sm" weight="medium">
                          Token limits
                        </Text>
                        <Text size="sm" color="secondary" hasTabularNumbers>
                          {fmtNumber(Number(contextWindow) || 128000)} ctx ·{" "}
                          {fmtNumber(Number(maxTokens) || 4096)} max
                        </Text>
                      </HStack>
                    }
                  >
                    <VStack paddingBlockStart={2}>
                      <Grid columns={{ minWidth: 160, max: 2, repeat: "fit" }} gap={3}>
                        <TextInput
                          id="model-context-window"
                          htmlName="model-context-window"
                          label="Context (tokens)"
                          value={contextWindow}
                          onChange={setContextWindow}
                          inputMode="numeric"
                          isRequired={isManual}
                        />
                        <TextInput
                          id="model-max-tokens"
                          htmlName="model-max-tokens"
                          label="Max output (tokens)"
                          value={maxTokens}
                          onChange={setMaxTokens}
                          inputMode="numeric"
                          isRequired={isManual}
                        />
                      </Grid>
                    </VStack>
                  </Collapsible>
                </VStack>
              ) : null}
            </VStack>
          )}

          <TextInput
            id="model-api-key"
            htmlName="model-api-key"
            type="password"
            label="API key"
            value={apiKey}
            onChange={setApiKey}
            autoComplete="off"
            placeholder={
              savedForProvider.hasApiKey
                ? "Saved key · leave blank to keep"
                : "Paste your provider API key"
            }
            description="Encrypted at rest with your instance key."
            isRequired={!savedForProvider.hasApiKey}
          />
        </FormLayout>

        {missingNativeMetadata ? (
          <Banner
            status="error"
            title="Provider metadata could not be loaded. Refresh before testing a manual model."
          />
        ) : null}

        <InlineStatusMessage id="provider-error" message={statusMsg.text} kind={statusMsg.kind} />

        <Divider />

        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
          {!isSettings && onBack ? (
            <Button id="setup-back" variant="ghost" label="← Back" onClick={onBack} />
          ) : (
            <Text size="sm" color="secondary">
              {statusMsg.kind === "error"
                ? "Connection test failed"
                : !initialProvider && setup.setup.providerConfigured
                  ? "Connection tested"
                  : "Live test required"}
            </Text>
          )}
          <Button
            id="provider-submit"
            type="submit"
            variant="primary"
            isLoading={busy}
            isDisabled={modelsLoading || missingNativeMetadata}
            label={
              busy ? "Testing model…" : isSettings ? "Test & use model →" : "Test & continue →"
            }
          />
        </HStack>
      </VStack>
    </form>
  );

  return isEmbedded ? formContent : <Card padding={isSettings ? 4 : 5}>{formContent}</Card>;
}
