"use client";

import Link from "next/link";
import { ArrowRight, Ban, ListChecks, Megaphone, Sparkles, Users } from "lucide-react";
import { useFreshCount, useLifecycleCounts, useSuppressedCount } from "@/features/contacts/hooks";
import { LIFECYCLE_LABEL } from "@/features/contacts/components/lifecycle-badge";
import { useActiveJobs, useRecentJobs } from "@/features/jobs/hooks";
import { firstLine, jobTypeLabel } from "@/features/jobs/labels";
import { useCampaignsList } from "@/features/campaigns/hooks";
import { PaymentsSummaryCard } from "@/features/payments/components/payments-summary";
import { displayName, useMe } from "@/features/auth/hooks";
import { PageHeader } from "@/components/page-header";
import { StatTile, formatCount } from "@/components/stat-tile";
import { StatusBadge } from "@/components/status-badge";
import { ProblemError } from "@/components/problem-error";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatRelative } from "@/lib/format/date";
import { isApiError } from "@/lib/api/problem";

export function OverviewDashboard() {
  const { data: me } = useMe();
  const fresh = useFreshCount();
  const counts = useLifecycleCounts();
  const suppressed = useSuppressedCount();
  const jobs = useRecentJobs(6);
  const active = useActiveJobs();
  const jobRows = jobs.data?.data ?? [];
  const jobsUnavailable = jobs.isError && isApiError(jobs.error, 404);
  const activeCampaigns = useCampaignsList({ status: "running", limit: 50 });
  const runningCampaigns = activeCampaigns.data?.pages.flatMap((p) => p.data) ?? [];
  const inFlight = runningCampaigns.reduce((n, c) => n + c.stats.queued + c.stats.sending, 0);
  const tileError = [fresh, counts, suppressed, activeCampaigns, active].find((q) => q.isError)?.error;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome back${me ? `, ${displayName(me).split(" ")[0]}` : ""}`}
        description="A quick read on contacts, campaigns and background work."
        actions={
          <Button size="sm" asChild>
            <Link href="/campaigns/new">
              <Megaphone className="size-4" /> New campaign
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Fresh contacts"
          icon={Sparkles}
          href="/contacts"
          loading={fresh.isPending}
          value={fresh.data ? formatCount(fresh.data.count, !fresh.data.countIsExact) : "—"}
          hint={fresh.data ? "Never exported to a campaign" : fresh.isError ? "Couldn't load — see below" : "Loading"}
        />
        <StatTile
          label="Total contacts"
          icon={Users}
          href="/contacts"
          loading={counts.isPending}
          value={counts.data ? formatCount(counts.data.total, !counts.data.totalIsExact) : "—"}
          hint={
            counts.data
              ? (["lead", "customer", "webinar_lead"] as const).map((l) => `${formatCount(counts.data.byLifecycle[l].count, !counts.data.byLifecycle[l].isExact)} ${LIFECYCLE_LABEL[l].toLowerCase()}s`).join(" · ")
              : counts.isError
                ? "Couldn't load — see below"
                : "Leads, customers and webinar leads"
          }
        />
        <StatTile
          label="Active campaigns"
          icon={Megaphone}
          href="/campaigns?status=running"
          loading={activeCampaigns.isPending}
          value={activeCampaigns.isError ? "—" : formatCount(runningCampaigns.length)}
          hint={activeCampaigns.isError ? "Couldn't load — see below" : runningCampaigns.length ? `${formatCount(inFlight)} messages still to send` : "Nothing sending right now"}
        />
        <StatTile
          label="Jobs in flight"
          icon={ListChecks}
          href="/jobs"
          loading={active.isPending}
          value={active.data ? `${formatCount(active.data.count)}${active.data.more ? "+" : ""}` : "—"}
          hint={active.isError ? "Couldn't load — see below" : "Queued or running right now"}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {(["lead", "customer", "webinar_lead"] as const).map((l) => (
          <StatTile
            key={l}
            label={`${LIFECYCLE_LABEL[l]}s`}
            icon={Users}
            href={`/contacts?lifecycle=${l}`}
            loading={counts.isPending}
            value={counts.data ? formatCount(counts.data.byLifecycle[l].count, !counts.data.byLifecycle[l].isExact) : "—"}
          />
        ))}
        <StatTile
          label="Suppressed"
          icon={Ban}
          href="/contacts/suppression"
          loading={suppressed.isPending}
          value={suppressed.data ? formatCount(suppressed.data.count, !suppressed.data.countIsExact) : "—"}
          hint={suppressed.isError ? "Couldn't load — see below" : "Do-not-contact list"}
        />
      </div>

      {tileError ? <ProblemError error={tileError} title="Some numbers above couldn't be loaded" /> : null}

      <PaymentsSummaryCard />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Recent jobs</CardTitle>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/jobs">
              View all <ArrowRight className="size-4" />
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          {jobs.isPending ? (
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : jobs.isError && !jobsUnavailable ? (
            <ProblemError error={jobs.error} />
          ) : jobRows.length === 0 ? (
            <EmptyState icon={ListChecks} title="No background jobs yet" description="Imports, bulk edits and exports show up here as they run." className="py-10" />
          ) : (
            <ul className="divide-y">
              {jobRows.map((j) => (
                <li key={j.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <Link href={`/jobs?job=${j.id}`} className="block truncate text-sm font-medium hover:underline">
                      {jobTypeLabel(j.type)}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {formatRelative(j.createdAt)}
                      {j.total ? ` · ${formatCount(j.processed)} / ${formatCount(j.total)}` : ""}
                    </p>
                    {j.status === "failed" && firstLine(j.error) ? <p className="truncate text-xs text-destructive">{firstLine(j.error)}</p> : null}
                  </div>
                  <StatusBadge status={j.status} kind="job" />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
