import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Layout, LayoutContent, LayoutHeader } from "@astryxdesign/core/Layout";
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Theme } from "@astryxdesign/core/theme";
import { defaultThemeSlug, themeModes, themes } from "../../astryx-themes.ts";
import { apiFetch, setApiAuthContext } from "./api.ts";
import { BrandMark, VitrumNavIcon, type VitrumAsset } from "./components/BrandMark.tsx";
import { AuthScreen } from "./screens/AuthScreen.tsx";
import { DashboardScreen } from "./screens/DashboardScreen.tsx";
import { OnboardingScreen } from "./screens/OnboardingScreen.tsx";
import {
  ActivityScreen,
  FindingsScreen,
  RepositoriesScreen,
  ReviewsScreen,
} from "./screens/OperationsScreens.tsx";
import { SettingsScreen } from "./screens/SettingsScreen.tsx";
import type { ConsoleRoute, SessionState, SetupPayload } from "./types.ts";

const NAV_ITEMS: ReadonlyArray<{
  readonly id: ConsoleRoute;
  readonly label: string;
  readonly icon: VitrumAsset;
}> = [
  { id: "dashboard", label: "Dashboard", icon: "Gauge" },
  { id: "repositories", label: "Repositories", icon: "GitBranch" },
  { id: "reviews", label: "Reviews", icon: "GitPullRequest" },
  { id: "findings", label: "Findings", icon: "ShieldCheck" },
  { id: "activity", label: "Activity", icon: "Terminal" },
  { id: "settings", label: "Settings", icon: "KeyRound" },
];

function routeFromHash(): ConsoleRoute {
  const hash = window.location.hash.slice(1) as ConsoleRoute;
  return NAV_ITEMS.some((item) => item.id === hash) ? hash : "dashboard";
}

function initialStep(setup: SetupPayload | null, session: SessionState | null): 1 | 2 | 3 {
  const status = setup?.setup ?? session?.setup;
  if (!status?.githubConfigured) return 1;
  if (!status?.providerConfigured) return 2;
  return 3;
}

export function App() {
  const [phase, setPhase] = useState<"booting" | "ready" | "error">("booting");
  const [bootMessage, setBootMessage] = useState("Opening your instance…");
  const [bootError, setBootError] = useState("");
  const [session, setSession] = useState<SessionState | null>(null);
  const [setup, setSetup] = useState<SetupPayload | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [route, setRoute] = useState<ConsoleRoute>(() => routeFromHash());
  const [notice, setNotice] = useState("");

  const handleUnauthorized = useCallback(() => {
    setSession({
      hasOwner: true,
      authenticated: false,
      user: null,
      csrfToken: null,
      setup: { githubConfigured: false, providerConfigured: false, complete: false },
      bootstrapClaimed: false,
    });
  }, []);

  useEffect(() => {
    setApiAuthContext(session?.csrfToken ?? null, handleUnauthorized);
  }, [session?.csrfToken, handleUnauthorized]);

  const boot = useCallback(async () => {
    setPhase("booting");
    setBootError("");
    try {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      const token = fragment.get("setup") || fragment.get("bootstrap");
      if (token) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        setBootMessage("Securing your first-run setup…");
        await apiFetch("/api/bootstrap/claim", { method: "POST", body: { token } });
      }
      setBootMessage("Opening your instance…");
      const nextSession = await apiFetch<SessionState>("/api/session");
      setSession(nextSession);
      if (nextSession.authenticated) {
        const nextSetup = await apiFetch<SetupPayload>("/api/setup");
        setSetup(nextSetup);
        if (nextSetup.setup.complete) {
          setRoute(routeFromHash());
        } else {
          setStep(initialStep(nextSetup, nextSession));
        }
      }
      setPhase("ready");
    } catch (err) {
      setBootError(err instanceof Error ? err.message : "Could not connect to this instance.");
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  async function handleAuthenticated(nextSession: SessionState) {
    setApiAuthContext(nextSession.csrfToken ?? null, handleUnauthorized);
    const nextSetup = await apiFetch<SetupPayload>("/api/setup");
    setSession(nextSession);
    setSetup(nextSetup);
    if (nextSetup.setup.complete) {
      setRoute(routeFromHash());
    } else {
      setStep(initialStep(nextSetup, nextSession));
    }
  }

  async function handleLogout() {
    try {
      await apiFetch("/api/logout", { method: "POST", body: {} });
      setSetup(null);
      const nextSession = await apiFetch<SessionState>("/api/session");
      setSession(nextSession);
      window.history.replaceState(null, "", window.location.pathname);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not sign out.");
    }
  }

  function navigate(nextRoute: ConsoleRoute) {
    setRoute(nextRoute);
    window.history.replaceState(null, "", `${window.location.pathname}#${nextRoute}`);
  }

  const activeNav = NAV_ITEMS.find((item) => item.id === route) ?? NAV_ITEMS[0]!;

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={themeModes[defaultThemeSlug] ?? "light"}>
      {phase === "booting" ? (
        <VStack hAlign="start" vAlign="center" padding={8} maxWidth={720} className="strivon-boot">
          <VStack gap={4}>
            <BrandMark showTag />
            <Text color="secondary" role="status">
              {bootMessage}
            </Text>
          </VStack>
        </VStack>
      ) : phase === "error" ? (
        <VStack hAlign="start" vAlign="center" padding={8} maxWidth={720} className="strivon-boot">
          <VStack gap={4}>
            <BrandMark showTag />
            <Banner
              status="error"
              title="Couldn’t open your instance"
              description={bootError}
              endContent={
                <Button variant="secondary" size="sm" label="Try again" onClick={() => void boot()} />
              }
            />
          </VStack>
        </VStack>
      ) : !session?.authenticated ? (
        <AuthScreen
          session={session!}
          onAuthenticated={handleAuthenticated}
          onBootstrapClaimed={async () => {
            const nextSession = await apiFetch<SessionState>("/api/session");
            setSession(nextSession);
          }}
        />
      ) : !setup ? (
        <VStack hAlign="start" vAlign="center" padding={8} maxWidth={720} className="strivon-boot">
          <VStack gap={4}>
            <BrandMark showTag />
            <Text color="secondary" role="status">
              Loading setup…
            </Text>
          </VStack>
        </VStack>
      ) : !setup.setup.complete ? (
        <OnboardingScreen
          session={session}
          setup={setup}
          step={step}
          onStepChange={setStep}
          onSetupUpdated={setSetup}
          onLogout={handleLogout}
          onComplete={async () => {
            const nextSession = await apiFetch<SessionState>("/api/session");
            const nextSetup = await apiFetch<SetupPayload>("/api/setup");
            setSession(nextSession);
            setSetup(nextSetup);
            setRoute("dashboard");
            window.history.replaceState(null, "", `${window.location.pathname}#dashboard`);
          }}
        />
      ) : (
        <AppShell
          variant="section"
          height="fill"
          mobileNav={{ hasToggle: true, breakpoint: "md" }}
          sideNav={
            <SideNav
              header={
                <SideNavHeading
                  heading="Strivon"
                  subheading="Self-hosted"
                  headingHref="/"
                  icon={
                    <img
                      src="/assets/logo-owl.webp"
                      alt=""
                      width={28}
                      height={28}
                      className="strivon-owl-img"
                    />
                  }
                />
              }
              footer={
                <VStack gap={2} paddingBlock={1}>
                  <VStack gap={0.5}>
                    <Text size="sm" color="secondary">
                      Signed in
                    </Text>
                    <Text size="sm" weight="medium" maxLines={1}>
                      {session.user?.email}
                    </Text>
                  </VStack>
                  <Button
                    id="logout"
                    variant="secondary"
                    size="sm"
                    width="100%"
                    label="Sign out"
                    onClick={() => void handleLogout()}
                  />
                </VStack>
              }
            >
              <SideNavSection title="Instance" isHeaderHidden>
                {NAV_ITEMS.map((item) => (
                  <SideNavItem
                    key={item.id}
                    label={item.label}
                    isSelected={route === item.id}
                    icon={<VitrumNavIcon name={item.icon} />}
                    selectedIcon={<VitrumNavIcon name={item.icon} />}
                    data-route={item.id}
                    onClick={() => navigate(item.id)}
                  />
                ))}
              </SideNavSection>
            </SideNav>
          }
        >
          <Layout
            height="fill"
            padding={0}
            header={
              <LayoutHeader hasDivider>
                <HStack hAlign="between" vAlign="center" paddingInline={6} paddingBlock={3} width="100%">
                  <Text size="sm" color="secondary" weight="medium">
                    Instance / {activeNav.label}
                  </Text>
                  <Text size="sm" color="secondary">
                    Connected
                  </Text>
                </HStack>
              </LayoutHeader>
            }
            content={
              <LayoutContent id="page-content" padding={6} role="main">
                <VStack gap={5} maxWidth={1200} className="strivon-center-column">
                  {notice ? (
                    <Banner
                      status="warning"
                      title={notice}
                      isDismissable
                      onDismiss={() => setNotice("")}
                    />
                  ) : null}

                  {route === "dashboard" ? <DashboardScreen onNavigate={navigate} /> : null}
                  {route === "repositories" ? <RepositoriesScreen onNavigate={navigate} /> : null}
                  {route === "reviews" ? <ReviewsScreen onNavigate={navigate} /> : null}
                  {route === "findings" ? <FindingsScreen onNavigate={navigate} /> : null}
                  {route === "activity" ? <ActivityScreen /> : null}
                  {route === "settings" ? (
                    <SettingsScreen session={session} setup={setup} onSetupUpdated={setSetup} />
                  ) : null}
                </VStack>
              </LayoutContent>
            }
          />
        </AppShell>
      )}
    </Theme>
  );
}
