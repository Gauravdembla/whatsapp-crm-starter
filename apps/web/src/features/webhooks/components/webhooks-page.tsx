"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus, Webhook } from "lucide-react";
import { toast } from "sonner";
import type { WebhookSubscriptionDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { usePatchWebhook, useWebhooks } from "@/features/webhooks/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { EventChips } from "./event-chips";
import { WebhookActions, useTestPing } from "./webhook-actions";
import { WebhookFormSheet } from "./webhook-form-sheet";

function EnabledSwitch({ s, disabled }: { s: WebhookSubscriptionDto; disabled: boolean }) {
  const patch = usePatchWebhook();
  return (
    <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
      <Switch
        checked={s.isEnabled}
        disabled={disabled || patch.isPending}
        aria-label={`${s.isEnabled ? "Disable" : "Enable"} ${s.name}`}
        onCheckedChange={(c) =>
          patch
            .mutateAsync({ id: s.id, body: { isEnabled: c } })
            .then(() => toast.success(`${s.name} ${c ? "enabled" : "disabled"}`))
            .catch((e: unknown) => toast.error(errorMessage(e)))
        }
      />
      {!s.isEnabled && s.consecutiveFailures >= 20 ? <span className="text-xs text-destructive">auto-disabled</span> : null}
    </div>
  );
}

export function WebhooksPage() {
  const q = useWebhooks();
  const router = useRouter();
  const isAdmin = useHasRole(["admin"]);
  const ping = useTestPing();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<WebhookSubscriptionDto | null>(null);

  const openEdit = (s: WebhookSubscriptionDto) => {
    setEditing(s);
    setOpen(true);
  };

  const columns = useMemo<ColumnDef<WebhookSubscriptionDto, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        enableHiding: false,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="font-medium">{row.original.name}</p>
            <p className="max-w-[28ch] truncate font-mono text-xs text-muted-foreground sm:max-w-[40ch]" title={row.original.url}>
              {row.original.url}
            </p>
          </div>
        ),
      },
      { id: "events", header: "Events", cell: ({ row }) => <EventChips events={row.original.events} /> },
      { id: "enabled", header: "Enabled", size: 120, cell: ({ row }) => <EnabledSwitch s={row.original} disabled={!isAdmin} /> },
      {
        id: "failures",
        header: "Failures",
        cell: ({ row }) =>
          row.original.consecutiveFailures ? <span className="font-medium text-destructive tabular-nums">{row.original.consecutiveFailures} in a row</span> : <span className="text-muted-foreground">0</span>,
      },
      { id: "lastSuccessAt", header: "Last success", cell: ({ row }) => <span title={formatDateTime(row.original.lastSuccessAt)}>{formatRelative(row.original.lastSuccessAt, "Never")}</span> },
      { id: "lastFailureAt", header: "Last failure", cell: ({ row }) => <span title={formatDateTime(row.original.lastFailureAt)}>{formatRelative(row.original.lastFailureAt, "Never")}</span> },
      { id: "createdAt", header: "Created", cell: ({ row }) => formatDateTime(row.original.createdAt) },
      ...(isAdmin ? [{ id: "actions", header: "", enableHiding: false, size: 48, cell: ({ row }) => <WebhookActions subscription={row.original} onEdit={openEdit} onTest={ping.run} /> } satisfies ColumnDef<WebhookSubscriptionDto, unknown>] : []),
    ],
    [isAdmin, ping.run],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Webhooks"
        description="Outbound subscriptions that receive signed JSON for domain events (n8n, Flowmattic, your own services)."
        actions={
          isAdmin ? (
            <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
              <Plus className="size-4" /> New webhook
            </Button>
          ) : null
        }
      />
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={q.data ?? []}
        isLoading={q.isPending}
        getRowId={(s) => s.id}
        onRowClick={(s) => router.push(`/automation/webhooks/${s.id}`)}
        initialColumnVisibility={{ createdAt: false }}
        emptyState={<EmptyState icon={Webhook} title="No webhooks yet" description="Add a subscription to push contact, webinar and campaign events to another system." className="border-0" />}
      />
      <WebhookFormSheet open={open} onOpenChange={setOpen} subscription={editing} />
      {ping.dialog}
    </div>
  );
}
