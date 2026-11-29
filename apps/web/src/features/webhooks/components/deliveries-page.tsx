"use client";

import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Inbox, Loader2, RefreshCw, RotateCw } from "lucide-react";
import { toast } from "sonner";
import type { WebhookDeliveryDto } from "@/lib/api/dto";
import { errorMessage } from "@/lib/api/problem";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { useDeliveries, useRedeliver, useWebhook } from "@/features/webhooks/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { BackLink } from "@/components/back-link";
import { EventChips } from "./event-chips";
import { DeliveryDrawer } from "./delivery-drawer";
import { WebhookActions, useTestPing } from "./webhook-actions";
import { WebhookFormSheet } from "./webhook-form-sheet";

function RedeliverButton({ d, subscriptionId }: { d: WebhookDeliveryDto; subscriptionId: string }) {
  const redeliver = useRedeliver(subscriptionId);
  if (d.status === "pending") return null;
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Redeliver"
      disabled={redeliver.isPending}
      onClick={(e) => {
        e.stopPropagation();
        redeliver
          .mutateAsync(d.id)
          .then(() => toast.success("Redelivery queued"))
          .catch((err: unknown) => toast.error(errorMessage(err)));
      }}
    >
      {redeliver.isPending ? <Loader2 className="size-4 animate-spin" /> : <RotateCw className="size-4" />}
    </Button>
  );
}

export function DeliveriesPage({ id }: { id: string }) {
  const sub = useWebhook(id);
  const q = useDeliveries(id);
  const isAdmin = useHasRole(["admin"]);
  const ping = useTestPing();
  const [selected, setSelected] = useState<WebhookDeliveryDto | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const pageInfo = q.data?.pages.at(-1)?.pageInfo;

  const columns = useMemo<ColumnDef<WebhookDeliveryDto, unknown>[]>(
    () => [
      {
        id: "status",
        header: "Status",
        enableHiding: false,
        cell: ({ row }) => (
          <div className="max-w-xs space-y-0.5">
            <StatusBadge status={row.original.status} kind="delivery" label={row.original.status === "dead" ? "gave up" : undefined} pulse={row.original.status === "pending"} />
            {row.original.status !== "success" && row.original.lastError ? <p className="line-clamp-2 text-xs whitespace-normal text-destructive" title={row.original.lastError}>{row.original.lastError}</p> : null}
          </div>
        ),
      },
      { id: "eventType", header: "Event", enableHiding: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.eventType}</span> },
      {
        id: "responseStatus",
        header: "Response",
        cell: ({ row }) => {
          const s = row.original.responseStatus;
          if (s === null) return <span className="text-muted-foreground">—</span>;
          return <span className={s >= 200 && s < 300 ? "text-emerald-700 tabular-nums dark:text-emerald-400" : "text-destructive tabular-nums"}>{s}</span>;
        },
      },
      { id: "durationMs", header: "Duration", cell: ({ row }) => (row.original.durationMs !== null ? <span className="tabular-nums">{row.original.durationMs} ms</span> : "—") },
      { id: "attempts", header: "Attempts", cell: ({ row }) => <span className="tabular-nums">{row.original.attempts}</span> },
      { id: "nextAttemptAt", header: "Next attempt", cell: ({ row }) => (row.original.status === "pending" && row.original.nextAttemptAt ? <span title={formatDateTime(row.original.nextAttemptAt)}>{formatRelative(row.original.nextAttemptAt)}</span> : "—") },
      { id: "createdAt", header: "Created", cell: ({ row }) => <span title={formatDateTime(row.original.createdAt)}>{formatRelative(row.original.createdAt)}</span> },
      { id: "deliveredAt", header: "Delivered", cell: ({ row }) => formatDateTime(row.original.deliveredAt) },
      ...(isAdmin ? [{ id: "actions", header: "", enableHiding: false, size: 48, cell: ({ row }) => <RedeliverButton d={row.original} subscriptionId={id} /> } satisfies ColumnDef<WebhookDeliveryDto, unknown>] : []),
    ],
    [id, isAdmin],
  );

  const s = sub.data;
  return (
    <div className="space-y-6">
      <BackLink href="/automation/webhooks">All webhooks</BackLink>
      {sub.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : s ? (
        <PageHeader
          title={s.name}
          meta={<StatusBadge status={s.isEnabled ? "enabled" : "disabled"} />}
          description={s.url}
          actions={
            <>
              <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isRefetching}>
                <RefreshCw className={q.isRefetching ? "size-4 animate-spin" : "size-4"} /> Refresh
              </Button>
              {isAdmin ? <WebhookActions subscription={s} onEdit={() => setEditOpen(true)} onTest={ping.run} showDeliveries={false} /> : null}
            </>
          }
        />
      ) : sub.isError ? (
        <ProblemError error={sub.error} />
      ) : (
        <EmptyState title="Webhook not found" description="It may have been deleted." />
      )}
      {s ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
          <EventChips events={s.events} max={6} />
          <span>
            Failures in a row: <Badge variant={s.consecutiveFailures ? "destructive" : "secondary"}>{s.consecutiveFailures}</Badge>
          </span>
          <span title={formatDateTime(s.lastSuccessAt)}>Last success {formatRelative(s.lastSuccessAt, "never")}</span>
          <span title={formatDateTime(s.lastFailureAt)}>Last failure {formatRelative(s.lastFailureAt, "never")}</span>
        </div>
      ) : null}
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={rows}
        isLoading={q.isPending}
        pageInfo={pageInfo}
        onNext={() => q.fetchNextPage()}
        isFetchingMore={q.isFetchingNextPage}
        getRowId={(d) => d.id}
        onRowClick={setSelected}
        initialColumnVisibility={{ deliveredAt: false }}
        emptyState={<EmptyState icon={Inbox} title="No deliveries yet" description="Deliveries appear here as events matching this subscription are emitted. Use “Send test ping” to check the endpoint." className="border-0" />}
      />
      <DeliveryDrawer delivery={selected} subscriptionId={id} onClose={() => setSelected(null)} />
      {s ? <WebhookFormSheet open={editOpen} onOpenChange={setEditOpen} subscription={s} /> : null}
      {ping.dialog}
    </div>
  );
}
