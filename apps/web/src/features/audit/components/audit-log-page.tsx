"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { parseAsString, useQueryStates } from "nuqs";
import type { ColumnDef } from "@tanstack/react-table";
import { History, RefreshCw, X } from "lucide-react";
import type { AuditEntryDto } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { fromIstDateInput } from "@/lib/format/ist";
import { useAuditLog } from "@/features/audit/hooks";
import { entityHref, KNOWN_ENTITY_TYPES } from "@/features/audit/constants";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AuditDrawer } from "./audit-drawer";

const ANY = "any";
const parsers = { entityType: parseAsString.withDefault(""), action: parseAsString.withDefault(""), actorId: parseAsString.withDefault(""), from: parseAsString.withDefault(""), to: parseAsString.withDefault("") };

function ActorCell({ e }: { e: AuditEntryDto }) {
  return (
    <div className="min-w-0">
      <p className="truncate">{e.actorLabel ?? (e.actorType === "system" ? "System" : e.actorId ? e.actorId.slice(0, 8) : "—")}</p>
      <p className="text-xs capitalize text-muted-foreground">{e.actorType.replace(/_/g, " ")}</p>
    </div>
  );
}

function EntityCell({ e }: { e: AuditEntryDto }) {
  if (!e.entityType) return <span className="text-muted-foreground">—</span>;
  const href = entityHref(e.entityType, e.entityId);
  const id = e.entityId ? <span className="font-mono text-xs text-muted-foreground">{e.entityId.length > 12 ? e.entityId.slice(0, 8) : e.entityId}</span> : null;
  return (
    <span className="flex items-center gap-1.5">
      <span>{e.entityType.replace(/_/g, " ")}</span>
      {href ? (
        <Link href={href} className="text-primary underline-offset-4 hover:underline" onClick={(ev) => ev.stopPropagation()}>
          {id}
        </Link>
      ) : (
        id
      )}
    </span>
  );
}

export function AuditLogPage() {
  const [f, setF] = useQueryStates(parsers);
  const [selected, setSelected] = useState<AuditEntryDto | null>(null);
  const filters = useMemo(
    () => ({ entityType: f.entityType, action: f.action, actorId: /^[0-9a-f-]{36}$/i.test(f.actorId) ? f.actorId : undefined, from: fromIstDateInput(f.from) ?? undefined, to: fromIstDateInput(f.to, true) ?? undefined }),
    [f],
  );
  const q = useAuditLog(filters);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const pageInfo = q.data?.pages.at(-1)?.pageInfo;
  const hasFilters = Object.values(f).some(Boolean);

  const columns = useMemo<ColumnDef<AuditEntryDto, unknown>[]>(
    () => [
      { id: "createdAt", header: "Time", enableHiding: false, cell: ({ row }) => <span title={formatDateTime(row.original.createdAt)}>{formatRelative(row.original.createdAt)}</span> },
      { id: "actor", header: "Actor", cell: ({ row }) => <ActorCell e={row.original} /> },
      { id: "action", header: "Action", enableHiding: false, cell: ({ row }) => <Badge variant="outline" className="font-mono text-[11px]">{row.original.action}</Badge> },
      { id: "entity", header: "Entity", cell: ({ row }) => <EntityCell e={row.original} /> },
      { id: "changes", header: "Changes", cell: ({ row }) => (row.original.changes ? <span className="text-xs text-muted-foreground">{Object.keys(row.original.changes).join(", ")}</span> : "—") },
      { id: "requestId", header: "Request", cell: ({ row }) => <span className="font-mono text-xs text-muted-foreground">{row.original.requestId?.slice(0, 8) ?? "—"}</span> },
      { id: "ip", header: "IP", cell: ({ row }) => <span className="font-mono text-xs text-muted-foreground">{row.original.ip ?? "—"}</span> },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        description="Who changed what, when. Every mutation through the API writes a row here."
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
        initialColumnVisibility={{ ip: false }}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={f.entityType || ANY} onValueChange={(v) => setF({ entityType: v === ANY ? "" : v })}>
              <SelectTrigger className="w-44" size="sm" aria-label="Entity type">
                <SelectValue placeholder="Entity type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any entity</SelectItem>
                {KNOWN_ENTITY_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t.replace(/_/g, " ")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input value={f.action} onChange={(e) => setF({ action: e.target.value })} placeholder="Action, e.g. user.update" className="h-7 w-48 font-mono text-xs" aria-label="Action" />
            <Input value={f.actorId} onChange={(e) => setF({ actorId: e.target.value })} placeholder="Person's ID (paste in full)" className="h-7 w-44 font-mono text-xs" aria-label="Person's ID" aria-invalid={Boolean(f.actorId) && !filters.actorId} />
            {f.actorId && !filters.actorId ? <span className="text-xs text-destructive">Paste the whole ID — this filter is off until then.</span> : null}
            <Input type="date" value={f.from} onChange={(e) => setF({ from: e.target.value })} className="h-7 w-36 text-xs" aria-label="From date" />
            <Input type="date" value={f.to} onChange={(e) => setF({ to: e.target.value })} className="h-7 w-36 text-xs" aria-label="To date" />
            {hasFilters ? (
              <Button variant="ghost" size="sm" onClick={() => setF({ entityType: "", action: "", actorId: "", from: "", to: "" })}>
                <X className="size-4" /> Clear
              </Button>
            ) : null}
          </div>
        }
        emptyState={<EmptyState icon={History} title={hasFilters ? "No matching entries" : "No audit entries yet"} description="Entries appear as soon as anyone changes data through the API." className="border-0" />}
      />
      <AuditDrawer entry={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
