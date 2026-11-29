"use client";

import Link from "next/link";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import { formatCount } from "@/components/stat-tile";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type { ColumnMeta } from "@/features/contacts/column-prefs";
import type { BulkTarget } from "../api";
import { useExportContacts, type TrackedBulkJob } from "../hooks";

/** Table column ids → export field names (`apps/api/src/modules/exports/schemas.ts#EXPORT_CORE_FIELDS`). */
const EXPORT_FIELD: Record<string, string> = {
  name: "name", phone: "phone", email: "email", lifecycle: "lifecycle", tags: "tags", waBatchLabel: "waBatchLabel",
  lastWaExportAt: "lastWaExportAt", waExportCount: "waExportCount", suppressed: "suppressed", createdAt: "createdAt", updatedAt: "updatedAt",
};
const EXTRA: ColumnMeta[] = [{ id: "id", label: "Contact ID" }, { id: "whatsapp", label: "WhatsApp" }, { id: "phoneLegacy", label: "Phone (12-digit)" }];
const toField = (id: string) => (id.startsWith("cf.") ? id : (EXPORT_FIELD[id] ?? id));

interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: BulkTarget;
  count: number | null;
  countIsExact: boolean;
  columns: ColumnMeta[];
  visible: string[];
  onStarted?: (job: TrackedBulkJob) => void;
}

/** `POST /v1/exports` with the current target and the visible columns preselected; the file lands on /exports. */
export function ExportDialog({ open, onOpenChange, target, count, countIsExact, columns, visible, onStarted }: ExportDialogProps) {
  const [picked, setPicked] = useState<string[]>(() => ["id", "phone", ...visible.filter((v) => v !== "phone")]);
  const m = useExportContacts();
  const all = [...EXTRA, ...columns];

  const start = async () => {
    try {
      const r = await m.mutateAsync({ target, fields: [...new Set(picked.map(toField))] });
      onOpenChange(false);
      onStarted?.({ jobId: r.jobId, action: "export", label: "Exporting CSV", estimatedTotal: count, exportId: r.exportId });
      toast.success("Export started", {
        description: "Download it from the progress panel when it finishes, or later from Exports.",
        action: { label: "Open exports", onClick: () => window.location.assign(`/exports?export=${r.exportId}`) },
      });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Export CSV</DialogTitle>
          <DialogDescription>
            {count === null ? "The selected contacts" : `${formatCount(count, !countIsExact)} contacts`} with the columns below. Runs as a background job; files expire after 24 hours.
          </DialogDescription>
        </DialogHeader>
        <div className="grid max-h-72 grid-cols-2 gap-2 overflow-y-auto rounded-md border p-3">
          {all.map((c) => (
            <Label key={c.id} className="flex items-center gap-2 font-normal">
              <Checkbox checked={picked.includes(c.id)} onCheckedChange={(v) => setPicked((prev) => (v ? [...prev, c.id] : prev.filter((x) => x !== c.id)))} />
              {c.label}
            </Label>
          ))}
        </div>
        {m.error ? <ProblemError error={m.error} compact /> : null}
        <DialogFooter className="sm:justify-between">
          <Link href="/exports" className="text-xs text-muted-foreground hover:underline">
            Previous exports
          </Link>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={!picked.length || m.isPending} onClick={start}>
              {m.isPending ? <Loader2 className="size-4 animate-spin" /> : null} Start export
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
