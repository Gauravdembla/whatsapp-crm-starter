"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { ImportStatus, PutMappingBody, StagedGroup, StagedOutcome } from "@/lib/api/dto";
import { importsApi } from "./api";

const ACTIVE: ImportStatus[] = ["reading", "checking", "queued", "running"];

export function useImportsList() {
  return useInfiniteQuery({
    queryKey: queryKeys.imports.list(),
    queryFn: ({ pageParam }) => importsApi.list({ limit: 25, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.data.some((i) => ACTIVE.includes(i.status))) ? 5_000 : false),
  });
}

export function useImport(id: string | null) {
  return useQuery({
    queryKey: queryKeys.imports.detail(id ?? ""),
    queryFn: () => importsApi.get(id as string),
    enabled: id !== null,
    refetchInterval: (q) => (q.state.data && ACTIVE.includes(q.state.data.status) ? 2_000 : false),
  });
}

export function useUploadImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: importsApi.upload,
    onSuccess: (imp) => {
      qc.setQueryData(queryKeys.imports.detail(imp.id), imp);
      void qc.invalidateQueries({ queryKey: queryKeys.imports.list() });
    },
  });
}

export function useSetImportMapping(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PutMappingBody) => importsApi.setMapping(id, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.imports.detail(id) });
      void qc.invalidateQueries({ queryKey: queryKeys.customFields.all });
    },
  });
}

export function useApplyImport(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => importsApi.apply(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.imports.all });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs.all });
    },
  });
}

export function useCheckImport(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => importsApi.check(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.imports.detail(id) });
      void qc.invalidateQueries({ queryKey: queryKeys.dataImport.all });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs.all });
    },
  });
}

export function useStagedRows(id: string, outcome: StagedOutcome | StagedGroup | undefined, enabled = true) {
  return useInfiniteQuery({
    queryKey: queryKeys.imports.staged(id, outcome),
    queryFn: ({ pageParam }) => importsApi.staged(id, { limit: 50, ...(outcome ? { outcome } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    enabled,
  });
}

/** Past Data Cleaner runs (pasted lists), newest first. */
export function useCleanerRuns() {
  return useInfiniteQuery({
    queryKey: [...queryKeys.imports.list(), "paste"],
    queryFn: ({ pageParam }) => importsApi.list({ limit: 25, sourceKind: "paste", ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.data.some((i) => ACTIVE.includes(i.status))) ? 5_000 : false),
  });
}

export function usePasteImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: importsApi.paste,
    onSuccess: (imp) => {
      qc.setQueryData(queryKeys.imports.detail(imp.id), imp);
      void qc.invalidateQueries({ queryKey: queryKeys.imports.list() });
    },
  });
}
