"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { parseAsString, parseAsStringLiteral, useQueryState } from "nuqs";
import type { ColumnDef } from "@tanstack/react-table";
import { PROVIDERS } from "@aoe/shared";
import { Cable, Plus, Search, X } from "lucide-react";
import type { ConnectionDto, ConnectionsQuery, Provider } from "@/features/connections/types";
import { PROVIDER_LABEL } from "@/features/connections/constants";
import { useConnections } from "@/features/connections/hooks";
import { useDebounced } from "@/hooks/use-debounced";
import { useHasRole } from "@/components/auth/require-role";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConnectionSheet } from "./connection-sheet";
import { ConnectionActions } from "./connection-actions";
import { ProviderBadge, QualityBadge, tierLabel } from "./connection-badges";

const ALL = "all";
/** `?provider=` scopes the page to one sender family; the sidebar links here so "New" is one click. */
const providerParser = parseAsStringLiteral([ALL, ...PROVIDERS]).withDefault(ALL);
/** The list runs to a few hundred senders, so the table scrolls under a sticky header instead of growing the page. */
const TABLE_MAX_HEIGHT = "min(70vh, 44rem)";

export function ConnectionsPage() {
  const router = useRouter();
  const isAdmin = useHasRole(["admin"]);
  const [provider] = useQueryState("provider", providerParser);
  const [search, setSearch] = useQueryState("q", parseAsString.withDefault("").withOptions({ history: "replace", clearOnDefault: true }));
  const debouncedSearch = useDebounced(search, 300);
  const scoped = provider === ALL ? undefined : (provider as Provider);
  const query = useMemo<ConnectionsQuery>(() => {
    const term = debouncedSearch.trim();
    return { ...(scoped ? { provider: scoped } : {}), ...(term ? { q: term } : {}) };
  }, [scoped, debouncedSearch]);
  const q = useConnections(query);
  const searching = query.q !== undefined;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<ConnectionDto | null>(null);

  const openEdit = (c: ConnectionDto) => { setEditing(c); setSheetOpen(true); };
  const openNew = () => { setEditing(null); setSheetOpen(true); };

  const columns = useMemo<ColumnDef<ConnectionDto, unknown>[]>(
    () => [
      {
        id: "name", header: "Name", enableHiding: false,
        cell: ({ row }) => (
          <div className="min-w-0">
            <Link href={`/connections/${row.original.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{row.original.name}</Link>
            <p className="truncate font-mono text-xs text-muted-foreground">{row.original.phoneNumberId}</p>
          </div>
        ),
      },
      { id: "provider", header: "Provider", cell: ({ row }) => <ProviderBadge provider={row.original.provider} /> },
      { id: "phone", header: "Phone", cell: ({ row }) => row.original.displayPhone ?? <span className="text-muted-foreground">—</span> },
      {
        id: "status", header: "Status",
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <StatusBadge status={row.original.status} kind="connection" />
            {row.original.pausedUntil ? <span className="text-xs text-muted-foreground">until {formatDateTime(row.original.pausedUntil)}</span> : null}
          </div>
        ),
      },
      { id: "quality", header: "Quality", cell: ({ row }) => <QualityBadge quality={row.original.qualityRating} /> },
      { id: "tier", header: "Tier", cell: ({ row }) => tierLabel(row.original.messagingTier) },
      { id: "rate", header: "Rate/s", cell: ({ row }) => <span className="tabular-nums">{row.original.ratePerSec} × {row.original.sendConcurrency}</span> },
      {
        id: "templates", header: "Templates synced",
        cell: ({ row }) => row.original.templatesSyncError
          ? <span className="text-destructive text-xs" title={row.original.templatesSyncError}>Failed {formatRelative(row.original.templatesSyncFailedAt, "")}</span>
          : <span title={formatDateTime(row.original.templatesSyncedAt)}>{formatRelative(row.original.templatesSyncedAt, "Never")}</span>,
      },
      {
        id: "lastError", header: "Last error",
        cell: ({ row }) => row.original.lastError ? <span className="line-clamp-1 max-w-64 text-xs text-destructive" title={row.original.lastError}>{row.original.lastError}</span> : <span className="text-muted-foreground">—</span>,
      },
      ...(isAdmin ? [{ id: "actions", header: "", enableHiding: false, size: 48, cell: ({ row }) => <ConnectionActions connection={row.original} onEdit={openEdit} /> } satisfies ColumnDef<ConnectionDto, unknown>] : []),
    ],
    [isAdmin],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={scoped ? `${PROVIDER_LABEL[scoped]} connections` : "Connections"}
        description={
          scoped
            ? `${PROVIDER_LABEL[scoped]} sender numbers, their health, limits and cached templates.`
            : "WhatsApp sender numbers, their health, limits and cached templates."
        }
        actions={isAdmin ? <Button onClick={openNew}><Plus className="size-4" /> New connection</Button> : null}
      />
      {q.isError ? <ProblemError error={q.error} /> : null}
      <DataTable
        columns={columns}
        data={q.data ?? []}
        isLoading={q.isPending}
        getRowId={(c) => c.id}
        onRowClick={(c) => router.push(`/connections/${c.id}`)}
        initialColumnVisibility={{ lastError: false }}
        maxHeight={TABLE_MAX_HEIGHT}
        toolbar={
          <div className="relative min-w-56 flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              value={search}
              onChange={(e) => void setSearch(e.target.value)}
              placeholder="Search name, phone number id or WABA id"
              className="pl-8"
              aria-label="Search connections"
            />
            {search ? (
              <button type="button" aria-label="Clear search" className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => void setSearch("")}>
                <X className="size-4" />
              </button>
            ) : null}
          </div>
        }
        emptyState={
          searching ? (
            <EmptyState
              icon={Search}
              title="No connections match"
              description="Try a different name, phone number id or WhatsApp Business Account id."
              className="border-0"
              action={<Button variant="outline" size="sm" onClick={() => void setSearch("")}>Clear search</Button>}
            />
          ) : (
            <EmptyState
              icon={Cable}
              title={scoped ? `No ${PROVIDER_LABEL[scoped]} connections yet` : "No connections yet"}
              description={scoped ? `Add a ${PROVIDER_LABEL[scoped]} sender to start sending campaigns.` : "Add a Wa Cloud or Wa Team sender to start sending campaigns."}
              action={isAdmin ? <Button onClick={openNew}><Plus className="size-4" /> New connection</Button> : undefined}
              className="border-0"
            />
          )
        }
      />
      <ConnectionSheet open={sheetOpen} onOpenChange={setSheetOpen} connection={editing} defaultProvider={scoped} />
    </div>
  );
}
