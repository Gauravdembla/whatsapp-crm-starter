"use client";

import { useState } from "react";
import { Ban, Hash, MoreHorizontal, OctagonX, TimerOff } from "lucide-react";
import { formatCount } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { WabaRow } from "../hooks";

/** the owner (7 Oct 2026): a spam strike means "strike" (never again) or "rest" (3 months, then 2 batches at most). */
export type WabaRuleAction = "never" | "batches" | "strike" | "rest";

interface Props {
  rows: WabaRow[];
  editable: boolean;
  onChange: (number: string, patch: Partial<Pick<WabaRow, "batches" | "use" | "note">>) => void;
  onRule: (row: WabaRow, action: WabaRuleAction) => void;
  onUntickAll: () => void;
}

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const day = (d: string | null) => (d ? new Date(`${d}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "—");
const ratingClass = (r: string | null) => r?.toUpperCase() === "GREEN" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-300"
  : r?.toUpperCase() === "RED" ? "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" : "bg-muted text-muted-foreground";

/** Suggested sending numbers, then spares; every other number in WABA Details on request. */
export function WabaRowsTable({ rows, editable, onChange, onRule, onUntickAll }: Props) {
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState("");
  const needle = query.replace(/\s/g, "").toLowerCase();
  // A search looks through every number, by number or BM.
  const shown = needle ? rows.filter((r) => r.number.includes(needle) || (r.bm ?? "").toLowerCase().includes(needle))
    : showAll ? rows : rows.filter((r) => r.use || r.spare || r.note);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a number or BM (e.g. 98100 or BM14)" aria-label="Find a WABA number or BM" className="h-8 w-72" />
        <Button size="sm" variant="outline" disabled={!editable || !rows.some((r) => r.use)} onClick={onUntickAll}>Untick all (pick them yourself)</Button>
      </div>
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">Use</TableHead>
              <TableHead>WABA number</TableHead>
              <TableHead>BM</TableHead>
              <TableHead>Rating · limit</TableHead>
              <TableHead>Last sent</TableHead>
              <TableHead className="text-right">Delivered / read</TableHead>
              <TableHead className="w-24 text-right">Batches</TableHead>
              <TableHead className="min-w-64">Why</TableHead>
              <TableHead className="min-w-44">Your note</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.number} className={r.use ? undefined : "opacity-60"}>
                <TableCell>
                  <Checkbox checked={r.use} disabled={!editable} aria-label={`Use ${r.number}`}
                    onCheckedChange={(on) => onChange(r.number, { use: on === true, batches: on === true && r.batches === 0 ? 3 : r.batches })} />
                </TableCell>
                <TableCell className="font-mono text-xs">{r.number}{r.spare ? <Badge variant="outline" className="ml-2">spare</Badge> : null}</TableCell>
                <TableCell className="text-xs">{r.bm ?? "—"}</TableCell>
                <TableCell className="text-xs">
                  <Badge variant="secondary" className={ratingClass(r.rating)}>{r.rating ?? "no rating"}</Badge> {r.limit ?? ""}
                  {r.ratingSource ? <span className="text-muted-foreground block">{r.ratingSource === "meta" ? "live from Meta" : r.ratingSource === "sheet" ? "from the sheet" : "at last send"}</span> : null}
                </TableCell>
                <TableCell className="text-xs">{day(r.lastUsed)}{r.daysUsed14 ? <span className="text-muted-foreground"> · {r.daysUsed14} day{r.daysUsed14 === 1 ? "" : "s"} in 2 weeks</span> : null}</TableCell>
                <TableCell className="text-right text-xs tabular-nums">{pct(r.delivered)} / {pct(r.read)}</TableCell>
                <TableCell className="text-right">
                  <Input type="number" min={0} max={20} value={r.batches} disabled={!editable} aria-label={`Batches for ${r.number}`} className="h-8 text-right tabular-nums"
                    onChange={(e) => { const n = Math.max(0, Math.min(20, Number(e.target.value) || 0)); onChange(r.number, { batches: n, use: n > 0 }); }} />
                </TableCell>
                <TableCell className="text-xs">{r.reason}</TableCell>
                <TableCell>
                  <Input value={r.note ?? ""} disabled={!editable} placeholder="Why you changed it" aria-label={`Note for ${r.number}`} className="h-8 text-xs"
                    onChange={(e) => onChange(r.number, { note: e.target.value || null })} />
                </TableCell>
                <TableCell>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-8" aria-label={`Rules for ${r.number}`}><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuLabel className="text-muted-foreground text-xs">Spam strike</DropdownMenuLabel>
                      <DropdownMenuItem onSelect={() => onRule(r, "strike")}><OctagonX className="mr-2 size-4" />Don&apos;t use it ever again</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => onRule(r, "rest")}><TimerOff className="mr-2 size-4" />Rest 3 months, then 2 batches at most</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => onRule(r, "never")}><Ban className="mr-2 size-4" />Never use this number</DropdownMenuItem>
                      <DropdownMenuItem disabled={!r.batches} onSelect={() => onRule(r, "batches")}><Hash className="mr-2 size-4" />Always {r.batches} batches on it</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {needle ? null : <Button variant="link" size="sm" className="px-0" onClick={() => setShowAll((v) => !v)}>
        {showAll ? "Show only the suggested numbers and spares" : `Show all ${formatCount(rows.length)} numbers`}
      </Button>}
    </div>
  );
}
