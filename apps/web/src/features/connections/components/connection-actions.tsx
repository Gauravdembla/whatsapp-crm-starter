"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, MoreHorizontal, Pause, Pencil, Play, RefreshCw, Stethoscope, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { useDeleteConnection, usePatchConnection, useSyncTemplates, useTestConnection } from "@/features/connections/hooks";
import type { ConnectionDto, ConnectionTestResult } from "@/features/connections/types";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

interface ConnectionActionsProps {
  connection: ConnectionDto;
  onEdit: (c: ConnectionDto) => void;
  /** Render as a button row (detail page) instead of a kebab menu. */
  variant?: "menu" | "bar";
  afterDelete?: () => void;
}

export function useConnectionActions(connection: ConnectionDto) {
  const test = useTestConnection();
  const sync = useSyncTemplates();
  const patch = usePatchConnection();
  const del = useDeleteConnection();
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  const run = (p: Promise<unknown>, ok: string) => p.then(() => toast.success(ok)).catch((e: unknown) => toast.error(errorMessage(e)));
  return {
    testResult, setTestResult,
    runTest: () => test.mutateAsync(connection.id).then(setTestResult).catch((e: unknown) => toast.error(errorMessage(e))),
    runSync: () => run(sync.mutateAsync(connection.id), "Template sync queued"),
    togglePause: () => run(patch.mutateAsync({ id: connection.id, body: { status: connection.status === "paused" ? "active" : "paused" } }), connection.status === "paused" ? "Connection resumed" : "Connection paused"),
    reactivate: () => run(patch.mutateAsync({ id: connection.id, body: { status: "active" } }), "Connection re-activated"),
    remove: () => del.mutateAsync(connection.id),
    testing: test.isPending, syncing: sync.isPending, patching: patch.isPending,
  };
}

export function ConnectionActions({ connection, onEdit, variant = "menu", afterDelete }: ConnectionActionsProps) {
  const a = useConnectionActions(connection);
  const router = useRouter();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const paused = connection.status === "paused";

  const doDelete = () => a.remove().then(() => { toast.success(`${connection.name} deleted`); afterDelete?.(); }).catch((e: unknown) => toast.error(errorMessage(e)));
  const dialogs = (
    <>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${connection.name}?`}
        description="The connection is removed from campaigns and its token discarded. Past campaign history stays intact."
        confirmLabel="Delete"
        destructive
        onConfirm={doDelete}
      />
      <TestResultDialog result={a.testResult} onClose={() => a.setTestResult(null)} />
    </>
  );

  if (variant === "bar") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={a.runTest} disabled={a.testing}>
          {a.testing ? <Loader2 className="size-4 animate-spin" /> : <Stethoscope className="size-4" />} Test
        </Button>
        <Button variant="outline" size="sm" onClick={a.runSync} disabled={a.syncing}>
          {a.syncing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Sync templates
        </Button>
        {connection.status === "error" ? (
          <Button variant="outline" size="sm" onClick={a.reactivate} disabled={a.patching}><Play className="size-4" /> Re-activate</Button>
        ) : (
          <Button variant="outline" size="sm" onClick={a.togglePause} disabled={a.patching}>
            {paused ? <Play className="size-4" /> : <Pause className="size-4" />} {paused ? "Resume" : "Pause"}
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => onEdit(connection)}><Pencil className="size-4" /> Edit</Button>
        <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" /> Delete</Button>
        {dialogs}
      </div>
    );
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${connection.name}`} onClick={(e) => e.stopPropagation()}>
            {a.testing || a.syncing ? <Loader2 className="size-4 animate-spin" /> : <MoreHorizontal className="size-4" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onClick={() => router.push(`/connections/${connection.id}`)}>Open</DropdownMenuItem>
          <DropdownMenuItem onClick={() => onEdit(connection)}><Pencil className="size-4" /> Edit</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={a.runTest}><Stethoscope className="size-4" /> Test connection</DropdownMenuItem>
          <DropdownMenuItem onClick={a.runSync}><RefreshCw className="size-4" /> Sync templates</DropdownMenuItem>
          {connection.status === "error" ? (
            <DropdownMenuItem onClick={a.reactivate}><Play className="size-4" /> Re-activate</DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={a.togglePause}>{paused ? <Play className="size-4" /> : <Pause className="size-4" />} {paused ? "Resume" : "Pause"}</DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" /> Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
    </>
  );
}

export function TestResultDialog({ result, onClose }: { result: ConnectionTestResult | null; onClose: () => void }) {
  const h = result?.health;
  return (
    <Dialog open={result !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {result?.ok ? <CheckCircle2 className="size-5 text-emerald-600" /> : <XCircle className="size-5 text-destructive" />}
            {result?.ok ? "Connection healthy" : "Connection test failed"}
          </DialogTitle>
          <DialogDescription>{result?.connection.name}</DialogDescription>
        </DialogHeader>
        {result?.ok && h ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <Row label="Phone" value={h.displayPhone} />
            <Row label="Verified name" value={h.verifiedName} />
            <Row label="Quality" value={h.qualityRating} />
            <Row label="Tier" value={h.messagingTier} />
            <Row label="Name status" value={h.nameStatus} />
          </dl>
        ) : result?.error ? (
          <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            <p className="font-medium">{result.error.code}: {result.error.title}</p>
            <p className="mt-1">{result.error.message}</p>
            {result.error.details ? <p className="mt-1 text-xs opacity-80">{result.error.details}</p> : null}
            <p className="mt-1 text-xs opacity-70">HTTP {result.error.httpStatus}</p>
          </div>
        ) : null}
        <DialogFooter>
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value }: { label: string; value?: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value ?? "—"}</dd>
    </>
  );
}
