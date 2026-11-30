import { useEffect, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Layout, LayoutContent, LayoutHeader } from "@astryxdesign/core/Layout";
import { Step, Stepper } from "@astryxdesign/core/Stepper";
import { Heading, Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch } from "../api.ts";
import { BrandMark } from "../components/BrandMark.tsx";
import { GithubConnectionForm } from "../components/GithubForm.tsx";
import { NetworkSettingsForm, RepositoriesForm } from "../components/NetworkAndReposForms.tsx";
import { ProviderConnectionForm } from "../components/ProviderForm.tsx";
import type {
  InstallationOption,
  NetworkSettings,
  RepositoryItem,
  SessionState,
  SetupPayload,
} from "../types.ts";

export function OnboardingScreen({
  session,
  setup,
  step,
  onStepChange,
  onSetupUpdated,
  onComplete,
  onLogout,
}: {
  readonly session: SessionState;
  readonly setup: SetupPayload;
  readonly step: 1 | 2 | 3;
  readonly onStepChange: (nextStep: 1 | 2 | 3) => void;
  readonly onSetupUpdated: (next: SetupPayload) => void;
  readonly onComplete: () => Promise<void>;
  readonly onLogout: () => Promise<void>;
}) {
  const [installations, setInstallations] = useState<InstallationOption[]>([]);
  const [installUrl, setInstallUrl] = useState("");
  const [repositories, setRepositories] = useState<RepositoryItem[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState("");
  const [showDomainSetup, setShowDomainSetup] = useState(false);

  useEffect(() => {
    if (step !== 3) return;
    let cancelled = false;
    setReposLoading(true);
    setReposError("");
    void apiFetch<{ repositories: RepositoryItem[] }>("/api/repositories")
      .then((data) => {
        if (!cancelled) setRepositories(Array.isArray(data.repositories) ? data.repositories : []);
      })
      .catch((err) => {
        if (!cancelled) {
          setReposError(err instanceof Error ? err.message : "Could not load repositories.");
        }
      })
      .finally(() => {
        if (!cancelled) setReposLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [step]);

  const headings: Record<1 | 2 | 3, { title: string; subtitle: string }> = {
    1: {
      title: "Connect GitHub.",
      subtitle: "Use your own GitHub App to access only the repositories you choose.",
    },
    2: {
      title: "Choose your model.",
      subtitle: "Connect a provider, select an exact model, and run a live verification test.",
    },
    3: {
      title: "Choose your repositories.",
      subtitle: "Enable the repositories this instance should automatically review.",
    },
  };

  async function reloadSetup(): Promise<SetupPayload> {
    const next = await apiFetch<SetupPayload>("/api/setup");
    onSetupUpdated(next);
    return next;
  }

  return (
    <Layout
      height="fill"
      padding={0}
      header={
        <LayoutHeader hasDivider>
          <HStack hAlign="between" vAlign="center" paddingInline={6} paddingBlock={3} width="100%">
            <BrandMark showTag />
            <HStack gap={3} vAlign="center">
              <Text size="sm" color="secondary">
                {session.user?.email}
              </Text>
              <Button id="logout" variant="ghost" size="sm" label="Sign out" onClick={() => void onLogout()} />
            </HStack>
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6} role="main">
        <VStack gap={6} maxWidth={1020} className="strivon-center-column">
          <VStack gap={3}>
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <Badge variant="neutral" label={`Step ${step} of 3`} />
              <Text size="sm" color="secondary">
                Progress saves after each step. Credentials stay encrypted on your host.
              </Text>
            </HStack>

            <Stepper
              activeStep={step - 1}
              orientation="horizontal"
              density="balanced"
              label="Instance setup steps"
            >
              <Step
                step={0}
                label="GitHub App"
                description={setup.setup.githubConfigured ? "Verified" : "App ID & key"}
                status={setup.setup.githubConfigured ? "success" : undefined}
              />
              <Step
                step={1}
                label="Model provider"
                description={setup.setup.providerConfigured ? "Tested" : "Provider & API key"}
                status={setup.setup.providerConfigured ? "success" : undefined}
              />
              <Step
                step={2}
                label="Repositories"
                description="Enable reviews"
              />
            </Stepper>
          </VStack>

          <VStack gap={1}>
            <Heading level={1} type="display-3">
              {headings[step].title}
            </Heading>
            <Text color="secondary">{headings[step].subtitle}</Text>
          </VStack>

          <VStack gap={4} id="setup-content">
            {step === 1 ? (
              <>
                <Card padding={4}>
                  <VStack gap={3}>
                    <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                      <VStack gap={0.5}>
                        <Text weight="medium">Public domain &amp; HTTPS (optional)</Text>
                        <Text size="sm" color="secondary">
                          Configure a public HTTPS domain before creating your GitHub App webhook.
                        </Text>
                      </VStack>
                      <Button
                        variant="secondary"
                        size="sm"
                        label={showDomainSetup ? "Hide domain setup" : "Set up a public domain"}
                        onClick={() => setShowDomainSetup((v) => !v)}
                      />
                    </HStack>
                    {showDomainSetup ? (
                      <NetworkSettingsForm
                        network={setup.network}
                        onSaved={(nextNet: NetworkSettings) =>
                          onSetupUpdated({ ...setup, network: nextNet })
                        }
                      />
                    ) : null}
                  </VStack>
                </Card>

                <GithubConnectionForm
                  setup={setup}
                  installations={installations}
                  installUrl={installUrl}
                  isSettings={false}
                  onVerified={async (res) => {
                    setInstallations(res.installations);
                    setInstallUrl(res.installUrl);
                    setRepositories(res.repositories);
                    await reloadSetup();
                    if (res.hasRepos) onStepChange(2);
                  }}
                />
              </>
            ) : null}

            {step === 2 ? (
              <ProviderConnectionForm
                setup={setup}
                connectionId={null}
                initialProvider={null}
                isSettings={false}
                onBack={() => onStepChange(1)}
                onSaved={async () => {
                  await reloadSetup();
                  onStepChange(3);
                }}
              />
            ) : null}

            {step === 3 ? (
              reposLoading ? (
                <Card padding={6}>
                  <Text color="secondary" role="status">
                    Loading installed repositories…
                  </Text>
                </Card>
              ) : reposError ? (
                <Card padding={6}>
                  <Text id="form-error" role="alert">
                    {reposError}
                  </Text>
                </Card>
              ) : (
                <RepositoriesForm
                  repositories={repositories}
                  isSettings={false}
                  onBack={() => onStepChange(2)}
                  onSaved={async () => {
                    await onComplete();
                  }}
                />
              )
            ) : null}
          </VStack>
        </VStack>
      </LayoutContent>
      }
    />
  );
}
