"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { useImportBatches } from "@/features/batches/hooks";
import { ProblemError } from "@/components/problem-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function ImportBatchesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const imp = useImportBatches();
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    imp.mutateAsync(file)
      .then((run) => { toast.success(`Imported ${run.progress.batchCount} batches`); onOpenChange(false); setFile(null); router.push(`/batches/${run.id}`); })
      .catch(() => undefined);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!imp.isPending) { onOpenChange(o); imp.reset(); } }}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Import batches from CSV</DialogTitle>
            <DialogDescription>Columns: <code>phone</code> (required), <code>name</code>, <code>email</code>, <code>batch</code> label. Header names are matched loosely (mobile, whatsapp, campaignid…).</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="ib-file">CSV file</Label>
            <Input id="ib-file" type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            {file ? <p className="text-xs text-muted-foreground">{file.name} · {(file.size / 1024).toFixed(0)} KB</p> : null}
          </div>
          {imp.isError ? <ProblemError error={imp.error} compact /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={imp.isPending}>Cancel</Button>
            <Button type="submit" disabled={!file || imp.isPending}>{imp.isPending ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Import</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
