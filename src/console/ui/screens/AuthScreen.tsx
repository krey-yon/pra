import { useState, type FormEvent } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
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
  const [invite, setInvite] = useState(false);
  const [token, setToken] = useState("");
  const [resetMode, setResetMode] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetting, setResetting] = useState(false);
  const [resetMessage, setResetMessage] = useState("");
  const [resetKind, setResetKind] = useState<"error" | "success">("error");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleResetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResetting(true);
    setResetMessage("");
    try {
      await apiFetch("/api/password/reset", {
        method: "POST",
        body: {
          email: resetEmail.trim(),
          bootstrapToken: resetToken.trim(),
          newPassword: resetPassword,
        },
      });
      setResetKind("success");
      setResetMessage("Password updated. Sign in with your new password.");
      setEmail(resetEmail.trim());
      setPassword("");
      setResetToken("");
      setResetPassword("");
      setResetMode(false);
    } catch (err) {
      setResetKind("error");
      setResetMessage(err instanceof Error ? err.message : "Could not reset password.");
    } finally {
      setResetting(false);
    }
  }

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
      const next = await apiFetch<SessionState>(
        invite ? "/api/invite/accept" : isFirstRun ? "/api/register" : "/api/login",
        {
          method: "POST",
          body: {
            ...(invite ? { token: token.trim() } : { email: domEmail.trim() }),
            password: domPassword,
            remember,
          },
        },
      );
      await onAuthenticated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed. Please try again.");
      setBusy(false);
    }
  }

  return (
    <Grid columns={{ minWidth: 400, max: 2, repeat: "fit" }} gap={0} className="strivon-auth-grid">
      <VStack vAlign="between" padding={8} gap={8} className="strivon-auth-story" as="aside">
        <BrandMark showTag />
        <VStack gap={4} maxWidth={420}>
          <Heading level={2} type="display-3">
            Good reviews. On your terms.
          </Heading>
          <Text color="secondary">
            Connect your GitHub App and your own AI model keys. Credentials and review history stay
            on your host. Code is sent to the model provider you choose.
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
              <Heading level={1} type="display-3">
                {invite
                  ? "Join this instance"
                  : isFirstRun
                    ? "Create your owner account"
                    : "Sign in to Strivon"}
              </Heading>
              <Text size="sm" color="secondary">
                {isFirstRun
                  ? "Start with your email and password. Next you’ll connect GitHub and a model provider."
                  : invite
                    ? "Enter the invitation token and choose a password of at least 12 characters."
                    : "Use your account for this instance."}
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

            {!isFirstRun && resetMode ? (
              <form
                id="reset-password-form"
                method="post"
                onSubmit={(e) => void handleResetPassword(e)}
              >
                <VStack gap={4}>
                  <FormLayout>
                    <TextInput
                      id="reset-email"
                      htmlName="resetEmail"
                      type="email"
                      label="Owner email address"
                      value={resetEmail}
                      onChange={setResetEmail}
                      placeholder="you@company.com"
                      autoComplete="username"
                      isRequired
                    />
                    <TextInput
                      id="reset-bootstrap-token"
                      htmlName="resetBootstrapToken"
                      type="password"
                      label="Bootstrap token"
                      value={resetToken}
                      onChange={setResetToken}
                      placeholder="64-character BOOTSTRAP_TOKEN"
                      isRequired
                    />
                    <TextInput
                      id="reset-new-password"
                      htmlName="resetNewPassword"
                      type="password"
                      label="New password"
                      value={resetPassword}
                      onChange={setResetPassword}
                      autoComplete="new-password"
                      description="At least 12 characters. Signs out any active sessions."
                      isRequired
                    />
                  </FormLayout>

                  <FormMessage id="reset-message" message={resetMessage} kind={resetKind} />

                  <Button
                    id="reset-submit"
                    type="submit"
                    variant="primary"
                    width="100%"
                    isLoading={resetting}
                    label={resetting ? "Resetting password…" : "Reset password"}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    width="100%"
                    label="Back to sign in"
                    onClick={() => {
                      setResetMode(false);
                      setResetMessage("");
                    }}
                  />
                </VStack>
              </form>
            ) : (
              <form
                id={isFirstRun ? "create-account-form" : "login-form"}
                method="post"
                onSubmit={(e) => void handleSubmit(e)}
              >
                <VStack gap={4}>
                  {!isFirstRun && resetMessage && resetKind === "success" ? (
                    <Banner status="success" title={resetMessage} />
                  ) : null}

                  <FormLayout>
                    {invite ? (
                      <TextInput
                        label="Invitation token"
                        type="password"
                        autoComplete="off"
                        value={token}
                        onChange={setToken}
                        isRequired
                      />
                    ) : (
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
                    )}
                    <TextInput
                      id="password"
                      htmlName="password"
                      type="password"
                      label="Password"
                      value={password}
                      onChange={setPassword}
                      autoComplete={isFirstRun || invite ? "new-password" : "current-password"}
                      description={
                        isFirstRun
                          ? "At least 12 characters. This account owns your instance."
                          : undefined
                      }
                      isRequired
                    />
                    <CheckboxInput
                      htmlName="remember"
                      label="Keep me signed in"
                      description="Stay signed in for 30 days on this browser (extends automatically when you visit)."
                      value={remember}
                      onChange={setRemember}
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
                      invite
                        ? "Accept invitation"
                        : busy
                          ? isFirstRun
                            ? "Creating account…"
                            : "Signing in…"
                          : isFirstRun
                            ? "Create account →"
                            : "Sign in →"
                    }
                  />
                  {!isFirstRun && (
                    <Button
                      type="button"
                      variant="ghost"
                      label={invite ? "Back to sign in" : "Use an invitation"}
                      onClick={() => {
                        setInvite(!invite);
                        setToken("");
                        setPassword("");
                        setError("");
                      }}
                    />
                  )}
                  {!isFirstRun && !invite ? (
                    <Button
                      id="forgot-password-toggle"
                      type="button"
                      variant="ghost"
                      size="sm"
                      width="100%"
                      label="Forgot password?"
                      onClick={() => {
                        setResetMode(true);
                        setError("");
                        setResetMessage("");
                      }}
                    />
                  ) : null}
                </VStack>
              </form>
            )}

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
