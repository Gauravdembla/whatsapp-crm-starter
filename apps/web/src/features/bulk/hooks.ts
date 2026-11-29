"use client";

import { useCallback, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { BulkEditSet, ContactLifecycle, JobDto } from "@/lib/api/dto";
import { useJob } from "@/features/jobs/hooks";
import { bulkApi, type BulkTarget } from "./api";

export type BulkAction = "tag" | "edit" | "lifecycle" | "suppress" | "delete" | "export";

export interface TrackedBulkJob {
  jobId: string;
  action: BulkAction;
  label: string;
  estimatedTotal: number | null;
  /** Set for CSV exports so the progress panel can offer the download. */
  exportId?: string;
}

/** Runs one bulk action and hands back the job to track; invalidates contacts when it lands. */
export function useBulkAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { action: BulkAction; target: BulkTarget; label: string } & BulkPayload): Promise<TrackedBulkJob> => {
      const r = await run(input);
      return { jobId: r.jobId, action: input.action, label: input.label, estimatedTotal: r.estimatedTotal };
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.jobs.all }),
  });
}

type BulkPayload =
  | { action: "tag"; tags: string[]; mode: "add" | "remove" }
  | { action: "edit"; set: BulkEditSet }
  | { action: "lifecycle"; lifecycle: ContactLifecycle }
  | { action: "suppress"; reason?: string }
  | { action: "delete" };

function run(input: { target: BulkTarget } & BulkPayload) {
  switch (input.action) {
    case "tag":
      return bulkApi.tag(input.target, input.tags, input.mode);
    case "edit":
      return bulkApi.edit(input.target, input.set);
    case "lifecycle":
      return bulkApi.lifecycle(input.target, input.lifecycle);
    case "suppress":
      return bulkApi.suppress(input.target, input.reason);
    case "delete":
      return bulkApi.remove(input.target);
  }
}

export function useExportContacts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ target, fields }: { target: BulkTarget; fields: string[] }) => bulkApi.exportCsv(target, fields),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobs.all });
      void qc.invalidateQueries({ queryKey: queryKeys.exports.all });
    },
  });
}

const TERMINAL: JobDto["status"][] = ["succeeded", "failed", "cancelled"];

/** Tracks the most recent bulk job and refreshes contact queries once it finishes. */
export function useTrackedBulkJob() {
  const qc = useQueryClient();
  const [tracked, setTracked] = useState<TrackedBulkJob | null>(null);
  const [settledId, setSettledId] = useState<string | null>(null);
  const job = useJob(tracked?.jobId ?? null);

  if (job.data && TERMINAL.includes(job.data.status) && settledId !== job.data.id) {
    setSettledId(job.data.id);
    void qc.invalidateQueries({ queryKey: queryKeys.contacts.all });
    void qc.invalidateQueries({ queryKey: queryKeys.tags.all });
    void qc.invalidateQueries({ queryKey: queryKeys.suppressions.all });
  }

  const clear = useCallback(() => setTracked(null), []);
  return { tracked, job: job.data, error: job.error, track: setTracked, clear };
}
