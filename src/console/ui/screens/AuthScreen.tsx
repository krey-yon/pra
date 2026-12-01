import { useState, type FormEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { apiFetch } from "../api.ts";
import { BrandMark } from "../components/BrandMark.tsx";
import { FormMessage } from "../components/FormPrimitives.tsx";
import type { SessionState } from "../types.ts";

export function AuthScreen({
  session,
  onAuthenticated,
  onBootstrapClaimed,
}: {
  readonly session: SessionState;
  readonly onAuthenticated: (nextSession: SessionState) => Promise<void> | void;
  readonly onBootstrapClaimed: () => Promise<void> | void;
}) {
  const isFirstRun = !session.hasOwner;
  const claimed = session.bootstrapClaimed;
  const [bootstrapToken, setBootstrapToken] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleClaimBootstrap(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const domToken =
      (document.getElementById("bootstrap-token") as HTMLInputElement | null)?.value ??
      bootstrapToken;
    setClaiming(true);
    setClaimError("");
    try {
      await apiFetch("/api/bootstrap/claim", {
        method: "POST",
        body: { token: domToken.trim() },
      });
      await onBootstrapClaimed();
    } catch (err) {
      setClaimError(
        err instanceof Error ? err.message : "Could not verify bootstrap token. Please try again.",
      );
    } finally {
      setClaiming(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const domEmail = (document.getElementById("email") as HTMLInputElement | null)?.value ?? email;
    const domPassword =
      (document.getElementById("password") as HTMLInputElement | null)?.value ?? password;

    setBusy(true);
    setError("");
    try {
      const next = await apiFetch<SessionState>(isFirstRun ? "/api/register" : "/api/login", {
        method: "POST",
        body: {
          email: domEmail.trim(),
          password: domPassword,
        },
      });
      await onAuthenticated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed. Please try again.");
      setBusy(false);
    }
  }

  return (
    <Grid columns={{ minWidth: 320, max: 2, repeat: "fit" }} gap={0} className="strivon-auth-grid">
      <VStack
        vAlign="between"
        padding={8}
        gap={8}
        className="strivon-auth-story"
        as="aside"
      >
        <BrandMark showTag />
        <VStack gap={4} maxWidth={420}>
          <Text type="code" size="sm" color="accent" weight="semibold">
            YOUR CODE · YOUR INFRASTRUCTURE
          </Text>
          <Heading level={2} type="display-2">
            Good reviews. On your terms.
          </Heading>
          <Text color="secondary">
            Connect your GitHub App and your own AI model keys. Every credential, diff read, and
            review history stays inside your own deployment.
          </Text>
        </VStack>
        <Text size="sm" color="secondary">
          Strivon · self-hosted pull request reviewer
        </Text>
      </VStack>

      <VStack hAlign="center" vAlign="center" padding={6} className="strivon-auth-main" as="main">
        <Card padding={6} width="100%" maxWidth={440}>
          <VStack gap={5}>
            <BrandMark showTag={false} />
            <VStack gap={1}>
              <Text type="code" size="sm" color="accent" weight="semibold">
                {isFirstRun ? "WELCOME TO YOUR INSTANCE" : "WELCOME BACK"}
              </Text>
              <Heading level={1} type="display-3">
                {isFirstRun ? "Create your owner account" : "Sign in to Strivon"}
              </Heading>
              <Text size="sm" color="secondary">
                {isFirstRun
                  ? "Start with your email and password. Next you’ll connect GitHub and a model provider."
                  : "Use the owner credentials created for this instance."}
              </Text>
            </VStack>

            {isFirstRun && !claimed ? (
              <VStack gap={3}>
                <Banner
                  status="warning"
                  title="Setup token required"
                  description="Open the private #setup=... URL from your installer, or paste BOOTSTRAP_TOKEN from your deployment environment to unlock account creation."
                />
                <form
                  id="claim-bootstrap-form"
                  method="post"
                  onSubmit={(e) => void handleClaimBootstrap(e)}
                >
                  <VStack gap={3}>
                    <TextInput
                      id="bootstrap-token"
                      htmlName="bootstrapToken"
                      type="password"
                      label="Bootstrap token"
                      value={bootstrapToken}
                      onChange={setBootstrapToken}
                      placeholder="Paste 64-character BOOTSTRAP_TOKEN"
                      isRequired
                    />
                    <FormMessage id="claim-error" message={claimError} kind="error" />
                    <Button
                      id="bootstrap-claim-submit"
                      type="submit"
                      variant="secondary"
                      width="100%"
                      isLoading={claiming}
                      label={claiming ? "Verifying token…" : "Unlock setup"}
                    />
                  </VStack>
                </form>
              </VStack>
            ) : null}

            <form
              id={isFirstRun ? "create-account-form" : "login-form"}
              method="post"
              onSubmit={(e) => void handleSubmit(e)}
            >
              <VStack gap={4}>
                <FormLayout>
                  <TextInput
                    id="email"
                    htmlName="email"
                    type="email"
                    label="Email address"
                    value={email}
                    onChange={setEmail}
                    placeholder="you@company.com"
                    autoComplete="username"
                    isRequired
                  />
                  <TextInput
                    id="password"
                    htmlName="password"
                    type="password"
                    label="Password"
                    value={password}
                    onChange={setPassword}
                    autoComplete={isFirstRun ? "new-password" : "current-password"}
                    description={
                      isFirstRun
                        ? "At least 12 characters. This account owns your instance."
                        : undefined
                    }
                    isRequired
                  />
                </FormLayout>

                <FormMessage id="form-error" message={error} kind="error" />

                <Button
                  id="account-submit"
                  type="submit"
                  variant="primary"
                  width="100%"
                  isLoading={busy}
                  isDisabled={isFirstRun && !claimed}
                  label={
                    busy
                      ? isFirstRun
                        ? "Creating account…"
                        : "Signing in…"
                      : isFirstRun
                        ? "Create account →"
                        : "Sign in →"
                  }
                />
              </VStack>
            </form>

            <HStack hAlign="start">
              <Text size="sm" color="secondary">
                Credentials are stored on this instance. Sessions stay in an HTTP-only cookie.
              </Text>
            </HStack>
          </VStack>
        </Card>
      </VStack>
    </Grid>
  );
}
