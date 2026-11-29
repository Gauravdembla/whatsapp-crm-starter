"use client";

import { useMemo, useState } from "react";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import type { ColumnDef } from "@tanstack/react-table";
import { WEBHOOK_EVENTS } from "@aoe/shared";
import { Activity, RefreshCw } from "lucide-react";
import type { DomainEventDto, WebhookEventType } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { useEventsList } from "@/features/events/hooks";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { CopyButton } from "@/components/copy-button";
import { Field, JsonBlock } from "@/components/json-block";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

const ALL = "all";
const typeParser = parseAsStringLiteral([ALL, ...WEBHOOK_EVENTS]).withDefault(ALL);

function EventDrawer({ event: e, onClose }: { event: DomainEventDto | null; onClose: () => void }) {
  return (
    <Sheet open={e !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col sm:max-w-lg">
        {e ? (
          <>
            <SheetHeader>
              <SheetTitle className="font-mono text-base">{e.type}</SheetTitle>
              <SheetDescription className="flex items-center gap-1 font-mono text-xs">
                {e.eventId}
                <CopyButton value={e.eventId} label="Copy event ID" />
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-6 overflow-y-auto px-4">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                <Field label="Occurred" value={formatDateTime(e.occurredAt)} />
                <Field label="Sequence" value={<span className="tabular-nums">#{e.id}</span>} />
                <Field label="Aggregate" value={e.aggregateType ? <span>{e.aggregateType} <span className="font-mono text-xs text-muted-foreground">{e.aggregateId}</span></span> : "—"} className="col-span-2" />
                <Field label="Actor" value={e.actorType ? <span className="capitalize">{e.actorType.replace(/_/g, " ")}{e.actorId ? <span className="ml-1 font-mono text-xs text-muted-foreground">{e.actorId.slice(0, 8)}</span> : null}</span> : "System"} />
              </dl>
              <JsonBlock title="Payload (data)" value={e.payload} maxHeight="60vh" />
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

export function EventsPage() {
  const [type, setType] = useQueryState("type", typeParser);
  const q = useEventsList(type === ALL ? undefined : (type as WebhookEventType));
  const [selected, setSelected] = useState<DomainEventDto | null>(null);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const pageInfo = q.data?.pages.at(-1)?.pageInfo;

  const columns = useMemo<ColumnDef<DomainEventDto, unknown>[]>(
    () => [
      { id: "occurredAt", header: "Occurred", enableHiding: false, cell: ({ row }) => <span title={formatDateTime(row.original.occurredAt)}>{formatRelative(row.original.occurredAt)}</span> },
      { id: "type", header: "Type", enableHiding: false, cell: ({ row }) => <Badge variant="outline" className="font-mono text-[11px]">{row.original.type}</Badge> },
      {
        id: "aggregate",
        header: "Entity",
        cell: ({ row }) =>
          row.original.aggregateType ? (
            <span>
              {row.original.aggregateType} <span className="font-mono text-xs text-muted-foreground">{row.original.aggregateId?.slice(0, 8)}</span>
            </span>
          ) : (
            "—"
          ),
      },
      { id: "actor", header: "Actor", cell: ({ row }) => <span className="capitalize">{row.original.actorType?.replace(/_/g, " ") ?? "system"}</span> },
      { id: "eventId", header: "Event ID", cell: ({ row }) => <span className="font-mono text-xs text-muted-foreground">{row.original.eventId.slice(0, 8)}</span> },
      { id: "id", header: "Seq", cell: ({ row }) => <span className="tabular-nums text-muted-foreground">#{row.original.id}</span> },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Event log"
        description="Every domain event written to the outbox, in the order webhooks receive it."
        actions={
          <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isRefetching}>
            <RefreshCw className={q.isRefetching ? "size-4 animate-spin" : "size-4"} /> Refresh
          </Button>
        }
      />
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={rows}
        isLoading={q.isPending}
        pageInfo={pageInfo}
        onNext={() => q.fetchNextPage()}
        isFetchingMore={q.isFetchingNextPage}
        getRowId={(e) => String(e.id)}
        onRowClick={setSelected}
        initialColumnVisibility={{ id: false }}
        toolbar={
          <Select value={type} onValueChange={(v) => setType(v as typeof type)}>
            <SelectTrigger className="w-64" size="sm" aria-label="Filter by event type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All event types</SelectItem>
              {WEBHOOK_EVENTS.map((t) => (
                <SelectItem key={t} value={t} className="font-mono text-xs">
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        emptyState={<EmptyState icon={Activity} title={type === ALL ? "No events yet" : `No ${type} events`} description="Events are emitted by contact, webinar, campaign and connection changes." className="border-0" />}
      />
      <EventDrawer event={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
