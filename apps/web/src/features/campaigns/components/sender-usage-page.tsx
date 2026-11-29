"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import type { ColumnDef } from "@tanstack/react-table";
import { PROVIDERS } from "@aoe/shared";
import { ArrowDown, ArrowUp, ChevronsUpDown, Radio, RefreshCw, Search } from "lucide-react";
import { useConnectionUsage } from "@/features/connections/hooks";
import type { ConnectionUsageDto } from "@/features/connections/types";
import { PROVIDER_LABEL } from "@/features/connections/constants";
import { ProviderBadge } from "@/features/connections/components/connection-badges";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";
import { formatCount } from "@/components/stat-tile";
import { formatDateTime, formatRelativeFloor } from "@/lib/format/date";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const ALL = "all";
const providerParser = parseAsStringLiteral([ALL, ...PROVIDERS]).withDefault(ALL);

type SortKey = "name" | "provider" | "status" | "campaignCount" | "messagesSent" | "messagesFailed" | "restDays";
interface Sort {
  key: SortKey;
  dir: "asc" | "desc";
}
/** Least-recently-used first: that is the number to reach for next. */
const DEFAULT_SORT: Sort = { key: "restDays", dir: "desc" };

/** Never-used numbers rest forever, so they sort as the most rested. */
const restDays = (r: ConnectionUsageDto) => r.daysSinceLastUse ?? Number.POSITIVE_INFINITY;

const VALUE: Record<SortKey, (r: ConnectionUsageDto) => number | string> = {
  name: (r) => r.name.toLowerCase(),
  provider: (r) => PROVIDER_LABEL[r.provider],
  status: (r) => r.status,
  campaignCount: (r) => r.campaignCount,
  messagesSent: (r) => r.messagesSent,
  messagesFailed: (r) => r.messagesFailed,
  restDays: (r) => restDays(r),
};

function compare(a: ConnectionUsageDto, b: ConnectionUsageDto, sort: Sort) {
  const x = VALUE[sort.key](a);
  const y = VALUE[sort.key](b);
  const d = typeof x === "string" && typeof y === "string" ? x.localeCompare(y) : Number(x) - Number(y);
  return sort.dir === "asc" ? d : -d;
}

const ASC_FIRST: ReadonlySet<SortKey> = new Set<SortKey>(["name", "provider", "status"]);

function SortHeader({ label, dir, onClick }: { label: string; dir: Sort["dir"] | null; onClick: () => void }) {
  const Icon = dir === null ? ChevronsUpDown : dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button type="button" onClick={onClick} className="-mx-2 inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-accent" aria-label={`Sort by ${label}`}>
      {label}
      <Icon className={cn("size-3.5", dir === null ? "opacity-40" : "opacity-100")} aria-hidden />
    </button>
  );
}

/** Red inside a day, amber for the first few days, plain once the number has rested. */
function RestDays({ days }: { days: number | null }) {
  if (days === null) return <span className="text-muted-foreground">Never used</span>;
  const tone = days < 1 ? "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" : days < 3 ? "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300" : "text-muted-foreground";
  return (
    <span className={cn("inline-block rounded px-1.5 py-0.5 text-xs font-medium tabular-nums", tone)}>
      {days < 1 ? "Today" : days === 1 ? "1 day" : `${days} days`}
    </span>
  );
}

export function SenderUsagePage() {
  const q = useConnectionUsage();
  const [provider, setProvider] = useQueryState("provider", providerParser);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (q.data ?? [])
      .filter((r) => (provider === ALL || r.provider === provider) && (!needle || r.name.toLowerCase().includes(needle) || (r.lastCampaignName ?? "").toLowerCase().includes(needle)))
      .slice()
      .sort((a, b) => compare(a, b, sort) || a.name.localeCompare(b.name));
  }, [q.data, provider, search, sort]);

  const toggle = useCallback(
    (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: ASC_FIRST.has(key) ? "asc" : "desc" })),
    [],
  );
  const sortable = useCallback(
    (key: SortKey, label: string) => <SortHeader label={label} dir={sort.key === key ? sort.dir : null} onClick={() => toggle(key)} />,
    [sort, toggle],
  );

  const columns = useMemo<ColumnDef<ConnectionUsageDto, unknown>[]>(
    () => [
      {
        id: "name", header: () => sortable("name", "Sender"), enableHiding: false,
        cell: ({ row }) => (
          <Link href={`/connections/${row.original.connectionId}`} className="font-medium hover:underline">{row.original.name}</Link>
        ),
      },
      { id: "provider", header: () => sortable("provider", "Provider"), cell: ({ row }) => <ProviderBadge provider={row.original.provider} /> },
      { id: "status", header: () => sortable("status", "Status"), cell: ({ row }) => <StatusBadge status={row.original.status} kind="connection" /> },
      { id: "campaignCount", header: () => sortable("campaignCount", "Campaigns run"), cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.campaignCount)}</span> },
      { id: "messagesSent", header: () => sortable("messagesSent", "Messages sent"), cell: ({ row }) => <span className="tabular-nums">{formatCount(row.original.messagesSent)}</span> },
      {
        id: "messagesFailed", header: () => sortable("messagesFailed", "Failed"),
        cell: ({ row }) => <span className={cn("tabular-nums", row.original.messagesFailed ? "text-destructive" : "text-muted-foreground")}>{formatCount(row.original.messagesFailed)}</span>,
      },
      {
        id: "lastUsed", header: "Last used",
        cell: ({ row }) => row.original.lastUsedAt
          ? (
            <span title={formatDateTime(row.original.lastUsedAt)}>
              {formatRelativeFloor(row.original.lastUsedAt)}
              {row.original.lastCampaignId
                ? <Link href={`/campaigns/${row.original.lastCampaignId}`} className="block max-w-48 truncate text-xs text-muted-foreground hover:underline">{row.original.lastCampaignName}</Link>
                : null}
            </span>
          )
          : <span className="text-muted-foreground">—</span>,
      },
      { id: "restDays", header: () => sortable("restDays", "Rest days"), cell: ({ row }) => <RestDays days={row.original.daysSinceLastUse} /> },
    ],
    [sortable],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sender usage"
        description="Which number ran which campaign, and how long it has rested. Counts cover the last 90 days; pick a well-rested number to avoid burning one."
        actions={<Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isRefetching}><RefreshCw className={q.isRefetching ? "size-4 animate-spin" : "size-4"} /> Refresh</Button>}
      />
      <DataTable
        error={q.error}
        onRetry={() => void q.refetch()}
        columns={columns}
        data={rows}
        isLoading={q.isPending}
        getRowId={(r) => r.connectionId}
        toolbar={
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search senders" className="h-8 w-52 pl-8" aria-label="Search senders" />
            </div>
            <Select value={provider} onValueChange={(v) => setProvider(v === ALL ? null : (v as typeof provider))}>
              <SelectTrigger className="w-40" size="sm" aria-label="Filter by provider"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All providers</SelectItem>
                {PROVIDERS.map((p) => <SelectItem key={p} value={p}>{PROVIDER_LABEL[p]}</SelectItem>)}
              </SelectContent>
            </Select>
          </>
        }
        emptyState={<EmptyState icon={Radio} title="No senders match" description="Add a connection, or clear the provider filter." className="border-0" />}
      />
    </div>
  );
}
