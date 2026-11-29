"use client";

import { describeSendError } from "@/features/campaigns/send-errors";
import { cn } from "@/lib/utils";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { RECIPIENT_STATUSES } from "@aoe/shared";
import { Search, Users } from "lucide-react";
import { useRecipients } from "@/features/campaigns/hooks";
import type { RecipientDto, RecipientStatus } from "@/features/campaigns/types";
import { formatDateTime, formatTime } from "@/lib/format/date";
import { formatPhone } from "@/lib/format/phone";
import { DataTable } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState } from "@/components/empty-state";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

const ALL = "all";
const TABS: (RecipientStatus | typeof ALL)[] = [ALL, "queued", "sent", "delivered", "read", "failed", "skipped", "cancelled"];

interface RecipientsTableProps {
  campaignId: string;
  status?: RecipientStatus | typeof ALL;
  onStatusChange?: (s: RecipientStatus | typeof ALL) => void;
  errorCode?: number | null;
  onClearErrorCode?: () => void;
  poll?: boolean;
  /** Hide the status tabs (e.g. when a parent renders its own filters). */
  hideTabs?: boolean;
}

export function RecipientsTable({ campaignId, status: statusProp, onStatusChange, errorCode, onClearErrorCode, poll, hideTabs }: RecipientsTableProps) {
  const [internalStatus, setInternalStatus] = useState<RecipientStatus | typeof ALL>(ALL);
  const status = statusProp ?? internalStatus;
  const setStatus = onStatusChange ?? setInternalStatus;
  const [search, setSearch] = useState("");
  const q = useRecipients(
    campaignId,
    { ...(status !== ALL ? { status } : {}), ...(errorCode !== null && errorCode !== undefined ? { error_code: errorCode } : {}) },
    { poll },
  );
  const rows = useMemo(() => {
    const all = q.data?.pages.flatMap((p) => p.data) ?? [];
    const s = search.replace(/[^\d]/g, "");
    const text = search.trim().toLowerCase();
    if (!text) return all;
    return all.filter((r) => (s && r.phoneE164.replace(/[^\d]/g, "").includes(s)) || (r.name ?? "").toLowerCase().includes(text) || (r.email ?? "").toLowerCase().includes(text));
  }, [q.data, search]);
  const pageInfo = q.data?.pages.at(-1)?.pageInfo;

  const columns = useMemo<ColumnDef<RecipientDto, unknown>[]>(
    () => [
      {
        id: "phone", header: "Recipient", enableHiding: false,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="font-medium tabular-nums">{formatPhone(row.original.phoneE164)}</p>
            <p className="truncate text-xs text-muted-foreground">{row.original.name ?? row.original.email ?? "—"}</p>
          </div>
        ),
      },
      { id: "status", header: "Status", cell: ({ row }) => <StatusBadge status={row.original.status} kind="recipient" /> },
      {
        id: "error", header: "Why",
        size: 320,
        cell: ({ row }) => {
          const r = row.original;
          const why = describeSendError(r.errorCode, r.errorTitle, r.errorDetail);
          if (!why) return <span className="text-muted-foreground">—</span>;
          const raw = [r.errorCode, r.errorTitle, r.errorDetail].filter((x) => x !== null && x !== undefined).join(" · ");
          return <p className={cn("max-w-xs text-xs whitespace-normal", r.status === "failed" ? "text-destructive" : "text-muted-foreground")} title={raw}>{why}</p>;
        },
      },
      { id: "attempts", header: "Attempts", cell: ({ row }) => <span className="tabular-nums">{row.original.attempts}</span> },
      { id: "sentAt", header: "Sent", cell: ({ row }) => <span title={formatDateTime(row.original.sentAt)}>{row.original.sentAt ? formatTime(row.original.sentAt) : "—"}</span> },
      { id: "deliveredAt", header: "Delivered", cell: ({ row }) => <span title={formatDateTime(row.original.deliveredAt)}>{row.original.deliveredAt ? formatTime(row.original.deliveredAt) : "—"}</span> },
      { id: "readAt", header: "Read", cell: ({ row }) => <span title={formatDateTime(row.original.readAt)}>{row.original.readAt ? formatTime(row.original.readAt) : "—"}</span> },
      { id: "wamid", header: "Message ID", cell: ({ row }) => <span className="font-mono text-xs text-muted-foreground">{row.original.wamid ? `…${row.original.wamid.slice(-10)}` : "—"}</span> },
    ],
    [],
  );

  return (
    <div className="space-y-3">
      {!hideTabs ? (
        <Tabs value={status} onValueChange={(v) => setStatus(v as RecipientStatus | typeof ALL)}>
          <TabsList className="h-auto flex-wrap">
            {TABS.map((t) => <TabsTrigger key={t} value={t} className="capitalize">{t}</TabsTrigger>)}
          </TabsList>
        </Tabs>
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
        getRowId={(r) => String(r.id)}
        initialColumnVisibility={{ wamid: false, attempts: false }}
        toolbar={
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search loaded rows by phone or name" className="h-8 w-64 pl-8" aria-label="Search recipients" />
            </div>
            {errorCode !== null && errorCode !== undefined ? (
              <Badge variant="secondary" className="gap-1">
                Error {errorCode}
                {onClearErrorCode ? <button type="button" className="ml-1 rounded hover:text-destructive" onClick={onClearErrorCode} aria-label="Clear error filter">×</button> : null}
              </Badge>
            ) : null}
          </>
        }
        emptyState={<EmptyState icon={Users} title={status === ALL ? "No recipients yet" : `No ${status} recipients`} description="Recipients appear once the campaign builds its send list." className="border-0" />}
      />
      {RECIPIENT_STATUSES.length && search && pageInfo?.hasMore ? <p className="text-xs text-muted-foreground">Search filters the rows loaded so far; load more to widen it.</p> : null}
    </div>
  );
}
