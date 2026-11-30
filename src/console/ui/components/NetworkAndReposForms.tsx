import { useEffect, useState, type FormEvent } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Popover } from "@astryxdesign/core/Popover";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch } from "../api.ts";
import type { DnsCheckResult, NetworkSettings, RepositoryItem } from "../types.ts";
import { InlineStatusMessage } from "./FormPrimitives.tsx";

export function RepositoriesForm({
  repositories,
  isSettings,
  onBack,
  onSaved,
}: {
  readonly repositories: readonly RepositoryItem[];
  readonly isSettings: boolean;
  readonly onBack?: () => void;
  readonly onSaved: (repos: RepositoryItem[]) => Promise<void> | void;
}) {
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(repositories.filter((r) => r.enabled).map((r) => r.githubId)),
  );
  const [repoQuery, setRepoQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "idle" | "error" | "success"; text: string }>({
    kind: "idle",
    text: "",
  });

  useEffect(() => {
    setSelected(new Set(repositories.filter((r) => r.enabled).map((r) => r.githubId)));
  }, [repositories]);

  function toggleRepo(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const domChecked = Array.from(
      event.currentTarget.querySelectorAll<HTMLInputElement>('input[name="repository"]:checked'),
    ).map((el) => el.value);
    // Keep filtered-out selections + DOM checkboxes synchronized cleanly.
    const merged = new Set(selected);
    for (const id of domChecked) merged.add(id);
    const checkedIds = repoQuery.trim()
      ? [...merged]
      : domChecked;

    if (!isSettings && checkedIds.length === 0) {
      setStatusMsg({ kind: "error", text: "Choose at least one repository to finish setup." });
      return;
    }

    setBusy(true);
    setStatusMsg({ kind: "idle", text: "" });
    try {
      const data = await apiFetch<{ repositories: RepositoryItem[] }>("/api/repositories", {
        method: "POST",
        body: { ids: checkedIds },
      });
      if (!isSettings) {
        await apiFetch("/api/setup/complete", { method: "POST", body: {} });
      } else {
        setStatusMsg({ kind: "success", text: "Repository selection saved." });
      }
      await onSaved(Array.isArray(data.repositories) ? data.repositories : []);
    } catch (error) {
      setStatusMsg({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not save repositories.",
      });
    } finally {
      setBusy(false);
    }
  }

  const queryLower = repoQuery.trim().toLowerCase();
  const visibleRepos = repositories.filter(
    (r) =>
      !queryLower ||
      `${r.owner}/${r.name}`.toLowerCase().includes(queryLower) ||
      r.defaultBranch.toLowerCase().includes(queryLower),
  );

  return (
    <Card padding={5}>
      <form id="repositories-form" method="post" onSubmit={(e) => void handleSubmit(e)}>
        <VStack gap={4}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <VStack gap={0.5}>
              <Heading level={2}>
                {isSettings ? "Enabled repositories" : "Available repositories"}
              </Heading>
              <Text size="sm" color="secondary">
                {selected.size} of {repositories.length} selected for automated PR reviews.
              </Text>
            </VStack>
            <HStack gap={2} vAlign="center">
              {repositories.length > 4 ? (
                <TextInput
                  type="search"
                  label="Filter repositories"
                  isLabelHidden
                  value={repoQuery}
                  onChange={setRepoQuery}
                  placeholder="Filter repositories…"
                  size="sm"
                  width={220}
                />
              ) : null}
              <Badge variant="neutral" label={`${repositories.length} installed`} />
            </HStack>
          </HStack>

          {repositories.length ? (
            <VStack gap={0} className="strivon-row-list strivon-scroll-panel">
              {visibleRepos.map((repo) => {
                const checked = selected.has(repo.githubId);
                return (
                  <label key={repo.githubId} className="strivon-repo-row">
                    <input
                      type="checkbox"
                      name="repository"
                      value={repo.githubId}
                      checked={checked}
                      onChange={() => toggleRepo(repo.githubId)}
                    />
                    <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2} width="100%">
                      <Text weight="medium">
                        {repo.owner}/{repo.name}
                      </Text>
                      <HStack gap={2} vAlign="center">
                        <Badge variant="neutral" label={repo.private ? "Private" : "Public"} />
                        <Text type="code" size="sm" color="secondary">
                          {repo.defaultBranch}
                        </Text>
                      </HStack>
                    </HStack>
                  </label>
                );
              })}
            </VStack>
          ) : (
            <EmptyState
              title="No repositories found"
              description="Install your GitHub App on at least one repository, then verify again."
              isCompact
            />
          )}

          <InlineStatusMessage
            id="repositories-error"
            message={statusMsg.text}
            kind={statusMsg.kind}
          />

          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
            {!isSettings && onBack ? (
              <Button id="setup-back" variant="ghost" label="← Back" onClick={onBack} />
            ) : (
              <Text size="sm" color="secondary">
                Disabled repositories will not receive new reviews.
              </Text>
            )}
            <Button
              id="finish-setup"
              type="submit"
              variant="primary"
              isLoading={busy}
              isDisabled={!repositories.length}
              label={
                busy
                  ? "Saving repositories…"
                  : isSettings
                    ? "Save repositories"
                    : "Finish setup & open dashboard →"
              }
            />
          </HStack>
        </VStack>
      </form>
    </Card>
  );
}

export function NetworkSettingsForm({
  network,
  onSaved,
}: {
  readonly network: NetworkSettings;
  readonly onSaved: (next: NetworkSettings) => void;
}) {
  const [serverIp, setServerIp] = useState(network.serverIp || "");
  const [publicUrl, setPublicUrl] = useState(network.publicUrl || "");
  const [additionalDomains, setAdditionalDomains] = useState(
    (network.domains || []).filter((d) => `https://${d}` !== network.publicUrl).join("\n"),
  );
  const [busy, setBusy] = useState(false);
  const [checkingDns, setCheckingDns] = useState(false);
  const [dnsMessage, setDnsMessage] = useState("");
  const [statusMsg, setStatusMsg] = useState<{ kind: "idle" | "error" | "success"; text: string }>({
    kind: "idle",
    text: "",
  });

  function currentPayload() {
    const domIp = (document.getElementById("server-ip") as HTMLInputElement | null)?.value ?? serverIp;
    const domUrl =
      (document.getElementById("public-url") as HTMLInputElement | null)?.value ?? publicUrl;
    const domExtra =
      (document.getElementById("allowed-domains") as HTMLTextAreaElement | null)?.value ??
      additionalDomains;
    return {
      publicUrl: domUrl.trim(),
      serverIp: domIp.trim(),
      domains: domExtra
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setStatusMsg({ kind: "idle", text: "" });
    try {
      const result = await apiFetch<{ network: NetworkSettings }>("/api/settings/network", {
        method: "POST",
        body: currentPayload(),
      });
      onSaved({ ...network, ...result.network });
      setStatusMsg({
        kind: "success",
        text: "Domains saved. Point DNS to this server, then open your HTTPS URL. Update your GitHub App webhook URL if the primary domain changed.",
      });
    } catch (error) {
      setStatusMsg({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not save domains.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckDns() {
    const val = currentPayload();
    setCheckingDns(true);
    setDnsMessage("Checking DNS…");
    try {
      const domain = val.publicUrl ? new URL(val.publicUrl).hostname : val.domains[0];
      if (!domain) throw new Error("Enter a primary URL or additional domain first.");
      const result = await apiFetch<DnsCheckResult>("/api/settings/dns", {
        method: "POST",
        body: { domain, serverIp: val.serverIp },
      });
      setDnsMessage(
        result.matches
          ? `${result.domain} resolves to ${result.expected}. DNS matches; open the domain to request its certificate.`
          : `${result.domain} resolves to ${result.addresses.join(", ") || "no address yet"}. Expected ${result.expected}. Update DNS records and check again.`,
      );
    } catch (error) {
      setDnsMessage(error instanceof Error ? error.message : "DNS check failed.");
    } finally {
      setCheckingDns(false);
    }
  }

  return (
    <Card padding={5}>
      <form id="network-form" method="post" onSubmit={(e) => void handleSubmit(e)}>
        <VStack gap={4}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <VStack gap={0.5}>
              <Heading level={2}>Domains &amp; HTTPS access</Heading>
              <Text size="sm" color="secondary">
                Point DNS to your server IP to serve webhooks and console over HTTPS.
              </Text>
            </VStack>
            <HStack gap={2} vAlign="center">
              <Popover
                label="DNS record instructions"
                width={340}
                padding={4}
                content={
                  <VStack gap={2}>
                    <Text size="sm" weight="semibold">
                      At your DNS provider
                    </Text>
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <Badge variant="neutral" label="A / AAAA" />
                      <Text id="dns-target" type="code" size="sm">
                        {serverIp || "Your server IP"}
                      </Text>
                    </HStack>
                    <Text size="sm" color="secondary">
                      Allow inbound ports 80 and 443.{" "}
                      {network.managedHttps
                        ? "Bundled Caddy issues TLS certificates on the first HTTPS visit."
                        : "Managed HTTPS is disabled; route via your reverse proxy."}
                    </Text>
                  </VStack>
                }
              >
                <Button variant="ghost" size="sm" label="DNS setup help" />
              </Popover>
              <Badge
                variant={network.managedHttps ? "success" : "neutral"}
                label={network.managedHttps ? "Auto TLS" : "Proxy TLS"}
              />
            </HStack>
          </HStack>

          <FormLayout>
            <Grid columns={{ minWidth: 220, max: 2, repeat: "fit" }} gap={3}>
              <TextInput
                id="server-ip"
                htmlName="server-ip"
                label="Server public IP"
                value={serverIp}
                onChange={setServerIp}
                placeholder="203.0.113.10"
                autoComplete="off"
              />
              <TextInput
                id="public-url"
                htmlName="public-url"
                type="url"
                label="Primary dashboard URL"
                value={publicUrl}
                onChange={setPublicUrl}
                placeholder="https://reviews.example.com"
                autoComplete="url"
              />
            </Grid>

            <TextArea
              id="allowed-domains"
              htmlName="allowed-domains"
              label="Additional domains"
              value={additionalDomains}
              onChange={setAdditionalDomains}
              rows={2}
              hasSpellCheck={false}
              placeholder="pr.example.com"
              description="One domain per line (up to 10). Removing a domain revokes access."
            />
          </FormLayout>

          {network.environmentUrl ? (
            <Text size="sm" color="secondary">
              Environment override:{" "}
              <Text type="code" size="sm">
                {network.environmentUrl}
              </Text>
            </Text>
          ) : null}

          <InlineStatusMessage id="network-error" message={statusMsg.text} kind={statusMsg.kind} />

          <Divider />

          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
            <Button
              id="check-dns"
              variant="secondary"
              isLoading={checkingDns}
              label="Check DNS"
              onClick={() => void handleCheckDns()}
            />
            <Button
              type="submit"
              variant="primary"
              isLoading={busy}
              label={busy ? "Saving domains…" : "Save domains"}
            />
          </HStack>

          {dnsMessage ? (
            <Text id="dns-result" size="sm" color="secondary" role="status">
              {dnsMessage}
            </Text>
          ) : null}
        </VStack>
      </form>
    </Card>
  );
}
