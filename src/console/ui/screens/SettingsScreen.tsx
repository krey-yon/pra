import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Divider } from "@astryxdesign/core/Divider";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { ScrollableArea } from "@astryxdesign/core/ScrollableArea";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch, fmtDateTime, providerDisplayName } from "../api.ts";
import { PageHeader, StatusToken } from "../components/ConsoleLayout.tsx";
import { InlineStatusMessage } from "../components/FormPrimitives.tsx";
import { GithubConnectionForm } from "../components/GithubForm.tsx";
import { NetworkSettingsForm, RepositoriesForm } from "../components/NetworkAndReposForms.tsx";
import { ProviderConnectionForm } from "../components/ProviderForm.tsx";
import type {
  InstallationOption,
  NetworkSettings,
  RepositoryItem,
  SessionState,
  SettingsTab,
  SetupPayload,
} from "../types.ts";

export function SettingsScreen({
  session,
  setup,
  onSetupUpdated,
}: {
  readonly session: SessionState;
  readonly setup: SetupPayload;
  readonly onSetupUpdated: (next: SetupPayload) => void;
}) {
  const [tab, setTab] = useState<SettingsTab>("models");
  const [providerQuery, setProviderQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingConnectionId, setEditingConnectionId] = useState<string | null>(null);
  const [newProviderId, setNewProviderId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [connectionActionBusy, setConnectionActionBusy] = useState<string | null>(null);
  const [connectionMsg, setConnectionMsg] = useState<{
    kind: "idle" | "error" | "success";
    text: string;
  }>({ kind: "idle", text: "" });

  const [repositories, setRepositories] = useState<RepositoryItem[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [installations, setInstallations] = useState<InstallationOption[]>([]);
  const [installUrl, setInstallUrl] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{
    kind: "idle" | "error" | "success";
    text: string;
  }>({ kind: "idle", text: "" });

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ kind: "error", text: "New passwords do not match." });
      return;
    }
    setPasswordBusy(true);
    setPasswordMsg({ kind: "idle", text: "" });
    try {
      await apiFetch("/api/account/password", {
        method: "POST",
        body: { currentPassword, newPassword },
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordMsg({ kind: "success", text: "Password updated." });
    } catch (err) {
      setPasswordMsg({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update password.",
      });
    } finally {
      setPasswordBusy(false);
    }
  }

  const reloadSetup = useCallback(async () => {
    const next = await apiFetch<SetupPayload>("/api/setup");
    onSetupUpdated(next);
    return next;
  }, [onSetupUpdated]);

  useEffect(() => {
    setLoadError("");
    void reloadSetup().catch((err) =>
      setLoadError(err instanceof Error ? err.message : "Could not refresh settings."),
    );
  }, [reloadSetup, retry]);

  useEffect(() => {
    if (tab !== "repositories") return;
    let cancelled = false;
    setReposLoading(true);
    setLoadError("");
    void apiFetch<{ repositories: RepositoryItem[] }>("/api/repositories")
      .then((res) => {
        if (!cancelled) setRepositories(Array.isArray(res.repositories) ? res.repositories : []);
      })
      .catch((err) => {
        if (!cancelled)
          setLoadError(err instanceof Error ? err.message : "Could not load repositories.");
      })
      .finally(() => {
        if (!cancelled) setReposLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, retry]);

  function openNewProvider(providerId: string) {
    setEditingConnectionId(null);
    setNewProviderId(providerId);
    setDialogOpen(true);
  }

  async function handleUtilityConnectionChange(id: string | null) {
    setConnectionMsg({ kind: "idle", text: "" });
    try {
      await apiFetch("/api/connections/utility", { method: "POST", body: { id } });
      await reloadSetup();
      setConnectionMsg({
        kind: "success",
        text: id ? "Fast utility model updated." : "Utility tasks now use the primary model.",
      });
    } catch (err) {
      setConnectionMsg({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update utility routing.",
      });
    }
  }

  async function handleFallbackChange(
    connectionIds: string[],
    contextFallbackConnectionId: string | null,
  ) {
    setConnectionMsg({ kind: "idle", text: "" });
    try {
      await apiFetch("/api/connections/fallback", {
        method: "POST",
        body: { fallbackConnectionIds: connectionIds, contextFallbackConnectionId },
      });
      await reloadSetup();
      setConnectionMsg({ kind: "success", text: "Fallback routing updated." });
    } catch (err) {
      setConnectionMsg({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update fallback routing.",
      });
    }
  }

  async function handleConnectionAction(action: "activate" | "remove", id: string) {
    setConnectionActionBusy(id);
    setConnectionMsg({ kind: "idle", text: "" });
    try {
      await apiFetch(`/api/connections/${action}`, { method: "POST", body: { id } });
      await reloadSetup();
      setConnectionMsg({
        kind: "success",
        text: action === "activate" ? "Active model updated." : "Connection removed.",
      });
    } catch (err) {
      setConnectionMsg({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update connection.",
      });
    } finally {
      setConnectionActionBusy(null);
      setConfirmRemoveId(null);
    }
  }

  const queryLower = providerQuery.trim().toLowerCase();
  const filteredProviders = setup.providers.filter(
    (p) =>
      !queryLower ||
      p.name.toLowerCase().includes(queryLower) ||
      p.id.toLowerCase().includes(queryLower),
  );

  const quickMenuProviders = setup.providers.slice(0, 6).map((p) => ({
    label: p.name,
    onClick: () => openNewProvider(p.id),
  }));

  return (
    <VStack gap={5}>
      <PageHeader
        title="Settings"
        description="Manage the connections and preferences behind your reviews."
        actions={
          tab === "models" && setup.providers.length ? (
            <DropdownMenu
              button={{ label: "Add model connection", variant: "primary", size: "sm" }}
              items={[
                ...quickMenuProviders,
                { type: "divider" },
                {
                  label: "Custom HTTPS endpoint…",
                  onClick: () => openNewProvider("custom"),
                },
              ]}
            />
          ) : null
        }
      />

      {loadError ? (
        <Banner
          status="error"
          title="Couldn’t refresh settings"
          description={loadError}
          endContent={
            <Button
              label="Try again"
              variant="secondary"
              size="sm"
              onClick={() => setRetry((value) => value + 1)}
            />
          }
        />
      ) : null}

      <TabList
        className="strivon-settings-tabs"
        value={tab}
        onChange={(next) => setTab(next as SettingsTab)}
        hasDivider
      >
        <Tab value="models" label="Models & keys" data-settings-tab="models" />
        <Tab value="github" label="GitHub" data-settings-tab="github" />
        <Tab value="repositories" label="Repositories" data-settings-tab="repositories" />
        <Tab value="domains" label="Domains" data-settings-tab="domains" />
        <Tab value="account" label="Account" data-settings-tab="account" />
      </TabList>

      {tab === "models" ? (
        <VStack gap={4}>
          <VStack className="strivon-data-section">
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={2}>Saved connections</Heading>
                <Badge variant="neutral" label={`${setup.connections.length}`} />
              </HStack>

              {setup.connections.length ? (
                <VStack gap={0} className="strivon-row-list">
                  {setup.connections.map((conn) => {
                    const name = providerDisplayName(conn.provider, setup.providers);
                    const isBusy = connectionActionBusy === conn.id;
                    return (
                      <HStack
                        key={conn.id}
                        hAlign="between"
                        vAlign="center"
                        wrap="wrap"
                        gap={3}
                        paddingBlock={3}
                        className="connection-row"
                      >
                        <HStack gap={3} vAlign="center">
                          <Text
                            type="code"
                            size="sm"
                            weight="semibold"
                            className="strivon-monogram"
                            aria-hidden="true"
                          >
                            {name.slice(0, 2).toUpperCase()}
                          </Text>
                          <VStack gap={0.5}>
                            <HStack gap={2} vAlign="center" wrap="wrap">
                              <Text weight="semibold">{name}</Text>
                              <Text type="code" size="sm" color="secondary">
                                {conn.modelId}
                              </Text>
                            </HStack>
                            <HStack gap={2} vAlign="center" wrap="wrap">
                              <Text size="sm" color="secondary" hasTabularNumbers>
                                Tested {fmtDateTime(conn.testedAt)}
                              </Text>
                              {conn.cooldownUntil && Date.parse(conn.cooldownUntil) > Date.now() ? (
                                <StatusToken
                                  value="held"
                                  size="sm"
                                  label={`Cooling down${conn.consecutiveFailures ? ` · ${conn.consecutiveFailures} failures` : ""}`}
                                />
                              ) : null}
                            </HStack>
                          </VStack>
                        </HStack>

                        <HStack gap={2} vAlign="center" wrap="wrap">
                          {conn.active ? (
                            <StatusToken value="active" label="Primary model" size="sm" />
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              isLoading={isBusy}
                              label="Use model"
                              data-use-connection={conn.id}
                              onClick={() => void handleConnectionAction("activate", conn.id)}
                            />
                          )}
                          {setup.utilityConnectionId === conn.id ? (
                            <StatusToken value="active" label="Fast utility" size="sm" />
                          ) : null}
                          {!conn.active ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              label={
                                setup.utilityConnectionId === conn.id
                                  ? "Use primary for utilities"
                                  : "Use for utilities"
                              }
                              data-utility-connection={conn.id}
                              onClick={() =>
                                void handleUtilityConnectionChange(
                                  setup.utilityConnectionId === conn.id ? null : conn.id,
                                )
                              }
                            />
                          ) : null}
                          {!conn.active ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              label={
                                (setup.fallbackChain?.connectionIds ?? []).includes(conn.id)
                                  ? "Remove fallback"
                                  : "Add fallback"
                              }
                              data-fallback-connection={conn.id}
                              onClick={() => {
                                const current = setup.fallbackChain?.connectionIds ?? [];
                                const next = current.includes(conn.id)
                                  ? current.filter((id) => id !== conn.id)
                                  : [...current, conn.id].slice(0, 3);
                                void handleFallbackChange(
                                  next,
                                  setup.fallbackChain?.contextFallbackConnectionId ?? null,
                                );
                              }}
                            />
                          ) : null}
                          {!conn.active ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              label={
                                setup.fallbackChain?.contextFallbackConnectionId === conn.id
                                  ? "Unset context fallback"
                                  : "Use on context overflow"
                              }
                              data-context-fallback-connection={conn.id}
                              onClick={() =>
                                void handleFallbackChange(
                                  setup.fallbackChain?.connectionIds ?? [],
                                  setup.fallbackChain?.contextFallbackConnectionId === conn.id
                                    ? null
                                    : conn.id,
                                )
                              }
                            />
                          ) : null}
                          <Button
                            variant="ghost"
                            size="sm"
                            label="Edit"
                            data-edit-connection={conn.id}
                            onClick={() => {
                              setEditingConnectionId(conn.id);
                              setNewProviderId(null);
                              setDialogOpen(true);
                            }}
                          />
                          {!conn.active ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              isLoading={isBusy}
                              label="Remove"
                              data-remove-connection={conn.id}
                              onClick={() => setConfirmRemoveId(conn.id)}
                            />
                          ) : null}
                        </HStack>
                      </HStack>
                    );
                  })}
                </VStack>
              ) : (
                <EmptyState
                  title="Connect your first model"
                  description="Choose a provider below. API keys stay encrypted on this host."
                  isCompact
                />
              )}

              <InlineStatusMessage
                id="connection-error"
                message={connectionMsg.text}
                kind={connectionMsg.kind}
              />
            </VStack>
          </VStack>

          <VStack className="strivon-data-section">
            <Collapsible
              defaultIsOpen
              trigger={
                <HStack hAlign="between" vAlign="center" width="100%" gap={3}>
                  <VStack gap={0.5} hAlign="start">
                    <Heading level={2}>Provider catalog</Heading>
                    <Text size="sm" color="secondary">
                      {Math.max(0, setup.providers.length - 1)} built-in API providers plus custom
                      HTTPS endpoints.
                    </Text>
                  </VStack>
                  <Badge variant="neutral" label={`${setup.providers.length}`} />
                </HStack>
              }
            >
              <VStack gap={3} paddingBlockStart={3}>
                <TextInput
                  id="provider-search"
                  type="search"
                  label="Search providers"
                  isLabelHidden
                  value={providerQuery}
                  onChange={setProviderQuery}
                  placeholder="Filter providers (e.g. OpenAI, Anthropic, Groq, DeepSeek)…"
                  size="sm"
                  width="100%"
                />

                {filteredProviders.length ? (
                  <ScrollableArea axis="block" height={320} label="Provider catalog">
                    <Grid columns={{ minWidth: 200, max: 4, repeat: "fit" }} gap={2}>
                      {filteredProviders.map((p) => (
                        <ClickableCard
                          key={p.id}
                          label={`Configure ${p.name}`}
                          padding={3}
                          onClick={() => openNewProvider(p.id)}
                        >
                          <HStack hAlign="between" vAlign="center" width="100%" gap={3}>
                            <HStack gap={2} vAlign="center">
                              <Text
                                type="code"
                                size="sm"
                                weight="semibold"
                                className="strivon-monogram"
                              >
                                {p.id === "custom" ? "+" : p.name.slice(0, 2).toUpperCase()}
                              </Text>
                              <VStack gap={0} hAlign="start">
                                <Text weight="semibold" size="sm">
                                  {p.name}
                                </Text>
                                <Text size="sm" color="secondary">
                                  {p.id === "custom" ? "Custom endpoint" : "API key"}
                                </Text>
                              </VStack>
                            </HStack>
                            <Text color="secondary" aria-hidden="true">
                              ↗
                            </Text>
                          </HStack>
                        </ClickableCard>
                      ))}
                    </Grid>
                  </ScrollableArea>
                ) : (
                  <Banner
                    status="info"
                    title="No matching provider"
                    description="Use Custom compatible endpoint to connect another OpenAI, Anthropic, or Google-compatible HTTPS service."
                  />
                )}
              </VStack>
            </Collapsible>
          </VStack>

          <Dialog
            isOpen={dialogOpen}
            onOpenChange={setDialogOpen}
            width={580}
            maxHeight="88dvh"
            purpose="form"
            padding={5}
          >
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="start" gap={3}>
                <VStack gap={0.5} className="strivon-flex-min0">
                  <Heading level={2}>
                    {editingConnectionId ? "Edit model connection" : "Add model connection"}
                  </Heading>
                  <Text size="sm" color="secondary">
                    Choose a provider and model, then run a live connection test.
                  </Text>
                </VStack>
                <Button
                  variant="ghost"
                  size="sm"
                  label="Close"
                  onClick={() => setDialogOpen(false)}
                />
              </HStack>
              <Divider />
              {dialogOpen ? (
                <ProviderConnectionForm
                  setup={setup}
                  connectionId={editingConnectionId}
                  initialProvider={newProviderId}
                  isSettings
                  isEmbedded
                  onSaved={async () => {
                    await reloadSetup();
                    setDialogOpen(false);
                    setEditingConnectionId(null);
                    setNewProviderId(null);
                    setConnectionMsg({
                      kind: "success",
                      text: "Model connection tested, saved, and activated.",
                    });
                  }}
                />
              ) : null}
            </VStack>
          </Dialog>

          <AlertDialog
            isOpen={confirmRemoveId !== null}
            onOpenChange={(open) => {
              if (!open) setConfirmRemoveId(null);
            }}
            title="Remove saved connection?"
            description="This deletes the encrypted API key for this saved model connection from your instance."
            actionLabel="Remove connection"
            actionVariant="destructive"
            isActionLoading={Boolean(confirmRemoveId && connectionActionBusy === confirmRemoveId)}
            onAction={() => {
              if (confirmRemoveId) void handleConnectionAction("remove", confirmRemoveId);
            }}
          />
        </VStack>
      ) : null}

      {tab === "github" ? (
        <VStack maxWidth={720} className="strivon-form-column">
          <GithubConnectionForm
            setup={setup}
            installations={installations}
            installUrl={installUrl}
            isSettings
            onVerified={async (res) => {
              setInstallations(res.installations);
              setInstallUrl(res.installUrl);
              setRepositories(res.repositories);
              await reloadSetup();
            }}
          />
        </VStack>
      ) : null}

      {tab === "repositories" ? (
        <VStack maxWidth={720} className="strivon-form-column">
          {reposLoading ? (
            <Text color="secondary" role="status">
              Loading repositories…
            </Text>
          ) : (
            <RepositoriesForm
              repositories={repositories}
              isSettings
              onSaved={(next) => setRepositories(next)}
            />
          )}
        </VStack>
      ) : null}

      {tab === "domains" ? (
        <VStack maxWidth={720} className="strivon-form-column">
          <NetworkSettingsForm
            network={setup.network}
            onSaved={(nextNet: NetworkSettings) => onSetupUpdated({ ...setup, network: nextNet })}
          />
        </VStack>
      ) : null}

      {tab === "account" ? (
        <VStack gap={4} maxWidth={720}>
          <Card padding={5}>
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="center">
                <Heading level={2}>Instance owner</Heading>
                <Text size="sm" color="secondary">
                  Owner session active
                </Text>
              </HStack>
              <Text type="code" weight="semibold">
                {session.user?.email}
              </Text>
              <Text size="sm" color="secondary">
                Your account, sessions, encrypted credentials, and review history remain on this
                self-hosted instance. Public registration closes automatically after owner creation.
              </Text>
            </VStack>
          </Card>

          <Card padding={5}>
            <form
              id="change-password-form"
              method="post"
              onSubmit={(e) => void handleChangePassword(e)}
            >
              <VStack gap={4}>
                <VStack gap={0.5}>
                  <Heading level={2}>Change password</Heading>
                  <Text size="sm" color="secondary">
                    Use at least 12 characters.
                  </Text>
                </VStack>
                <TextInput
                  id="current-password"
                  htmlName="currentPassword"
                  type="password"
                  label="Current password"
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  autoComplete="current-password"
                  isRequired
                />
                <TextInput
                  id="new-password"
                  htmlName="newPassword"
                  type="password"
                  label="New password"
                  value={newPassword}
                  onChange={setNewPassword}
                  autoComplete="new-password"
                  isRequired
                />
                <TextInput
                  id="confirm-password"
                  htmlName="confirmPassword"
                  type="password"
                  label="Confirm new password"
                  value={confirmPassword}
                  onChange={setConfirmPassword}
                  autoComplete="new-password"
                  isRequired
                />
                <InlineStatusMessage
                  id="password-status"
                  message={passwordMsg.text}
                  kind={passwordMsg.kind}
                />
                <HStack hAlign="end">
                  <Button
                    id="change-password-submit"
                    type="submit"
                    variant="primary"
                    isLoading={passwordBusy}
                    label={passwordBusy ? "Updating…" : "Update password"}
                  />
                </HStack>
              </VStack>
            </form>
          </Card>
        </VStack>
      ) : null}
    </VStack>
  );
}
