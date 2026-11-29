"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { batchesApi } from "./api";
import type { AllocateBody, CreateCampaignsBody, RunDetailDto, RunDto } from "./types";

const isLive = (r: RunDto) => r.status === "reserving" || r.status === "exporting" || r.exportState === "queued";

export function useBatchRuns(limit = 25) {
  return useInfiniteQuery({
    queryKey: queryKeys.batches.runs(),
    queryFn: ({ pageParam }) => batchesApi.listRuns({ limit, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.data.some(isLive)) ? 3_000 : false),
  });
}

export function useBatchRun(id: string | null) {
  return useQuery({
    queryKey: queryKeys.batches.run(id ?? ""),
    queryFn: () => batchesApi.getRun(id as string),
    enabled: id !== null,
    refetchInterval: (q) => (q.state.data && isLive(q.state.data) ? 3_000 : false),
  });
}

export function useBatches(filters: { status?: "ready" | "assigned" | "campaigned"; q?: string; runId?: string; limit?: number }, enabled = true) {
  const { limit = 50, ...rest } = filters;
  return useInfiniteQuery({
    queryKey: queryKeys.batches.list(rest),
    queryFn: ({ pageParam }) => batchesApi.listBatches({ ...rest, limit, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    enabled,
  });
}

export function useBatchFreshCount(enabled = true) {
  return useQuery({ queryKey: queryKeys.batches.freshCount(), queryFn: batchesApi.freshCount, staleTime: 30_000, enabled });
}

function useInvalidateBatches() {
  const qc = useQueryClient();
  return (run?: RunDetailDto) => {
    if (run) qc.setQueryData(queryKeys.batches.run(run.id), run);
    void qc.invalidateQueries({ queryKey: queryKeys.batches.all });
  };
}

export function useCreateRun() {
  const done = useInvalidateBatches();
  return useMutation({ mutationFn: batchesApi.createRun, onSuccess: (r) => done(r) });
}

export function useExportToSheet() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: batchesApi.exportToSheet, onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.batches.all }) });
}

/** Upload a run's rows to tmc campaign_data; the job is followed so a refusal by tmc is said out loud. */
export function useTmcUpload() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ id, batchIds }: { id: string; batchIds?: string[] }) => batchesApi.tmcUpload(id, batchIds), onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.batches.all }) });
}

export function useAllocate() {
  const done = useInvalidateBatches();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: AllocateBody }) => batchesApi.allocate(id, body), onSuccess: (r) => done(r) });
}

export function useCreateCampaignsForRun() {
  const done = useInvalidateBatches();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: CreateCampaignsBody }) => batchesApi.createCampaigns(id, body),
    onSuccess: (r) => { done(r.run); void qc.invalidateQueries({ queryKey: queryKeys.campaigns.all }); },
  });
}

export function useImportBatches() {
  const done = useInvalidateBatches();
  return useMutation({ mutationFn: batchesApi.importCsv, onSuccess: (r) => done(r) });
}

/** Which data sets a run took its people from; refreshed while the run is still reserving. */
export function useRunDataUsed(id: string, live: boolean) {
  return useQuery({
    queryKey: [...queryKeys.batches.run(id), "data-used"],
    queryFn: () => batchesApi.dataUsed(id),
    refetchInterval: live ? 5_000 : false,
  });
}

export function useDataUsage(from: string, to: string) {
  return useQuery({
    queryKey: ["reports", "data-usage", from, to],
    queryFn: () => batchesApi.dataUsage(from, to),
    enabled: Boolean(from && to),
  });
}
