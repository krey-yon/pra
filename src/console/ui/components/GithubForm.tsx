import { useState, type FormEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Popover } from "@astryxdesign/core/Popover";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch, copyToClipboard, safeGithubUrl } from "../api.ts";
import type { InstallationOption, RepositoryItem, SetupPayload } from "../types.ts";
import { StatusToken } from "./ConsoleLayout.tsx";
import { InlineStatusMessage, SelectorField } from "./FormPrimitives.tsx";

export function GithubConnectionForm({
  setup,
  installations,
  installUrl,
  isSettings,
  isEmbedded = false,
  onVerified,
}: {
  readonly setup: SetupPayload;
  readonly installations: readonly InstallationOption[];
  readonly installUrl: string;
  readonly isSettings: boolean;
  readonly isEmbedded?: boolean;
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
      (document.getElementById("github-installation") as HTMLInputElement | null)?.value ??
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

  const formContent = (
    <form id="github-form" method="post" onSubmit={(e) => void handleSubmit(e)}>
        <VStack gap={4}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <VStack gap={0.5}>
              <Heading level={2}>
                {isSettings ? "GitHub App connection" : "Connect your GitHub App"}
              </Heading>
              <Text size="sm" color="secondary">
                Connect an App you own, then verify to discover installed repositories.
              </Text>
            </VStack>

            <HStack gap={2} vAlign="center">
              <Popover
                label="Required GitHub App permissions"
                width={340}
                padding={4}
                content={
                  <VStack gap={2}>
                    <Text weight="semibold" size="sm">
                      Required App settings
                    </Text>
                    <Text size="sm" color="secondary">
                      Permissions: Contents (Read-only), Pull requests (Read &amp; write), Issues
                      (Read &amp; write).
                    </Text>
                    <Text size="sm" color="secondary">
                      Events: Pull request, Issue comment (optional: Pull request review comment for
                      in-thread replies).
                    </Text>
                    <Link
                      href="https://docs.github.com/en/apps/creating-github-apps"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      GitHub App documentation ↗
                    </Link>
                  </VStack>
                }
              >
                <Button variant="ghost" size="sm" label="Permissions guide" />
              </Popover>
              <StatusToken
                value={setup.setup.githubConfigured ? "verified" : "unverified"}
                label={setup.setup.githubConfigured ? "Verified" : "Unverified"}
                size="sm"
              />
            </HStack>
          </HStack>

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
              rows={3}
              hasSpellCheck={false}
              autoComplete="off"
              placeholder={
                github?.hasPrivateKey
                  ? "Saved key on host. Leave blank to keep."
                  : "-----BEGIN RSA PRIVATE KEY-----"
              }
              description="Encrypted on your host. Never sent back to the browser."
              isRequired={!github?.hasPrivateKey}
            />

            {installationOptions.length ? (
              <SelectorField
                id="github-installation"
                label="Installation"
                value={selectedInstallation || String(installationOptions[0]!.id)}
                onChange={setSelectedInstallation}
                options={installationOptions.map((o) => ({
                  value: String(o.id),
                  label: `${o.account || "Installation"} · ${o.id}`,
                }))}
                description="Choose which GitHub installation this instance reviews."
              />
            ) : null}
          </FormLayout>

          <Collapsible
            defaultIsOpen={false}
            trigger={
              <HStack hAlign="between" vAlign="center" width="100%" gap={2}>
                <Text size="sm" weight="medium">
                  Webhook URL &amp; signing secret
                </Text>
                <Text type="code" size="sm" color="secondary" maxLines={1}>
                  {webhookUrl}
                </Text>
              </HStack>
            }
          >
            <VStack gap={3} paddingBlockStart={2}>
              <HStack gap={2} vAlign="end" wrap="wrap">
                <TextInput
                  id="webhook-url"
                  label="Webhook URL"
                  value={webhookUrl}
                  isReadOnly
                  width="100%"
                />
                <Button
                  id="copy-webhook-url"
                  variant="secondary"
                  size="sm"
                  label={webhookCopied ? "Copied" : "Copy URL"}
                  onClick={() => void handleCopyUrl()}
                />
              </HStack>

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

              <TextInput
                id="webhook-secret"
                label="Generated webhook secret"
                isLabelHidden
                value={webhookSecret}
                isReadOnly
                containerClassName={webhookSecret ? undefined : "strivon-hidden-input"}
              />
            </VStack>
          </Collapsible>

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

          <Divider />

          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
            <Text size="sm" color="secondary">
              {isSettings
                ? setup.setup.githubConfigured
                  ? "Connection verified"
                  : "Needs verification"
                : "Only selected repositories can receive reviews."}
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
  );

  return isEmbedded ? formContent : <Card padding={5}>{formContent}</Card>;
}
