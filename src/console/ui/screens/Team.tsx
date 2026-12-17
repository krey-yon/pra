import { useState, useEffect } from "react";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Table, type TableColumn, proportional } from "@astryxdesign/core/Table";
import { apiFetch, fmtDateTime } from "../api.ts";
import { ResponsiveTable } from "../components/ConsoleLayout.tsx";

type AuditEvent = { id: string; actor: string; action: string; target: string; createdAt: string };
const columns: TableColumn<AuditEvent>[] = [
  {
    key: "createdAt",
    header: "When",
    width: proportional(2),
    renderCell: (event) => fmtDateTime(event.createdAt),
  },
  { key: "actor", header: "Who", width: proportional(2), renderCell: (event) => event.actor },
  { key: "action", header: "Action", width: proportional(2), renderCell: (event) => event.action },
  { key: "target", header: "Target", width: proportional(2), renderCell: (event) => event.target },
];
export function AuditLog() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [message, setMessage] = useState("Loading changes…");
  useEffect(() => {
    const controller = new AbortController();
    void apiFetch<{ events: AuditEvent[] }>("/api/team/audit", { signal: controller.signal })
      .then(({ events }) => {
        setEvents(events);
        setMessage(events.length ? "" : "No administrative changes yet.");
      })
      .catch(() => setMessage("Could not load the audit log."));
    return () => controller.abort();
  }, []);
  return message ? (
    <Text role="status">{message}</Text>
  ) : (
    <ResponsiveTable label="Administrative changes">
      <Table
        aria-label="Administrative changes"
        data={events}
        columns={columns}
        idKey="id"
        density="compact"
      />
    </ResponsiveTable>
  );
}

export function InviteForm() {
  const [email, setEmail] = useState("");
  const [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState<{ token: string; expiresAt: string } | null>(null);
  async function create() {
    setBusy(true);
    setError("");
    try {
      setInvite(
        await apiFetch<{ token: string; expiresAt: string }>("/api/team/invites", {
          method: "POST",
          body: { email: email.trim(), role: admin ? "admin" : "member" },
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create invitation.");
    } finally {
      setBusy(false);
    }
  }
  if (invite)
    return (
      <VStack gap={3}>
        <Heading level={2}>Invitation for {email}</Heading>
        <Text>
          Share this single-use token privately. Choose “Use an invitation” on the sign-in page
          before {fmtDateTime(invite.expiresAt)}.
        </Text>
        <TextInput label="Invitation token" value={invite.token} isReadOnly onChange={() => {}} />
        <Button
          label="Done"
          onClick={() => {
            setInvite(null);
            setEmail("");
            setAdmin(false);
          }}
        />
      </VStack>
    );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <VStack gap={3} maxWidth={480}>
        <Heading level={2}>Invite a teammate</Heading>
        <Text>
          Members can inspect reviews and approve fork runs. Admins can also manage connections,
          settings and invitations.
        </Text>
        <TextInput
          label="Email address"
          type="email"
          value={email}
          onChange={setEmail}
          isDisabled={busy}
          isRequired
        />
        <CheckboxInput
          label="Grant admin access"
          value={admin}
          onChange={setAdmin}
          isDisabled={busy}
        />
        {error && <Text role="alert">{error}</Text>}
        <Button type="submit" label="Create invitation" isLoading={busy} />
      </VStack>
    </form>
  );
}
