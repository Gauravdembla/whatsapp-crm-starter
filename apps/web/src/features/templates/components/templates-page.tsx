"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { parseAsString, useQueryState } from "nuqs";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { queryKeys } from "@/lib/query-keys";
import { useConnections, useSyncTemplates } from "@/features/connections/hooks";
import { useFollowJob } from "@/features/jobs/use-follow-job";
import { useHasRole } from "@/components/auth/require-role";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatRelative } from "@/lib/format/date";
import { TemplatesTable } from "./templates-table";

export function TemplatesPage() {
  const connections = useConnections();
  const sync = useSyncTemplates();
  const isAdmin = useHasRole(["admin"]);
  const [connectionId, setConnectionId] = useQueryState("connection", parseAsString);
  const [status, setStatus] = useQueryState("status", parseAsString.withDefault("all"));
  const [search, setSearch] = useQueryState("q", parseAsString.withDefault("").withOptions({ history: "replace", clearOnDefault: true }));
  const list = useMemo(() => connections.data ?? [], [connections.data]);
  const current = list.find((c) => c.id === connectionId) ?? null;

  useEffect(() => {
    if (!connectionId && list.length) void setConnectionId(list[0]?.id ?? null);
  }, [connectionId, list, setConnectionId]);

  const qc = useQueryClient();
  const refreshTemplates = useCallback(() => {
    void qc.invalidateQueries({ queryKey: queryKeys.connections.all });
    void qc.invalidateQueries({ queryKey: queryKeys.templates.all });
  }, [qc]);
  const followSync = useFollowJob("Template sync", refreshTemplates);
  const runSync = () =>
    current &&
    sync
      .mutateAsync(current.id)
      .then((r) => {
        toast.info("Template sync started");
        followSync.follow(r.jobId);
      })
      .catch((e: unknown) => toast.error(errorMessage(e)));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Templates"
        description="Approved message templates cached from Meta, per sender number."
        meta={current?.templatesSyncedAt ? <span className="text-xs text-muted-foreground">synced {formatRelative(current.templatesSyncedAt)}</span> : null}
        actions={
          connections.isPending ? <Skeleton className="h-9 w-56" /> : (
            <Select value={connectionId ?? ""} onValueChange={(v) => setConnectionId(v)}>
              <SelectTrigger className="w-64" aria-label="Connection"><SelectValue placeholder="Choose a connection" /></SelectTrigger>
              <SelectContent>
                {list.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}{c.displayPhone ? ` · ${c.displayPhone}` : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          )
        }
      />
      {connections.isError ? <ProblemError error={connections.error} /> : null}
      <TemplatesTable
        connectionId={current?.id ?? null}
        status={status}
        onStatusChange={(s) => void setStatus(s)}
        search={search}
        onSearchChange={(s) => void setSearch(s)}
        toolbarExtra={
          isAdmin ? (
            <Button variant="outline" size="sm" onClick={runSync} disabled={!current || sync.isPending || followSync.following}>
              {sync.isPending || followSync.following ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Sync now
            </Button>
          ) : null
        }
      />
    </div>
  );
}
