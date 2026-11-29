"use client";

import Link from "next/link";
import { useState } from "react";
import { Loader2, ThumbsUp } from "lucide-react";
import type { RepliesListResponse } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { ProblemError } from "@/components/problem-error";
import { formatCount } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useBackfillInterest, useReplies, useSetInterest } from "../hooks";
import type { ReplyInterest } from "../api";

type Reply = RepliesListResponse["data"][number];

export const INTEREST_LABEL: Record<ReplyInterest, string> = {
  interested: "Interested",
  not_interested: "Not interested",
  question: "Asked a question",
  other: "Other",
};

/** What the AI read into a typed reply, as a dropdown so a person can correct it on the spot. */
export function InterestSelect({ reply }: { reply: Reply }) {
  const set = useSetInterest();
  if (reply.interest === null) return <span className="text-muted-foreground text-xs">{reply.type === "text" && !reply.isOptOut ? "Not judged yet" : "—"}</span>;
  return (
    <Select value={reply.interest} onValueChange={(v) => set.mutate({ id: reply.id, interest: v as ReplyInterest })} disabled={set.isPending}>
      <SelectTrigger className={`h-8 w-40 text-xs ${reply.interest === "interested" ? "border-emerald-400 text-emerald-800 dark:text-emerald-300" : ""}`} aria-label="What this reply means" title={reply.interestReason ?? undefined}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(INTEREST_LABEL) as ReplyInterest[]).map((k) => <SelectItem key={k} value={k}>{INTEREST_LABEL[k]}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/**
 * The people who replied "yes, I want" in the chosen window. This is the list a "Replied yes" run
 * on the Batches page is made from, so it is shown here where staff can correct a wrong reading.
 */
export function InterestedReplies({ from }: { from: string | undefined }) {
  const { data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage } = useReplies({ interest: "interested", ...(from ? { from } : {}) }, true);
  const backfill = useBackfillInterest();
  const [showAll, setShowAll] = useState(false);
  const rows = data?.pages.flatMap((p) => p.data) ?? [];
  const more = data?.pages.at(-1)?.pageInfo.hasMore;
  return (
    <Card className="border-emerald-500/40">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="flex items-start gap-2 text-sm">
            <ThumbsUp className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
            <span>
              <strong>{formatCount(rows.length)}{more ? "+" : ""} {rows.length === 1 ? "person" : "people"} replied yes</strong> in this window.
              A run of just these people: Batches → New run → <em>People who replied yes</em>. Wrong reading? Change it in the list.
            </span>
          </p>
          <Button variant="outline" size="sm" onClick={() => backfill.mutate(30)} disabled={backfill.isPending} title="Replies from before this check existed have no reading yet; this sends the last 30 days to the AI">
            {backfill.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} Judge older replies
          </Button>
        </div>
        {error ? <ProblemError error={error} compact /> : null}
        {isPending ? <p className="text-muted-foreground text-sm">Loading…</p> : null}
        {rows.length ? (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reply</TableHead>
                  <TableHead>Contact</TableHead>
                  <TableHead>Reading</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(showAll ? rows : rows.slice(0, 10)).map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="max-w-[20rem] whitespace-normal">{r.text}</TableCell>
                    <TableCell>
                      {r.contactId ? <Link href={`/contacts/${r.contactId}`} className="underline">{r.contactName ?? "Unnamed contact"}</Link> : <span className="text-muted-foreground">Not in the CRM</span>}
                      <span className="text-muted-foreground block font-mono text-xs">{r.fromPhone}</span>
                    </TableCell>
                    <TableCell><InterestSelect reply={r} /></TableCell>
                    <TableCell title={formatDateTime(r.receivedAt)}>{formatRelative(r.receivedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {rows.length > 10 && !showAll ? <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>Show all {formatCount(rows.length)}{more ? "+" : ""}</Button> : null}
            {showAll && hasNextPage ? <Button variant="outline" size="sm" onClick={() => void fetchNextPage()} disabled={isFetchingNextPage}>Load more</Button> : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
