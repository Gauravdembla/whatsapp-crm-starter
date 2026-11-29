"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import { api, unwrap } from "@/lib/api/client";
import { formatDateTime, formatRelative } from "@/lib/format/date";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface Props {
  source: { id: string; label: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Starts the sync of the ticked tabs; the card shows its progress. */
  onSync: (tabs: string[]) => Promise<unknown>;
}

/**
 * The date tabs of a campaign-dates sheet, newest first. Tabs never synced start ticked; only the
 * ticked ones are read, so a sheet with twenty dates does not re-read all twenty.
 */
export function SyncDatesDialog({ source, open, onOpenChange, onSync }: Props) {
  const tabs = useQuery({
    queryKey: ["sheet-sync", "tabs", source.id],
    queryFn: () => unwrap(api.GET("/v1/sheet-sync/sources/{id}/tabs", { params: { path: { id: source.id } } })),
    enabled: open,
    staleTime: 0,
  });
  const list = useMemo(() => tabs.data?.tabs ?? [], [tabs.data]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (open && tabs.data) setPicked(new Set(tabs.data.tabs.filter((t) => !t.syncedAt).map((t) => t.name)));
  }, [open, tabs.data]);

  const toggle = (name: string, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(name); else n.delete(name); return n; });
  const start = async () => {
    setStarting(true);
    try { await onSync([...picked]); onOpenChange(false); } catch { /* the card shows the error */ } finally { setStarting(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!starting) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Sync dates from {source.label}</DialogTitle>
          <DialogDescription>
            Tick the dates to bring in. Each person in a date tab is recorded as sent at that tab&apos;s date and time
            (a tab named 02/10/2026 11:00 counts as the 11 AM send). Syncing a date twice changes nothing.
          </DialogDescription>
        </DialogHeader>
        {tabs.isError ? <ProblemError error={tabs.error} title="Couldn't read the sheet's tabs" compact /> : null}
        {tabs.isPending ? <p className="text-muted-foreground flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" aria-hidden />Reading the sheet&apos;s tabs…</p> : null}
        {tabs.data && !list.length ? <p className="text-muted-foreground text-sm">This sheet has no tab named like a date (02-10-2026 or 02/10/2026 11:00).</p> : null}
        {list.length ? (
          <>
            <div className="flex flex-wrap gap-2 text-xs">
              <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(new Set(list.map((t) => t.name)))}>All</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(new Set(list.filter((t) => !t.syncedAt).map((t) => t.name)))}>Not synced yet</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(new Set())}>None</Button>
            </div>
            <div className="max-h-80 space-y-1 overflow-y-auto rounded-md border p-2">
              {list.map((t) => (
                <label key={t.name} className="hover:bg-accent/40 flex cursor-pointer items-center gap-3 rounded px-2 py-1.5 text-sm">
                  <Checkbox checked={picked.has(t.name)} onCheckedChange={(v) => toggle(t.name, v === true)} aria-label={t.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{t.name}</span>
                    <span className="text-muted-foreground block text-xs">sent {formatDateTime(t.sentAt)}</span>
                  </span>
                  <span className="text-muted-foreground text-xs whitespace-nowrap" title={t.syncedAt ? formatDateTime(t.syncedAt) : undefined}>
                    {t.syncedAt ? `synced ${formatRelative(t.syncedAt)}` : "not synced yet"}
                  </span>
                </label>
              ))}
            </div>
          </>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={starting}>Cancel</Button>
          <Button onClick={start} disabled={starting || picked.size === 0}>
            {starting ? <Loader2 className="mr-2 size-4 animate-spin" /> : <RefreshCw className="mr-2 size-4" />}
            Sync {picked.size} {picked.size === 1 ? "date" : "dates"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
