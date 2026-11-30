import { useState, type FormEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch, copyToClipboard, safeGithubUrl } from "../api.ts";
import type { InstallationOption, RepositoryItem, SetupPayload } from "../types.ts";
import { InlineStatusMessage, NativeSelectField } from "./FormPrimitives.tsx";

export function GithubConnectionForm({
  setup,
  installations,
  installUrl,
  isSettings,
  onVerified,
}: {
  readonly setup: SetupPayload;
  readonly installations: readonly InstallationOption[];
  readonly installUrl: string;
  readonly isSettings: boolean;
  readonly onVerified: (result: {
    installations: InstallationOption[];
    installUrl: string;
    repositories: RepositoryItem[];
    hasRepos: boolean;
  }) => Promise<void> | void;
}) {
  const github = setup.github;
  const [appId, setAppId] = useState(github?.appId ?? "");
  const [privateKey, setPrivateKey] = useState("");
  const [selectedInstallation, setSelectedInstallation] = useState(
    github?.installationId ? String(github.installationId) : "",
  );
  const [webhookSecret, setWebhookSecret] = useState("");
  const [webhookCopied, setWebhookCopied] = useState(false);
  const [secretStatus, setSecretStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "idle" | "error" | "success"; text: string }>({
    kind: "idle",
    text: "",
  });

  const baseOrigin = setup.network.publicUrl || setup.network.environmentUrl || window.location.origin;
  const webhookUrl = `${baseOrigin}/webhooks`;

  const installationOptions = installations.length
    ? installations
    : github?.installationId
      ? [{ id: github.installationId, account: "Current installation" }]
      : [];

  const safeInstallLink = safeGithubUrl(installUrl);

  async function handleCopyUrl() {
    try {
      await copyToClipboard(webhookUrl);
      setWebhookCopied(true);
      window.setTimeout(() => setWebhookCopied(false), 1800);
    } catch {
      setStatusMsg({ kind: "error", text: "Select the webhook URL and copy it manually." });
    }
  }

  async function handleRevealSecret() {
    setRevealing(true);
    try {
      const data = await apiFetch<{ secret: string }>("/api/setup/webhook-secret", {
        method: "POST",
        body: {},
      });
      setWebhookSecret(data.secret);
      try {
        await copyToClipboard(data.secret);
        setSecretStatus("Copied to clipboard");
      } catch {
        setSecretStatus("Select and copy this value");
      }
    } catch (error) {
      setStatusMsg({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not load webhook secret.",
      });
    } finally {
      setRevealing(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const domAppId = (document.getElementById("github-app-id") as HTMLInputElement | null)?.value ?? appId;
    const domKey =
      (document.getElementById("github-private-key") as HTMLTextAreaElement | null)?.value ?? privateKey;
    const domInstall =
      (document.getElementById("github-installation") as HTMLSelectElement | null)?.value ??
      selectedInstallation;

    setBusy(true);
    setStatusMsg({ kind: "idle", text: "" });
    const body: Record<string, unknown> = {
      appId: domAppId.trim(),
      privateKey: domKey.trim(),
    };
    if (domInstall && body.appId === String(github?.appId ?? "")) {
      body.installationId = Number(domInstall);
    }

    try {
      const data = await apiFetch<{
        installations?: InstallationOption[];
        installUrl?: string;
        repositories?: RepositoryItem[];
        setup?: { githubConfigured?: boolean };
      }>("/api/setup/github", { method: "POST", body });

      setPrivateKey("");
      const nextRepos = Array.isArray(data.repositories) ? data.repositories : [];
      const nextInstalls = Array.isArray(data.installations) ? data.installations : [];
      const nextUrl = data.installUrl ?? "";

      await onVerified({
        installations: nextInstalls,
        installUrl: nextUrl,
        repositories: nextRepos,
        hasRepos: Boolean(data.setup?.githubConfigured && nextRepos.length),
      });

      if (isSettings) {
        setStatusMsg({ kind: "success", text: "GitHub connection verified and saved." });
      } else if (!nextRepos.length) {
        setStatusMsg({
          kind: "success",
          text: "App verified. Install it on at least one repository, then verify again.",
        });
      }
    } catch (error) {
      setStatusMsg({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not verify GitHub App.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card padding={6}>
      <form id="github-form" method="post" onSubmit={(e) => void handleSubmit(e)}>
        <VStack gap={5}>
          <VStack gap={1}>
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <Heading level={2}>
                {isSettings ? "GitHub App connection" : "Connect your GitHub App"}
              </Heading>
              <Link
                href="https://docs.github.com/en/apps/creating-github-apps"
                target="_blank"
                rel="noopener noreferrer"
              >
                GitHub App docs ↗
              </Link>
            </HStack>
            <Text size="sm" color="secondary">
              Create an App owned by you, install it on your repositories, then paste its App ID and
              private key.
            </Text>
          </VStack>

          <FormLayout>
            <TextInput
              id="github-app-id"
              htmlName="github-app-id"
              label="App ID"
              value={appId}
              onChange={setAppId}
              placeholder="e.g. 123456"
              inputMode="numeric"
              autoComplete="off"
              isRequired
            />

            <TextArea
              id="github-private-key"
              htmlName="github-private-key"
              label="Private key (.pem)"
              value={privateKey}
              onChange={setPrivateKey}
              rows={4}
              hasSpellCheck={false}
              autoComplete="off"
              placeholder={
                github?.hasPrivateKey
                  ? "A key is saved. Leave blank to keep it."
                  : "-----BEGIN RSA PRIVATE KEY-----"
              }
              description="Encrypted on your instance. Never returned to this form."
              isRequired={!github?.hasPrivateKey}
            />

            {installationOptions.length ? (
              <NativeSelectField
                id="github-installation"
                label="Installation"
                value={selectedInstallation || String(installationOptions[0]!.id)}
                onChange={setSelectedInstallation}
                options={installationOptions.map((o) => ({
                  value: String(o.id),
                  label: `${o.account || "Installation"} · ${o.id}`,
                }))}
                description="Choose the installation whose repositories this instance reviews."
              />
            ) : null}
          </FormLayout>

          <Divider />

          <VStack gap={3}>
            <HStack gap={2} vAlign="end" wrap="wrap">
              <TextInput
                id="webhook-url"
                label="Webhook URL"
                value={webhookUrl}
                isReadOnly
                description="GitHub must reach this URL. Live reviews require your public HTTPS address."
                width="100%"
              />
              <Button
                id="copy-webhook-url"
                variant="secondary"
                label={webhookCopied ? "Copied" : "Copy URL"}
                onClick={() => void handleCopyUrl()}
              />
            </HStack>

            <VStack gap={2}>
              <Text size="sm" weight="medium">
                Webhook secret
              </Text>
              <HStack gap={3} vAlign="center" wrap="wrap">
                <Button
                  id="reveal-webhook"
                  variant="secondary"
                  size="sm"
                  label="Show & copy secret"
                  isLoading={revealing}
                  onClick={() => void handleRevealSecret()}
                />
                {secretStatus ? (
                  <Text id="webhook-copy-status" size="sm" color="secondary" role="status">
                    {secretStatus}
                  </Text>
                ) : null}
              </HStack>
              {webhookSecret ? (
                <TextInput
                  id="webhook-secret"
                  label="Generated webhook secret"
                  isLabelHidden
                  value={webhookSecret}
                  isReadOnly
                />
              ) : (
                <TextInput
                  id="webhook-secret"
                  label="Generated webhook secret"
                  isLabelHidden
                  value=""
                  isReadOnly
                  containerClassName="strivon-hidden-input"
                />
              )}
              <Text size="sm" color="secondary">
                Paste this generated secret into your GitHub App webhook settings.
              </Text>
            </VStack>
          </VStack>

          {safeInstallLink ? (
            <Banner
              status="info"
              title={
                installations.length
                  ? "Need to adjust installed repositories?"
                  : "No repository installation found yet"
              }
              description={
                <Link href={safeInstallLink} target="_blank" rel="noopener noreferrer">
                  Install or configure your App on GitHub ↗
                </Link>
              }
            />
          ) : null}

          <InlineStatusMessage id="github-error" message={statusMsg.text} kind={statusMsg.kind} />

          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
            <Text size="sm" color="secondary">
              {isSettings
                ? setup.setup.githubConfigured
                  ? "Connection verified"
                  : "Connection needs verification"
                : "Only repositories accessible to this App can be enabled."}
            </Text>
            <Button
              id="github-submit"
              type="submit"
              variant="primary"
              isLoading={busy}
              label={busy ? "Checking GitHub…" : isSettings ? "Save & verify →" : "Verify & continue →"}
            />
          </HStack>
        </VStack>
      </form>
    </Card>
  );
}
