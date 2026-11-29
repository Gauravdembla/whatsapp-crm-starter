"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import type { ColumnDef } from "@tanstack/react-table";
import { Lock, Plus, Tags, Video } from "lucide-react";
import type { WebinarDto } from "@/lib/api/dto";
import { formatDateTime } from "@/lib/format/date";
import { formatCountdown } from "@/lib/format/ist";
import { useWebinars } from "@/features/webinars/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { useNow } from "@/hooks/use-now";
import { PageHeader } from "@/components/page-header";
import { DataTable } from "@/components/data-table";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CurrentWebinarCard } from "./current-webinar-card";
import { WebinarActions } from "./webinar-actions";
import { WebinarFormSheet } from "./webinar-form-sheet";

const TABS = ["current", "future", "past"] as const;
const tabParser = parseAsStringLiteral(TABS).withDefault("current");

function TagCell({ w }: { w: WebinarDto }) {
  if (!w.tag) return <span className="text-muted-foreground">—</span>;
  return (
    <Badge variant="secondary" className="gap-1 font-mono">
      {w.tagLocked ? <Lock className="size-3" aria-label="Locked" /> : null}
      {w.tag}
    </Badge>
  );
}

export function WebinarsPage() {
  const [tab, setTab] = useQueryState("tab", tabParser);
  const q = useWebinars();
  const canWrite = useHasRole(["admin", "manager"]);
  const now = useNow(30_000);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<WebinarDto | null>(null);

  const all = useMemo(() => q.data ?? [], [q.data]);
  const byId = useMemo(() => new Map(all.map((w) => [w.id, w])), [all]);
  const current = useMemo(() => all.filter((w) => w.role === "current"), [all]);
  const future = useMemo(() => all.filter((w) => w.role === "future"), [all]);
  const past = useMemo(() => [...all.filter((w) => w.role === "past")].sort((a, b) => String(b.startsAt ?? "").localeCompare(String(a.startsAt ?? ""))), [all]);

  const openEdit = (w: WebinarDto) => {
    setEditing(w);
    setSheetOpen(true);
  };
  const openCreate = () => {
    setEditing(null);
    setSheetOpen(true);
  };

  const columns = useMemo<ColumnDef<WebinarDto, unknown>[]>(
    () => [
      { id: "programCode", header: "Program", enableHiding: false, cell: ({ row }) => <Badge variant="outline" className="font-mono">{row.original.programCode}</Badge> },
      { id: "programName", header: "Name", enableHiding: false, cell: ({ row }) => <span className="font-medium">{row.original.programName ?? <span className="text-muted-foreground">Untitled</span>}</span> },
      { id: "startsAt", header: "Starts at", cell: ({ row }) => formatDateTime(row.original.startsAt) },
      { id: "labels", header: "Day / date / time", cell: ({ row }) => (row.original.dayLabel ? <span className="text-xs">{row.original.dayLabel} · {row.original.dateLabel} · {row.original.timeLabel}</span> : "—") },
      { id: "tag", header: "Tag", cell: ({ row }) => <TagCell w={row.original} /> },
      {
        id: "transitionAt",
        header: "Transition at",
        cell: ({ row }) =>
          row.original.transitionAt ? (
            <span title={formatDateTime(row.original.transitionAt)}>
              {formatDateTime(row.original.transitionAt)} <span className="text-xs text-muted-foreground">({formatCountdown(row.original.transitionAt, now)})</span>
            </span>
          ) : (
            "—"
          ),
      },
      {
        id: "successor",
        header: "Successor",
        cell: ({ row }) => {
          const s = row.original.successorId ? byId.get(row.original.successorId) : undefined;
          return s ? `${s.programCode} · ${s.programName ?? "Untitled"}` : row.original.successorId ? row.original.successorId.slice(0, 8) : "—";
        },
      },
      { id: "eventType", header: "Type", cell: ({ row }) => row.original.eventType ?? "—" },
      { id: "webinarId", header: "Webinar ID", cell: ({ row }) => <span className="font-mono text-xs">{row.original.webinarId ?? "—"}</span> },
      ...(canWrite ? [{ id: "actions", header: "", enableHiding: false, size: 48, cell: ({ row }) => <WebinarActions webinar={row.original} onEdit={openEdit} /> } satisfies ColumnDef<WebinarDto, unknown>] : []),
    ],
    [byId, canWrite, now],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Webinars"
        description="One current webinar per program code tags incoming leads; future webinars take over at their transition time."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href="/webinars/tag-rules">
                <Tags className="size-4" /> Tag rules
              </Link>
            </Button>
            {canWrite ? (
              <Button size="sm" onClick={openCreate}>
                <Plus className="size-4" /> New webinar
              </Button>
            ) : null}
          </>
        }
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as (typeof TABS)[number])}>
        <TabsList>
          <TabsTrigger value="current">Current{current.length ? ` (${current.length})` : ""}</TabsTrigger>
          <TabsTrigger value="future">Future{future.length ? ` (${future.length})` : ""}</TabsTrigger>
          <TabsTrigger value="past">Past{past.length ? ` (${past.length})` : ""}</TabsTrigger>
        </TabsList>

        <TabsContent value="current" className="mt-4">
          {q.isPending ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <Skeleton className="h-72 w-full" />
              <Skeleton className="h-72 w-full" />
            </div>
          ) : q.isError ? (
            <ProblemError error={q.error} title="Couldn't load webinars" />
          ) : current.length ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {current.map((w) => (
                <CurrentWebinarCard key={w.id} webinar={w} successor={w.successorId ? byId.get(w.successorId) : undefined} onEdit={openEdit} />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={Video}
              title="No current webinar"
              description="Create a webinar as current, or promote a future one. Until then, connected tools such as n8n and Flowmattic get no current webinar."
              action={canWrite ? <Button onClick={openCreate}><Plus className="size-4" /> New webinar</Button> : undefined}
            />
          )}
        </TabsContent>

        <TabsContent value="future" className="mt-4">
          <DataTable
            columns={columns}
            data={future}
            isLoading={q.isPending}
            error={q.error}
            onRetry={() => void q.refetch()}
            getRowId={(w) => w.id}
            onRowClick={canWrite ? openEdit : undefined}
            initialColumnVisibility={{ eventType: false, webinarId: false }}
            emptyState={<EmptyState icon={Video} title="No future webinars" description="Future webinars become current at their transition time when set as a successor." className="border-0" />}
          />
        </TabsContent>

        <TabsContent value="past" className="mt-4">
          <DataTable
            columns={columns.filter((c) => c.id !== "actions" && c.id !== "transitionAt" && c.id !== "successor")}
            data={past}
            isLoading={q.isPending}
            error={q.error}
            onRetry={() => void q.refetch()}
            getRowId={(w) => w.id}
            initialColumnVisibility={{ eventType: false, webinarId: false }}
            emptyState={<EmptyState icon={Video} title="No past webinars" description="Retired and transitioned webinars are kept here for reference." className="border-0" />}
          />
        </TabsContent>
      </Tabs>

      <WebinarFormSheet open={sheetOpen} onOpenChange={setSheetOpen} webinar={editing} />
    </div>
  );
}
