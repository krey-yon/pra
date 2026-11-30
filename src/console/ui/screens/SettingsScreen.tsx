import { useCallback, useEffect, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch, fmtDateTime, providerDisplayName } from "../api.ts";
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
  const [connectionActionBusy, setConnectionActionBusy] = useState<string | null>(null);
  const [connectionMsg, setConnectionMsg] = useState<{
    kind: "idle" | "error" | "success";
    text: string;
  }>({ kind: "idle", text: "" });

  const [repositories, setRepositories] = useState<RepositoryItem[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [installations, setInstallations] = useState<InstallationOption[]>([]);
  const [installUrl, setInstallUrl] = useState("");

  const reloadSetup = useCallback(async () => {
    const next = await apiFetch<SetupPayload>("/api/setup");
    onSetupUpdated(next);
    return next;
  }, [onSetupUpdated]);

  useEffect(() => {
    void reloadSetup();
  }, [reloadSetup]);

  useEffect(() => {
    if (tab !== "repositories") return;
    let cancelled = false;
    setReposLoading(true);
    void apiFetch<{ repositories: RepositoryItem[] }>("/api/repositories")
      .then((res) => {
        if (!cancelled) setRepositories(Array.isArray(res.repositories) ? res.repositories : []);
      })
      .finally(() => {
        if (!cancelled) setReposLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab]);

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
    }
  }

  const queryLower = providerQuery.trim().toLowerCase();
  const filteredProviders = setup.providers.filter(
    (p) =>
      !queryLower ||
      p.name.toLowerCase().includes(queryLower) ||
      p.id.toLowerCase().includes(queryLower),
  );

  return (
    <VStack gap={6}>
      <VStack gap={1}>
        <Heading level={1} type="display-3">
          Settings
        </Heading>
        <Text color="secondary">
          Manage encrypted model connections, GitHub App credentials, enabled repositories, and
          HTTPS domains.
        </Text>
      </VStack>

      <TabList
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
        <VStack gap={6}>
          <Card padding={5}>
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={2}>
                  Saved connections
                </Heading>
                <Badge variant="neutral" label={`${setup.connections.length} connected`} />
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
                            <Text size="sm" color="secondary" hasTabularNumbers>
                              Tested {fmtDateTime(conn.testedAt)}
                            </Text>
                          </VStack>
                        </HStack>

                        <HStack gap={2} vAlign="center" wrap="wrap">
                          {conn.active ? (
                            <Badge variant="success" label="Active model" />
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
                              onClick={() => void handleConnectionAction("remove", conn.id)}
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
                  description="Choose a provider below. API keys are encrypted and stored only on this host."
                  isCompact
                />
              )}

              <InlineStatusMessage
                id="connection-error"
                message={connectionMsg.text}
                kind={connectionMsg.kind}
              />
            </VStack>
          </Card>

          <Card padding={5}>
            <VStack gap={4}>
              <HStack hAlign="between" vAlign="end" wrap="wrap" gap={4}>
                <VStack gap={0.5}>
                  <Heading level={2}>
                    Add or switch provider
                  </Heading>
                  <Text size="sm" color="secondary">
                    {Math.max(0, setup.providers.length - 1)} built-in API providers plus custom
                    HTTPS endpoints.
                  </Text>
                </VStack>
                <TextInput
                  id="provider-search"
                  type="search"
                  label="Search providers"
                  isLabelHidden
                  value={providerQuery}
                  onChange={setProviderQuery}
                  placeholder="Find a provider…"
                  width={260}
                />
              </HStack>

              {filteredProviders.length ? (
                <Grid columns={{ minWidth: 200, max: 4, repeat: "fit" }} gap={3}>
                  {filteredProviders.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      data-provider={p.id}
                      className="strivon-provider-tile"
                      onClick={() => {
                        setEditingConnectionId(null);
                        setNewProviderId(p.id);
                        setDialogOpen(true);
                      }}
                    >
                      <HStack hAlign="between" vAlign="center" width="100%" gap={3}>
                        <HStack gap={2} vAlign="center">
                          <Text type="code" size="sm" weight="semibold" className="strivon-monogram">
                            {p.id === "custom" ? "+" : p.name.slice(0, 2).toUpperCase()}
                          </Text>
                          <VStack gap={0} hAlign="start">
                            <Text weight="semibold" size="sm">
                              {p.name}
                            </Text>
                            <Text size="sm" color="secondary">
                              {p.id === "custom" ? "Your HTTPS endpoint" : "API key"}
                            </Text>
                          </VStack>
                        </HStack>
                        <Text color="secondary" aria-hidden="true">
                          ↗
                        </Text>
                      </HStack>
                    </button>
                  ))}
                </Grid>
              ) : (
                <Banner
                  status="info"
                  title="No matching provider"
                  description="Use Custom compatible endpoint to connect another OpenAI, Anthropic, or Google-compatible HTTPS service."
                />
              )}
            </VStack>
          </Card>

          <Dialog
            isOpen={dialogOpen}
            onOpenChange={setDialogOpen}
            width={620}
            purpose="form"
            padding={5}
          >
            <VStack gap={4}>
              <DialogHeader
                title="Configure model connection"
                onOpenChange={setDialogOpen}
              />
              {dialogOpen ? (
                <ProviderConnectionForm
                  setup={setup}
                  connectionId={editingConnectionId}
                  initialProvider={newProviderId}
                  isSettings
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
        </VStack>
      ) : null}

      {tab === "github" ? (
        <VStack maxWidth={720}>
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
        <VStack maxWidth={720}>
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
        <VStack maxWidth={720}>
          <NetworkSettingsForm
            network={setup.network}
            onSaved={(nextNet: NetworkSettings) => onSetupUpdated({ ...setup, network: nextNet })}
          />
        </VStack>
      ) : null}

      {tab === "account" ? (
        <VStack maxWidth={720}>
          <Card padding={6}>
            <VStack gap={3}>
              <Heading level={2}>
                Instance owner
              </Heading>
              <Text type="code" weight="semibold">
                {session.user?.email}
              </Text>
              <Text size="sm" color="secondary">
                Your account, sessions, encrypted credentials, and review history remain on this
                self-hosted instance. Public registration closes automatically after the owner
                account is created.
              </Text>
            </VStack>
          </Card>
        </VStack>
      ) : null}
    </VStack>
  );
}
