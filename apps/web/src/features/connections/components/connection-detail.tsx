"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Megaphone } from "lucide-react";
import { useConnection } from "@/features/connections/hooks";
import type { ConnectionDto } from "@/features/connections/types";
import { useCampaignsList } from "@/features/campaigns/hooks";
import { useHasRole } from "@/components/auth/require-role";
import { TemplatesTable } from "@/features/templates/components/templates-table";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { CopyButton } from "@/components/copy-button";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { ConnectionSheet } from "./connection-sheet";
import { ConnectionActions } from "./connection-actions";
import { ProviderBadge, QualityBadge, tierLabel } from "./connection-badges";

function Field({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={mono ? "mt-0.5 font-mono text-xs" : "mt-0.5"}>{value ?? "—"}</dd>
    </div>
  );
}

function HealthCard({ c }: { c: ConnectionDto }) {
  return (
    <Card>
      <CardHeader><CardTitle>Health</CardTitle></CardHeader>
      <CardContent>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
          <Field label="Status" value={<StatusBadge status={c.status} kind="connection" />} />
          <Field label="Quality" value={<QualityBadge quality={c.qualityRating} />} />
          <Field label="Messaging tier" value={tierLabel(c.messagingTier)} />
          <Field label="Name status" value={c.nameStatus ? <span className="capitalize">{c.nameStatus.toLowerCase()}</span> : "—"} />
          <Field label="Last health check" value={<span title={formatDateTime(c.lastHealthAt)}>{formatRelative(c.lastHealthAt, "Never")}</span>} />
          <Field label="Templates synced" value={<span title={formatDateTime(c.templatesSyncedAt)}>{formatRelative(c.templatesSyncedAt, "Never")}</span>} />
          {c.pausedUntil ? <Field label="Paused until" value={formatDateTime(c.pausedUntil)} /> : null}
        </dl>
        {c.lastError ? (
          <div className="mt-4 flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p className="break-words">{c.lastError}</p>
          </div>
        ) : null}
        {c.templatesSyncError ? (
          <div className="mt-4 flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p className="break-words">
              {c.templatesSyncError} <span title={formatDateTime(c.templatesSyncFailedAt)}>({formatRelative(c.templatesSyncFailedAt, "")})</span>.
              The CRM tries again after a week. Once the token or the wa.team channel is fixed, press Sync templates.
            </p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function SettingsCard({ c, onEdit }: { c: ConnectionDto; onEdit: () => void }) {
  const isAdmin = useHasRole(["admin"]);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Settings</CardTitle>
        {isAdmin ? <Button variant="outline" size="sm" onClick={onEdit}>Edit</Button> : null}
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
          <Field label="Provider" value={<ProviderBadge provider={c.provider} />} />
          <Field label="Phone number ID" mono value={<span className="inline-flex items-center gap-1">{c.phoneNumberId}<CopyButton value={c.phoneNumberId} label="Copy phone number ID" /></span>} />
          <Field label="WhatsApp Business Account ID" mono value={c.wabaId} />
          {c.provider === "meta_cloud" ? <Field label="Graph version" mono value={c.graphVersion} /> : <Field label="API base URL" mono value={c.apiBaseUrl} />}
          <Field label="Access token" value={c.hasToken ? <span className="font-mono text-xs">••••{c.tokenLast4 ?? ""}</span> : "Not set"} />
          {c.provider === "wateam" ? <Field label="CRM API key" value={c.hasCrmApiKey ? "Set" : "Not set"} /> : null}
          <Field label="Sending speed" value={`${c.ratePerSec} msgs/sec, ${c.sendConcurrency} at once`} />
          <Field label="Daily limit" value={c.dailyLimit ? formatCount(c.dailyLimit) : "No limit"} />
          <Field label="Created" value={formatDateTime(c.createdAt)} />
        </dl>
      </CardContent>
    </Card>
  );
}

function RecentErrors({ connectionId }: { connectionId: string }) {
  const q = useCampaignsList({ connectionId, limit: 20 }, { poll: false });
  const rows = (q.data?.pages.flatMap((p) => p.data) ?? []).filter((c) => c.pauseReason || c.stats.failed > 0).slice(0, 8);
  return (
    <Card>
      <CardHeader><CardTitle>Recent problems</CardTitle></CardHeader>
      <CardContent>
        {q.isPending ? (
          <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
        ) : q.isError ? (
          <ProblemError error={q.error} compact />
        ) : rows.length === 0 ? (
          <EmptyState icon={Megaphone} title="No campaign failures" description="Campaigns on this sender with failures or pauses will show here." className="py-8" />
        ) : (
          <ul className="divide-y">
            {rows.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <Link href={`/campaigns/${c.id}`} className="block truncate text-sm font-medium hover:underline">{c.name}</Link>
                  <p className="truncate text-xs text-muted-foreground">
                    {c.pauseReason ? <span className="text-destructive">{c.pauseReason}</span> : `${formatCount(c.stats.failed)} failed of ${formatCount(c.stats.total)}`}
                    {" · "}{formatRelative(c.updatedAt)}
                  </p>
                </div>
                <StatusBadge status={c.status} kind="campaign" />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function ConnectionDetail({ id }: { id: string }) {
  const q = useConnection(id);
  const router = useRouter();
  const isAdmin = useHasRole(["admin"]);
  const [editOpen, setEditOpen] = useState(false);
  const c = q.data;

  if (q.isError) return <ProblemError error={q.error} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={c?.name ?? "Connection"}
        description={c ? `${c.displayPhone ?? c.phoneNumberId}${c.metaAppId ? "" : c.provider === "meta_cloud" ? " · no Meta app linked" : ""}` : undefined}
        meta={c ? <StatusBadge status={c.status} kind="connection" /> : <Skeleton className="h-5 w-16" />}
        actions={
          <>
            <Button variant="ghost" size="sm" asChild><Link href="/connections"><ArrowLeft className="size-4" /> All connections</Link></Button>
            {c && isAdmin ? <ConnectionActions connection={c} variant="bar" onEdit={() => setEditOpen(true)} afterDelete={() => router.push("/connections")} /> : null}
          </>
        }
      />
      {c ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <HealthCard c={c} />
          <SettingsCard c={c} onEdit={() => setEditOpen(true)} />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-48" /><Skeleton className="h-48" /></div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <h2 className="text-lg font-semibold">Templates</h2>
          <TemplatesTable connectionId={c ? c.id : null} />
        </div>
        <RecentErrors connectionId={id} />
      </div>
      {c ? <ConnectionSheet open={editOpen} onOpenChange={setEditOpen} connection={c} /> : null}
    </div>
  );
}
