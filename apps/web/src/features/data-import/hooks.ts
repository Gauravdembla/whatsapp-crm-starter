"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { ImportStatus, QueueSheetsBody } from "@/lib/api/dto";
import { dataImportApi } from "./api";

/** An import that is still moving on its own, so the page keeps asking. */
const LIVE: ImportStatus[] = ["reading", "checking", "queued", "running"];

export function useSheetSources(q: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.dataImport.sources(q),
    queryFn: ({ pageParam }) => dataImportApi.listSources({ limit: 50, ...(q ? { q } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
  });
}

export function useSheetSource(id: string) {
  return useQuery({ queryKey: queryKeys.dataImport.source(id), queryFn: () => dataImportApi.getSource(id) });
}

export function useSheetTabs(id: string) {
  return useQuery({ queryKey: queryKeys.dataImport.tabs(id), queryFn: () => dataImportApi.tabs(id), staleTime: 60_000 });
}

export function useSheetHistory(id: string, tab?: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.dataImport.history(id, tab),
    queryFn: ({ pageParam }) => dataImportApi.history(id, { limit: 25, ...(tab ? { tab } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.data.some((i) => LIVE.includes(i.status))) ? 5_000 : false),
  });
}

export function useSheetImport(id: string) {
  return useQuery({
    queryKey: queryKeys.dataImport.import(id),
    queryFn: () => dataImportApi.getImport(id),
    refetchInterval: (q) => (q.state.data && LIVE.includes(q.state.data.status) ? 2_000 : false),
  });
}

export function useQueueList(active: boolean) {
  return useInfiniteQuery({
    queryKey: queryKeys.dataImport.queue(active),
    queryFn: ({ pageParam }) => dataImportApi.listQueue({ active, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    refetchInterval: active ? 5_000 : false,
  });
}

export function useQueueState() {
  return useQuery({ queryKey: queryKeys.dataImport.queueState(), queryFn: dataImportApi.queueState, refetchInterval: 10_000 });
}

function useInvalidateDataImport() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.dataImport.all });
    void qc.invalidateQueries({ queryKey: queryKeys.imports.all });
    void qc.invalidateQueries({ queryKey: queryKeys.jobs.all });
  };
}

export function useAddSheetSource() {
  const done = useInvalidateDataImport();
  return useMutation({ mutationFn: dataImportApi.addSource, onSuccess: done });
}

export function usePatchSheetSource(id: string) {
  const done = useInvalidateDataImport();
  return useMutation({ mutationFn: (body: Parameters<typeof dataImportApi.patchSource>[1]) => dataImportApi.patchSource(id, body), onSuccess: done });
}

export function useRemoveSheetSource() {
  const done = useInvalidateDataImport();
  return useMutation({ mutationFn: dataImportApi.removeSource, onSuccess: done });
}

export function useRefreshTabs(id: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => dataImportApi.tabs(id, true), onSuccess: (r) => qc.setQueryData(queryKeys.dataImport.tabs(id), r) });
}

export function useQueueSheets() {
  const done = useInvalidateDataImport();
  return useMutation({ mutationFn: (body: QueueSheetsBody) => dataImportApi.queue(body), onSuccess: done });
}

export function useDequeue() {
  const done = useInvalidateDataImport();
  return useMutation({ mutationFn: dataImportApi.dequeue, onSuccess: done });
}

export function useCancelImport() {
  const done = useInvalidateDataImport();
  return useMutation({ mutationFn: dataImportApi.cancel, onSuccess: done });
}

export function usePauseQueue() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: dataImportApi.pause, onSuccess: (r) => qc.setQueryData(queryKeys.dataImport.queueState(), r) });
}
