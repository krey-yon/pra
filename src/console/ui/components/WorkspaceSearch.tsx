import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, GitBranch, GitPullRequest, Search, ShieldCheck, Terminal } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import type { ConsoleRoute } from "../types.ts";

const TARGETS = [
  { route: "reviews", label: "Reviews", key: "reviews-q", icon: GitPullRequest },
  { route: "repositories", label: "Repositories", key: "repositories-q", icon: GitBranch },
  { route: "findings", label: "Findings", key: "findings-q", icon: ShieldCheck },
  { route: "activity", label: "Activity logs", key: "logs-q", icon: Terminal },
] as const;

export function WorkspaceSearch({
  onNavigate,
}: {
  readonly onNavigate: (route: ConsoleRoute) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setIsOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => document.getElementById("workspace-query")?.focus());
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);
  function search(target: (typeof TARGETS)[number]) {
    const params = new URLSearchParams(window.location.search);
    for (const key of [
      target.key,
      "reviews-repo",
      "reviews-status",
      "findings-repo",
      "findings-status",
      "logs-repo",
      "logs-event",
    ])
      params.delete(key);
    if (query.trim()) params.set(target.key, query.trim());
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${params.size ? `?${params}` : ""}${window.location.hash}`,
    );
    setIsOpen(false);
    // A route key on the screen host also reapplies a query when searching the current page.
    onNavigate(target.route);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    search(TARGETS[0]);
  }
  return (
    <>
      <Button
        id="workspace-search"
        variant="secondary"
        size="sm"
        label="Search workspace"
        icon={<Icon icon={Search} size="sm" />}
        className="strivon-workspace-search"
        onClick={() => setIsOpen(true)}
      >
        <HStack gap={3} vAlign="center" className="strivon-search-button-copy">
          <Text size="sm" color="secondary" className="strivon-search-placeholder">
            Search reviews, repositories…
          </Text>
          <Text type="code" size="sm" color="secondary" className="strivon-search-key">
            ⌘K
          </Text>
        </HStack>
      </Button>
      <Dialog
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        width="min(36rem, 95vw)"
        padding={5}
        purpose="info"
      >
        <VStack gap={4}>
          <HStack hAlign="between" vAlign="center">
            <Heading level={2}>Search workspace</Heading>
            <Button label="Close" variant="ghost" size="sm" onClick={() => setIsOpen(false)} />
          </HStack>
          <form onSubmit={submit}>
            <TextInput
              id="workspace-query"
              label="Search query"
              type="search"
              value={query}
              onChange={setQuery}
              placeholder="Repository, PR, file, keyword or run ID"
            />
          </form>
          <Text size="sm" color="secondary">
            {query.trim()
              ? "Choose where to search. Enter searches reviews."
              : "Choose a section, or type to search its records."}
          </Text>
          <VStack gap={1}>
            {TARGETS.map((target) => (
              <Button
                key={target.route}
                label={
                  query.trim()
                    ? `Search ${target.label.toLowerCase()} for “${query.trim()}”`
                    : `Open ${target.label.toLowerCase()}`
                }
                variant="ghost"
                icon={<Icon icon={target.icon} size="sm" />}
                endContent={<Icon icon={ArrowRight} size="sm" />}
                onClick={() => search(target)}
                className="strivon-search-result"
              />
            ))}
          </VStack>
        </VStack>
      </Dialog>
    </>
  );
}
