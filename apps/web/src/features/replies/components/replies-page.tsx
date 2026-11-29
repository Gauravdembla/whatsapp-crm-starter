"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { EyeOff, Loader2, MessageSquare, Search } from "lucide-react";
import type { ReplyGroupDto } from "@/lib/api/dto";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ProblemError } from "@/components/problem-error";
import { StatTile, formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Switch } from "@/components/ui/switch";
import { useCreateIgnoreRule, useReplies, useRepliesSummary } from "../hooks";
import { IgnoreRulesDialog } from "./ignore-rules-dialog";
import { OptOutReview, OptOutVerdict } from "./optout-review";
import { InterestSelect, InterestedReplies } from "./interest";
import type { RepliesFilter } from "../api";

const WINDOWS = [
  { value: "", label: "All time" },
  { value: "1", label: "Last 24 hours" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
] as const;

/** Rounded to the minute: a start time that moved on every render made a new query key each time, and the page refetched in a loop. */
const since = (days: string) => (days ? new Date(Math.floor((Date.now() - Number(days) * 86_400_000) / 60_000) * 60_000).toISOString() : undefined);

const KIND_LABEL: Record<string, string> = {
  text: "Text", image: "Photo", audio: "Audio", video: "Video", document: "Document", sticker: "Sticker", location: "Location",
  contacts: "Contact card", button: "Button tap", interactive: "Menu choice", reaction: "Reaction", unsupported: "Unsupported message",
};
const kindLabel = (t: string) => KIND_LABEL[t] ?? t;

/** A reply with no text is grouped by its kind instead — an image, a voice note. */
const labelOf = (r: ReplyGroupDto) => r.text ?? `(${kindLabel(r.type).toLowerCase()} with no text)`;

/** The contacts list reads its filter from `?f=`, the same compact JSON the filter builder writes. */
const contactsFilterHref = (text: string) =>
  `/contacts?f=${encodeURIComponent(JSON.stringify({ and: [{ field: "reply_text", op: "eq", value: text }] }))}`;

function Drilldown({ group, filter, onClose }: { group: ReplyGroupDto; filter: RepliesFilter; onClose: () => void }) {
  const { data, isPending, error, fetchNextPage, hasNextPage, isFetchingNextPage } = useReplies({ ...filter, text: group.text ?? "" }, group.text !== null);
  if (group.text === null) return null;
  const rows = data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm">
            Everyone who replied <span className="font-medium">“{group.text}”</span>
          </p>
          <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
        </div>
        {isPending ? <Skeleton className="h-32 w-full" /> : null}
        {error ? <ProblemError error={error} /> : null}
        {rows.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Contact</TableHead>
                <TableHead>Number</TableHead>
                <TableHead>When</TableHead>
                <TableHead>Reading</TableHead>
                <TableHead>Unsubscribe</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    {r.contactId ? (
                      <Link href={`/contacts/${r.contactId}`} className="underline">{r.contactName ?? "Unnamed contact"}</Link>
                    ) : (
                      <span className="text-muted-foreground">Not in the CRM</span>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{r.fromPhone}</TableCell>
                  <TableCell title={formatDateTime(r.receivedAt)}>{formatRelative(r.receivedAt)}</TableCell>
                  <TableCell><InterestSelect reply={r} /></TableCell>
                  <TableCell><OptOutVerdict reply={r} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
        {hasNextPage ? (
          <Button variant="outline" size="sm" onClick={() => void fetchNextPage()} disabled={isFetchingNextPage}>
            {isFetchingNextPage ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Load more
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** Every distinct reply with how often it came, so the noise is visible next to the signal. */
export function RepliesPage() {
  const [q, setQ] = useState("");
  const [days, setDays] = useState<string>("7");
  const [type, setType] = useState<string>("");
  const [open, setOpen] = useState<ReplyGroupDto | null>(null);
  const [showIgnored, setShowIgnored] = useState(false);
  const ignore = useCreateIgnoreRule();
  const from = useMemo(() => since(days), [days]);

  const filter: RepliesFilter = {
    ...(q.trim() ? { q: q.trim() } : {}), ...(from ? { from } : {}), ...(type ? { type } : {}),
    ...(showIgnored ? { includeIgnored: true } : {}),
  };
  const { data, isPending, error } = useRepliesSummary(filter);

  return (
    <div className="space-y-4">
      <PageHeader title="Replies" description="What contacts sent back on WhatsApp, grouped so you can see what is worth keeping." />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the replies…" aria-label="Search replies" className="pl-9" />
        </div>
        <SearchableSelect
          className="w-44"
          aria-label="Time window"
          options={WINDOWS.map((w) => ({ value: w.value, label: w.label }))}
          value={days}
          onChange={setDays}
        />
        <SearchableSelect
          className="w-44"
          aria-label="Reply kind"
          options={[{ value: "", label: "Every kind" }, ...(data?.byType ?? []).map((t) => ({ value: t.type, label: kindLabel(t.type), hint: formatCount(t.count) }))]}
          value={type}
          onChange={setType}
          placeholder="Every kind"
        />
        <IgnoreRulesDialog kinds={(data?.byType ?? []).map((t) => t.type)} />
      </div>

      <OptOutReview />
      <InterestedReplies from={from} />
      {error ? <ProblemError error={error} /> : null}
      {isPending ? <Skeleton className="h-64 w-full" /> : null}

      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile label="Replies" value={data.totals.replies} />
            <StatTile label="Distinct replies" value={data.totals.distinctReplies} />
            <StatTile label="Contacts who replied" value={data.totals.contacts} />
            <StatTile label="Opted out" value={data.totals.optOuts} />
          </div>

          {data.totals.ignored > 0 ? (
            <div className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
              <EyeOff className="text-muted-foreground size-4" aria-hidden />
              <span>{formatCount(data.totals.ignored)} {data.totals.ignored === 1 ? "reply is" : "replies are"} hidden by an ignore rule.</span>
              <Switch id="show-ignored" checked={showIgnored} onCheckedChange={setShowIgnored} className="ml-auto" aria-labelledby="show-ignored-label" />
              <label id="show-ignored-label" htmlFor="show-ignored" className="text-muted-foreground text-xs">Show them</label>
            </div>
          ) : null}

          {data.data.length === 0 ? (
            <EmptyState icon={MessageSquare} title="No replies yet" description="Replies appear here as soon as a contact answers a campaign." />
          ) : (
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Reply</TableHead>
                      <TableHead className="text-right">Times</TableHead>
                      <TableHead className="text-right">Contacts</TableHead>
                      <TableHead>Last seen</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.data.map((r) => (
                      <TableRow key={`${r.type}:${r.text ?? ""}`}>
                        <TableCell className="max-w-[28rem]">
                          <span className="block truncate" title={labelOf(r)}>{labelOf(r)}</span>
                          <span className="text-muted-foreground flex flex-wrap gap-2 text-xs">
                            <span>{kindLabel(r.type)}</span>
                            {r.optOuts > 0 ? <Badge variant="secondary" className="bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300">opts out</Badge> : null}
                            {r.unknownSenders > 0 ? <span>{formatCount(r.unknownSenders)} from numbers not in the CRM</span> : null}
                          </span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatCount(r.count)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatCount(r.contacts)}</TableCell>
                        <TableCell className="whitespace-nowrap" title={formatDateTime(r.lastAt)}>{formatRelative(r.lastAt)}</TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {r.text ? (
                            <>
                              <Button variant="ghost" size="sm" onClick={() => setOpen(open?.text === r.text ? null : r)}>Who</Button>
                              <Button variant="ghost" size="sm" asChild>
                                <Link href={contactsFilterHref(r.text)}>Filter contacts</Link>
                              </Button>
                            </>
                          ) : null}
                          {r.isIgnored ? (
                            <Badge variant="secondary" className="ml-1">ignored</Badge>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={ignore.isPending}
                              onClick={() => ignore.mutate(r.text ? { pattern: r.text, match: "exact" } : { type: r.type })}
                            >
                              Ignore
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {data.truncated ? (
                  <p className="text-muted-foreground border-t p-3 text-xs">Showing the 200 most frequent replies. Narrow the window or search to see the rest.</p>
                ) : null}
              </CardContent>
            </Card>
          )}

          {open ? <Drilldown group={open} filter={filter} onClose={() => setOpen(null)} /> : null}
        </>
      ) : null}
    </div>
  );
}
