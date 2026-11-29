"use client";

import { describeSendError } from "@/features/campaigns/send-errors";
import { Loader2, MessageSquare } from "lucide-react";
import type { ContactDetailDto, ContactMessageDto } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { EmptyState } from "@/components/empty-state";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useContactMessages } from "../../hooks";

const CHIPS = [
  { key: "sent", label: "Sent", tone: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300" },
  { key: "delivered", label: "Delivered", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" },
  { key: "read", label: "Read", tone: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300" },
  { key: "failed", label: "Failed", tone: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" },
] as const;

const STATUS_TONE: Record<string, string> = {
  sent: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  delivered: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  read: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300",
  failed: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  queued: "bg-muted text-muted-foreground",
  sending: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  received: "bg-indigo-100 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300",
};

const SENDER: Record<string, string> = { campaign: "This CRM", external: "Another sender", inbound: "The contact" };

/** What the message was, in one line: our campaign, the sender's own template, or neither. */
function MessageLabel({ m }: { m: ContactMessageDto }) {
  if (m.direction === "inbound") return <span className="italic">{m.text ?? "Replied"}</span>;
  if (m.campaignId) return <a href={`/campaigns/${m.campaignId}`} className="underline">{m.campaignName ?? "Campaign"}</a>;
  if (m.templateName) return <span className="font-mono text-xs">{m.templateName}</span>;
  return <span className="text-muted-foreground">—</span>;
}

function MessageList({ contactId }: { contactId: string }) {
  const { data, isPending, error, fetchNextPage, hasNextPage, isFetchingNextPage } = useContactMessages(contactId);
  if (isPending) return <Skeleton className="h-40 w-full" />;
  if (error) return <ProblemError error={error} />;
  const rows = data.pages.flatMap((p) => p.data);
  if (!rows.length) return null;
  return (
    <Card>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Message</TableHead>
              <TableHead>From</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((m) => (
              <TableRow key={m.id}>
                <TableCell className="whitespace-nowrap" title={formatDateTime(m.lastEventAt)}>{formatRelative(m.lastEventAt)}</TableCell>
                <TableCell>
                  <Badge variant="secondary" className={STATUS_TONE[m.status] ?? ""}>{m.status}</Badge>
                  {m.status === "failed" && (m.errorCode !== null || m.errorTitle) ? <p className="mt-1 max-w-xs text-xs whitespace-normal text-destructive">{describeSendError(m.errorCode, m.errorTitle, m.errorDetail)}</p> : null}
                </TableCell>
                <TableCell className="max-w-[22rem] truncate"><MessageLabel m={m} /></TableCell>
                <TableCell className="text-sm text-muted-foreground">{SENDER[m.source] ?? m.source}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {hasNextPage ? (
          <div className="border-t p-3 text-center">
            <Button variant="outline" size="sm" onClick={() => void fetchNextPage()} disabled={isFetchingNextPage}>
              {isFetchingNextPage ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Load more
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** Per-contact WhatsApp engagement: the running counters, then every message we know of. */
export function MessagesTab({ contact }: { contact: ContactDetailDto }) {
  const s = contact.messageStats;
  if (!s) {
    return (
      <div className="space-y-4">
        <EmptyState icon={MessageSquare} title="No messages yet" description="Delivery stats appear once this contact has been messaged, by this CRM or another sender." />
        <MessageList contactId={contact.id} />
      </div>
    );
  }
  const last: { label: string; at: string | null }[] = [
    { label: "Last sent", at: s.lastSentAt }, { label: "Last delivered", at: s.lastDeliveredAt }, { label: "Last read", at: s.lastReadAt },
    { label: "Last failed", at: s.lastFailedAt }, { label: "Last inbound", at: s.lastInboundAt },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {CHIPS.map((c) => (
          <span key={c.key} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ${c.tone}`}>
            {c.label} <span className="tabular-nums">{formatCount(s[c.key])}</span>
          </span>
        ))}
      </div>
      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {last.map((l) => (
            <div key={l.label}>
              <p className="text-xs text-muted-foreground">{l.label}</p>
              <p className="text-sm" title={formatDateTime(l.at)}>
                {l.at ? formatRelative(l.at) : "—"}
              </p>
            </div>
          ))}
          {s.lastCampaignId ? (
            <div>
              <p className="text-xs text-muted-foreground">Last campaign</p>
              <a href={`/campaigns/${s.lastCampaignId}`} className="text-sm underline">
                Open campaign
              </a>
            </div>
          ) : null}
        </CardContent>
      </Card>
      <MessageList contactId={contact.id} />
    </div>
  );
}
