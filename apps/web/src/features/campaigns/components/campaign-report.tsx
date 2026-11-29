"use client";

import { useState } from "react";
import { parseAsInteger, parseAsStringLiteral, useQueryState } from "nuqs";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { campaignsApi, downloadBlob } from "@/features/campaigns/api";
import { useCampaign, useCampaignErrors } from "@/features/campaigns/hooks";
import { ACTIVE_CAMPAIGN_STATUSES, type RecipientStatus } from "@/features/campaigns/types";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { BackLink } from "@/components/back-link";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/lib/format/date";
import { StatsTiles, pct, type StatKey } from "./stats-tiles";
import { describeSendError } from "../send-errors";
import { RecipientsTable } from "./recipients-table";
import { ResendFailedDialog } from "./resend-failed-dialog";

const tileParser = parseAsStringLiteral(["total", "sent", "delivered", "read", "failed"]).withDefault("total");
const TILE_STATUS: Record<StatKey, RecipientStatus | "all"> = { total: "all", sent: "sent", delivered: "delivered", read: "read", failed: "failed" };

function useCsvDownload(campaignId: string) {
  const [busy, setBusy] = useState<string | null>(null);
  const download = async (status?: RecipientStatus) => {
    setBusy(status ?? "all");
    try {
      const r = await campaignsApi.exportCsv(campaignId, status);
      if (r.kind === "file") downloadBlob(r.blob, r.filename);
      else toast.info("Large export queued", { description: "It will appear under Exports when ready.", action: { label: "Open exports", onClick: () => window.location.assign("/exports") } });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return { download, busy };
}

export function CampaignReport({ id }: { id: string }) {
  const q = useCampaign(id, { poll: true });
  const c = q.data;
  const live = Boolean(c && (ACTIVE_CAMPAIGN_STATUSES.includes(c.status) || c.status === "paused"));
  const errors = useCampaignErrors(id, { poll: live });
  const [tile, setTile] = useQueryState("tile", tileParser);
  const [errorCode, setErrorCode] = useQueryState("error", parseAsInteger);
  const { download, busy } = useCsvDownload(id);
  const status = TILE_STATUS[tile];

  if (q.isError) return <ProblemError error={q.error} />;

  return (
    <div className="space-y-6">
      <BackLink href={`/campaigns/${id}`}>Monitor</BackLink>
      <PageHeader
        title={c ? `${c.name} — report` : "Report"}
        description={c ? `${c.templateName ?? "No template"} · ${c.connectionName ?? "No connection"} · ${c.completedAt ? `completed ${formatDateTime(c.completedAt)}` : c.startedAt ? `started ${formatDateTime(c.startedAt)}` : "not started"}` : undefined}
        meta={c ? <StatusBadge status={c.status} kind="campaign" /> : <Skeleton className="h-5 w-16" />}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => download()} disabled={busy !== null}>{busy === "all" ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} All recipients CSV</Button>
            {c ? <ResendFailedDialog campaignId={c.id} campaignName={c.name} errors={errors.data ?? []} errorsState={errors.isPending ? "loading" : errors.isError ? errors.error : null} failedCount={c.stats.failed} disabled={live} /> : null}
          </>
        }
      />

      <StatsTiles
        stats={c?.stats}
        loading={!c}
        active={tile}
        onSelect={(k) => { void setTile(k); void setErrorCode(null); }}
        extra={(k) => (
          <Button
            variant="ghost" size="icon-xs" aria-label={`Download ${k} CSV`} disabled={busy !== null}
            onClick={(e) => { e.stopPropagation(); void download(k === "total" ? undefined : (k as RecipientStatus)); }}
          >
            {busy === (k === "total" ? "all" : k) ? <Loader2 className="size-3 animate-spin" /> : <Download className="size-3" />}
          </Button>
        )}
      />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Errors</h2>
        {errors.isPending ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20" />)}</div>
        ) : errors.isError ? (
          <ProblemError error={errors.error} compact />
        ) : (errors.data ?? []).length === 0 ? (
          // Saying "no failures" while the Failed tile above shows a count is a flat
          // contradiction — a missing breakdown is not the same as a clean run.
          <p className="text-sm text-muted-foreground">
            {c && c.stats.failed > 0
              ? `${formatCount(c.stats.failed)} recipients failed, but no error codes were recorded against them. Download the failed CSV to see the rows.`
              : "No failures recorded."}
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {(errors.data ?? []).map((e) => {
              const active = e.errorCode !== null && errorCode === e.errorCode;
              return (
                <button
                  key={`${e.errorCode}-${e.errorTitle}`} type="button" disabled={e.errorCode === null}
                  onClick={() => { void setTile("failed"); void setErrorCode(active ? null : e.errorCode); }}
                  className={cn("rounded-xl text-left focus-visible:outline-2 focus-visible:outline-ring", e.errorCode === null && "cursor-default")}
                  aria-pressed={active}
                >
                  <Card className={cn("h-full gap-0 py-0 transition-colors hover:bg-accent/40", active && "ring-2 ring-ring")}>
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-mono text-xs text-muted-foreground" title="WhatsApp's error code">{e.errorCode !== null ? `Code ${e.errorCode}` : "—"}</p>
                        <p className="text-lg font-semibold tabular-nums text-red-700 dark:text-red-300">{formatCount(e.count)}</p>
                      </div>
                      <p className="mt-1 line-clamp-3 text-sm font-medium" title={[e.errorTitle, e.sample].filter(Boolean).join(" · ")}>{describeSendError(e.errorCode, e.errorTitle, e.sample) ?? "No reason recorded"}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{pct(e.count, c?.stats.failed ?? 0)} of failures</p>
                    </CardContent>
                  </Card>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Recipients{status !== "all" ? ` · ${status}` : ""}</h2>
        <RecipientsTable
          campaignId={id}
          status={status}
          onStatusChange={(s) => { void setTile(s === "all" ? "total" : (["sent", "delivered", "read", "failed"].includes(s) ? (s as StatKey) : "total")); if (s !== "failed") void setErrorCode(null); }}
          errorCode={errorCode}
          onClearErrorCode={() => setErrorCode(null)}
          poll={live}
        />
      </section>
    </div>
  );
}
