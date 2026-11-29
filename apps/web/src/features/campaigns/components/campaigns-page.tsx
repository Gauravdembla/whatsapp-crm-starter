"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { parseAsString, parseAsStringLiteral, useQueryState } from "nuqs";
import type { ColumnDef } from "@tanstack/react-table";
import { CAMPAIGN_STATUSES } from "@aoe/shared";
import { Megaphone, Plus, RefreshCw, Search } from "lucide-react";
import type { CampaignDto, CampaignStatus } from "@/features/campaigns/types";
import { useCampaignsList } from "@/features/campaigns/hooks";
import { useConnections } from "@/features/connections/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { formatCount } from "@/components/stat-tile";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InlineStats } from "./stats-tiles";
import { CampaignActions } from "./campaign-actions";
import { RecentSenders } from "./recent-senders";

const ALL = "all";
const statusParser = parseAsStringLiteral([ALL, ...CAMPAIGN_STATUSES]).withDefault(ALL);

/** Counts are only shown when the audience ref actually carries them — never "? phones". */
function audienceLabel(c: CampaignDto): string {
  const ref = c.audienceRef as Record<string, unknown>;
  const count = (v: unknown) => (Array.isArray(v) ? v.length : undefined);
  switch (c.audienceType) {
    case "batch":
      return "Batch";
    case "filter":
      return "Filter";
    case "parent_failed":
      return "Resend";
    case "all_fresh":
      return typeof ref.count === "number" ? `Fresh ×${formatCount(ref.count)}` : "Fresh contacts";
    case "contact_ids": {
      const n = count(ref.contactIds);
      return n === undefined ? "Chosen contacts" : `${formatCount(n)} contacts`;
    }
    case "phones": {
      const n = count(ref.phones);
      return n === undefined ? "Pasted numbers" : `${formatCount(n)} numbers`;
    }
    default:
      return String(c.audienceType).replace(/_/g, " ");
  }
}

export function CampaignsPage() {
  const router = useRouter();
  const canWrite = useHasRole(["admin", "manager"]);
  const [status, setStatus] = useQueryState("status", statusParser);
  const [connectionId, setConnectionId] = useQueryState("connection", parseAsString);
  const [search, setSearch] = useState("");
  const connections = useConnections();
  const filters = useMemo(() => ({ status: status === ALL ? undefined : (status as CampaignStatus), connectionId: connectionId ?? undefined, q: search.trim() || undefined }), [status, connectionId, search]);
  const q = useCampaignsList(filters);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  const pageInfo = q.data?.pages.at(-1)?.pageInfo;

  const columns = useMemo<ColumnDef<CampaignDto, unknown>[]>(
    () => [
      {
        id: "name", header: "Campaign", enableHiding: false,
        cell: ({ row }) => (
          <div className="min-w-0 max-w-xs">
            <Link href={`/campaigns/${row.original.id}`} className="block truncate font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{row.original.name}</Link>
            <p className="truncate text-xs text-muted-foreground">{row.original.templateName ?? "No template"} · {audienceLabel(row.original)}</p>
          </div>
        ),
      },
      {
        id: "status", header: "Status",
        cell: ({ row }) => (
          <div className="flex flex-col gap-0.5">
            <StatusBadge status={row.original.status} kind="campaign" />
            {row.original.pauseReason ? <span className="max-w-40 truncate text-[11px] text-destructive" title={row.original.pauseReason}>{row.original.pauseReason}</span> : null}
          </div>
        ),
      },
      { id: "stats", header: "Progress", cell: ({ row }) => <InlineStats stats={row.original.stats} /> },
      { id: "connection", header: "Connection", cell: ({ row }) => row.original.connectionName ?? <span className="text-muted-foreground">—</span> },
      { id: "scheduledAt", header: "Scheduled", cell: ({ row }) => row.original.scheduleType === "scheduled" ? formatDateTime(row.original.scheduledAt) : <span className="text-muted-foreground">Immediate</span> },
      { id: "startedAt", header: "Started", cell: ({ row }) => <span title={formatDateTime(row.original.startedAt)}>{formatRelative(row.original.startedAt)}</span> },
      { id: "completedAt", header: "Completed", cell: ({ row }) => <span title={formatDateTime(row.original.completedAt)}>{formatRelative(row.original.completedAt)}</span> },
      { id: "createdAt", header: "Created", cell: ({ row }) => formatDateTime(row.original.createdAt) },
      { id: "actions", header: "", enableHiding: false, size: 48, cell: ({ row }) => <CampaignActions campaign={row.original} /> },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Campaigns"
        description="WhatsApp template campaigns across all senders. Running campaigns refresh every 5 seconds."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isRefetching}><RefreshCw className={q.isRefetching ? "size-4 animate-spin" : "size-4"} /> Refresh</Button>
            {canWrite ? <Button size="sm" asChild><Link href="/campaigns/new"><Plus className="size-4" /> New campaign</Link></Button> : null}
          </>
        }
      />
      <RecentSenders />
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={rows}
        isLoading={q.isPending}
        pageInfo={pageInfo}
        onNext={() => q.fetchNextPage()}
        isFetchingMore={q.isFetchingNextPage}
        getRowId={(r) => r.id}
        onRowClick={(r) => router.push(`/campaigns/${r.id}`)}
        initialColumnVisibility={{ createdAt: false, completedAt: false }}
        toolbar={
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name" className="h-8 w-52 pl-8" aria-label="Search campaigns" />
            </div>
            <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
              <SelectTrigger className="w-36" size="sm" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All statuses</SelectItem>
                {CAMPAIGN_STATUSES.map((s) => <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={connectionId ?? ALL} onValueChange={(v) => setConnectionId(v === ALL ? null : v)}>
              <SelectTrigger className="w-44" size="sm" aria-label="Filter by connection"><SelectValue placeholder="All connections" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All connections</SelectItem>
                {(connections.data ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {connections.isError ? <ProblemError error={connections.error} compact title="Senders couldn't be loaded" /> : null}
          </>
        }
        emptyState={
          <EmptyState
            icon={Megaphone}
            title={status === ALL && !search ? "No campaigns yet" : "No campaigns match"}
            description="Create a campaign from a batch, a pasted list of numbers or fresh contacts."
            action={canWrite && status === ALL ? <Button asChild><Link href="/campaigns/new"><Plus className="size-4" /> New campaign</Link></Button> : undefined}
            className="border-0"
          />
        }
      />
    </div>
  );
}
