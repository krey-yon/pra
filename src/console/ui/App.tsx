import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { profileAvatarUrl } from "../avatars.ts";
import { Avatar } from "@astryxdesign/core/Avatar";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Divider } from "@astryxdesign/core/Divider";
import { HStack } from "@astryxdesign/core/HStack";
import { ArrowRight, LockKeyhole, LogOut } from "lucide-react";
import { Icon } from "@astryxdesign/core/Icon";
import { WorkspaceSearch } from "./components/WorkspaceSearch.tsx";
import { Link } from "@astryxdesign/core/Link";
import { Layout, LayoutContent, LayoutHeader } from "@astryxdesign/core/Layout";
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Theme } from "@astryxdesign/core/theme";
import { defaultThemeSlug, themeModes, themes } from "../../astryx-themes.ts";
import { apiFetch, providerDisplayName, setApiAuthContext } from "./api.ts";
import { BrandMark, VitrumNavIcon, type VitrumAsset } from "./components/BrandMark.tsx";
import { StatusToken } from "./components/ConsoleLayout.tsx";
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
  readonly section: "workspace" | "operations";
}> = [
  { id: "dashboard", label: "Dashboard", icon: "Gauge", section: "workspace" },
  { id: "repositories", label: "Repositories", icon: "GitBranch", section: "workspace" },
  { id: "reviews", label: "Reviews", icon: "GitPullRequest", section: "workspace" },
  { id: "findings", label: "Findings", icon: "ShieldCheck", section: "workspace" },
  { id: "activity", label: "Activity logs", icon: "Terminal", section: "operations" },
  { id: "settings", label: "Settings", icon: "KeyRound", section: "operations" },
];

function routeFromHash(): ConsoleRoute {
  const hash = window.location.hash.replace(/^#\/?/, "") as ConsoleRoute;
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
  const [requestedRoute, setRoute] = useState<ConsoleRoute>(() => routeFromHash());
  const member = session?.user?.role === "member";
  const route =
    member && (requestedRoute === "settings" || requestedRoute === "repositories")
      ? "dashboard"
      : requestedRoute;
  const [notice, setNotice] = useState("");
  const [navigationVersion, setNavigationVersion] = useState(0);
  const [sideNavCollapsed, setSideNavCollapsed] = useState(false);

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
      if (nextSession.authenticated && nextSession.user?.role !== "member") {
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

  useEffect(() => {
    const onHashChange = () => setRoute(routeFromHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  async function handleAuthenticated(nextSession: SessionState) {
    setApiAuthContext(nextSession.csrfToken ?? null, handleUnauthorized);
    if (nextSession.user?.role === "member") {
      setSession(nextSession);
      setSetup(null);
      setRoute(routeFromHash());
      return;
    }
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
    setNavigationVersion((value) => value + 1);
    window.history.pushState(
      null,
      "",
      `${window.location.pathname}${window.location.search}#${nextRoute}`,
    );
    requestAnimationFrame(() =>
      document.getElementById("page-title")?.focus({ preventScroll: true }),
    );
  }

  useEffect(() => {
    const label = NAV_ITEMS.find((item) => item.id === route)?.label ?? "Dashboard";
    document.title = `${label} · Strivon`;
  }, [route]);

  const activeNav = NAV_ITEMS.find((item) => item.id === route) ?? NAV_ITEMS[0]!;
  const activeConnection =
    setup?.connections.find((c) => c.active) ?? setup?.connections[0] ?? null;
  const workspaceItems = NAV_ITEMS.filter(
    (item) => item.section === "workspace" && (!member || item.id !== "repositories"),
  );
  const operationsItems = NAV_ITEMS.filter(
    (item) => item.section === "operations" && (!member || item.id !== "settings"),
  );

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={themeModes[defaultThemeSlug] ?? "light"}>
      <Link
        href="#page-content"
        className="strivon-skip-link"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("page-content")?.focus();
        }}
      >
        Skip to content
      </Link>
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
                <Button
                  variant="secondary"
                  size="sm"
                  label="Try again"
                  onClick={() => void boot()}
                />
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
      ) : !setup && !member ? (
        <VStack hAlign="start" vAlign="center" padding={8} maxWidth={720} className="strivon-boot">
          <VStack gap={4}>
            <BrandMark showTag />
            <Text color="secondary" role="status">
              Loading setup…
            </Text>
          </VStack>
        </VStack>
      ) : setup && !setup.setup.complete && !member ? (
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
          className="strivon-shell"
          mobileNav={{ hasToggle: true, breakpoint: "md" }}
          sideNav={
            <SideNav
              collapsible={{
                isCollapsed: sideNavCollapsed,
                onCollapsedChange: setSideNavCollapsed,
                hasButton: true,
                buttonLabel: "Toggle sidebar",
              }}
              resizable={{
                defaultWidth: 256,
                minWidth: 216,
                maxWidth: 320,
                autoSaveId: "strivon-sidenav",
              }}
              header={
                <SideNavHeading
                  heading="Strivon"
                  subheading="Review workspace"
                  headingHref="/"
                  icon={
                    <img
                      src="/assets/logo-owl.webp"
                      alt=""
                      width={34}
                      height={34}
                      className="strivon-owl-img"
                    />
                  }
                />
              }
              footer={
                sideNavCollapsed ? (
                  <VStack hAlign="center" paddingBlock={1}>
                    <Avatar
                      src={profileAvatarUrl(session.user?.id ?? "")}
                      alt=""
                      name={session.user?.email || "Owner"}
                      size="sm"
                    />
                  </VStack>
                ) : (
                  <VStack gap={3} paddingBlock={1}>
                    {!member && (
                      <ClickableCard
                        label="Open model settings"
                        padding={2}
                        onClick={() => navigate("settings")}
                      >
                        <VStack gap={1}>
                          <HStack hAlign="between" vAlign="center" gap={2}>
                            <StatusToken
                              value={activeConnection ? "active" : "unknown"}
                              label={activeConnection ? "Active model" : "No model"}
                              size="sm"
                              showDot
                            />
                            <Text size="sm" color="secondary" aria-hidden="true">
                              ↗
                            </Text>
                          </HStack>
                          <Text size="sm" weight="medium" maxLines={1}>
                            {activeConnection
                              ? `${providerDisplayName(activeConnection.provider)} · ${activeConnection.modelId || "Configured model"}`
                              : "Configure a provider"}
                          </Text>
                        </VStack>
                      </ClickableCard>
                    )}
                    <Divider />
                    <HStack gap={2} vAlign="center">
                      <Avatar
                        src={profileAvatarUrl(session.user?.id ?? "")}
                        alt=""
                        name={session.user?.email || "Owner"}
                        size="sm"
                      />
                      <VStack gap={0} className="strivon-flex-min0">
                        <Text size="sm" weight="medium" maxLines={1}>
                          {session.user?.email}
                        </Text>
                        <Text size="sm" color="secondary">
                          {session.user?.role}
                        </Text>
                      </VStack>
                    </HStack>
                    <Button
                      id="logout"
                      variant="secondary"
                      size="sm"
                      width="100%"
                      label="Sign out"
                      icon={<Icon icon={LogOut} size="sm" />}
                      onClick={() => void handleLogout()}
                    />
                  </VStack>
                )
              }
            >
              <SideNavSection title="Workspace">
                {workspaceItems.map((item) => (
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
              <SideNavSection title="Operations">
                {operationsItems.map((item) => (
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
              <LayoutHeader hasDivider padding={0}>
                <HStack
                  hAlign="between"
                  vAlign="center"
                  paddingInline={6}
                  paddingBlock={3}
                  width="100%"
                >
                  <HStack gap={2} vAlign="center" className="strivon-breadcrumb">
                    <LockKeyhole size={14} aria-hidden="true" />
                    <Text size="sm" color="secondary">
                      Your instance
                    </Text>
                    <Text size="sm" color="secondary" aria-hidden="true">
                      /
                    </Text>
                    <Text size="sm" weight="medium">
                      {activeNav.label}
                    </Text>
                  </HStack>
                  <HStack gap={3} vAlign="center" className="strivon-header-actions">
                    <WorkspaceSearch onNavigate={navigate} />
                    <Button
                      variant="ghost"
                      size="sm"
                      label="View logs"
                      className="strivon-header-logs"
                      endContent={<ArrowRight size={14} aria-hidden="true" />}
                      onClick={() => navigate("activity")}
                    />
                    <WorkerStatus />
                    <StatusToken
                      value={
                        (setup?.setup ?? session.setup).githubConfigured ? "verified" : "unverified"
                      }
                      label={
                        (setup?.setup ?? session.setup).githubConfigured
                          ? "GitHub connected"
                          : "GitHub unverified"
                      }
                      size="sm"
                      showDot
                    />
                  </HStack>
                </HStack>
              </LayoutHeader>
            }
            content={
              <LayoutContent
                id="page-content"
                padding={6}
                role="main"
                tabIndex={-1}
                className={route === "dashboard" ? "strivon-dashboard-content" : undefined}
              >
                <VStack
                  key={`${route}-${navigationVersion}`}
                  gap={5}
                  maxWidth={1440}
                  className="strivon-center-column"
                >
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
                  {route === "activity" ? <ActivityScreen canManage={!member} /> : null}
                  {route === "settings" && setup ? (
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

function WorkerStatus() {
  type Status = { worker: "online" | "missing" | "stale"; deadLetters: number };
  const [status, setStatus] = useState<Status | null>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
      const next = await apiFetch<Status>("/api/system/status", { signal }).catch(() => null);
      if (controller.signal.aborted) return;
      setStatus(next);
      timer = setTimeout(refresh, 30_000);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  if (status === undefined) return null;
  if (!status) return <StatusToken value="unknown" label="Worker unknown" />;
  const failed = status.deadLetters > 0;
  return (
    <StatusToken
      value={status.worker !== "online" || failed ? "failed" : "verified"}
      label={`Worker ${status.worker}${failed ? ` · ${status.deadLetters} failed deliveries` : ""}`}
    />
  );
}
