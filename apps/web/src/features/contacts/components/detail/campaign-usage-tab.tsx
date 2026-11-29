"use client";

import Link from "next/link";
import { Download } from "lucide-react";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { EmptyState } from "@/components/empty-state";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCampaignUsage } from "../../hooks";

const KIND: Record<string, string> = { whatsapp_export: "WhatsApp export", campaign_send: "Campaign send", dtmf_legacy: "Old voice (IVR) campaign" };

export function CampaignUsageTab({ contactId }: { contactId: string }) {
  const q = useCampaignUsage(contactId);
  if (q.isError) return <ProblemError error={q.error} />;
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  const { summary, rows } = q.data;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Used <span className="font-medium text-foreground tabular-nums">{formatCount(summary.count)}</span> time{summary.count === 1 ? "" : "s"}
        {summary.lastAt ? <>, last {formatRelative(summary.lastAt)}</> : null}
        {summary.batchLabel ? <> (batch {summary.batchLabel})</> : null}. Contacts never used are &ldquo;fresh&rdquo; and eligible for the next batch run.
      </p>
      {rows.length === 0 ? (
        <EmptyState icon={Download} title="Never used in a campaign" description="This contact is fresh — it will be picked up by the next batch export." />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead>Batch label</TableHead>
                <TableHead>Sent from (WABA)</TableHead>
                <TableHead>Campaign</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell title={formatDateTime(r.usedAt)}>{formatDateTime(r.usedAt)}</TableCell>
                  <TableCell>{KIND[r.kind] ?? r.kind}</TableCell>
                  <TableCell>{r.batchLabel ?? "—"}</TableCell>
                  <TableCell>
                    {r.wabaNumber ? (
                      <span className="space-y-0.5">
                        <span className="block font-mono text-xs">{r.wabaNumber}</span>
                        {r.wabaQualityRating || r.wabaMessagingLimit ? <span className="text-muted-foreground block text-xs">{[r.wabaQualityRating, r.wabaMessagingLimit ? `limit ${r.wabaMessagingLimit}` : null].filter(Boolean).join(" · ")} at send</span> : null}
                      </span>
                    ) : <span className="text-muted-foreground text-xs" title="No WhatsApp delivery recorded for this send (sender data is complete from 23 Sep 2026)">—</span>}
                  </TableCell>
                  <TableCell>
                    {r.campaignId ? (
                      <Link href={`/campaigns/${r.campaignId}`} className="underline">
                        Campaign
                      </Link>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
