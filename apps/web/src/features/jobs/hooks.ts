"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { JobStatus } from "@/lib/api/dto";
import { jobsApi } from "./api";

export interface JobsFilters {
  status?: JobStatus;
  type?: string;
  limit?: number;
}

const ACTIVE: JobStatus[] = ["queued", "running"];

export function useJobsList(filters: JobsFilters) {
  const { limit = 25, ...rest } = filters;
  return useInfiniteQuery({
    queryKey: queryKeys.jobs.list(rest),
    queryFn: ({ pageParam }) => jobsApi.list({ ...rest, limit, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.data.some((j) => ACTIVE.includes(j.status))) ? 5_000 : false),
  });
}

/** Every job queued or running right now, however old — the recent list alone misses a long run. */
export function useActiveJobs() {
  return useQuery({
    queryKey: [...queryKeys.jobs.all, "active"],
    queryFn: async () => {
      const pages = await Promise.all(ACTIVE.map((status) => jobsApi.list({ status, limit: 100 })));
      return { count: pages.reduce((n, p) => n + p.data.length, 0), more: pages.some((p) => p.pageInfo.hasMore) };
    },
    refetchInterval: 15_000,
  });
}

export function useRecentJobs(limit = 5) {
  return useQuery({
    queryKey: [...queryKeys.jobs.list({}), "recent", limit],
    queryFn: () => jobsApi.list({ limit }),
    refetchInterval: 15_000,
  });
}

export function useJob(id: string | null) {
  return useQuery({
    queryKey: queryKeys.jobs.detail(id ?? ""),
    queryFn: () => jobsApi.get(id as string),
    enabled: id !== null,
    refetchInterval: (q) => (q.state.data && ACTIVE.includes(q.state.data.status) ? 2_000 : false),
  });
}

export function useCancelJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: jobsApi.cancel,
    onSuccess: (job) => {
      qc.setQueryData(queryKeys.jobs.detail(job.id), job);
      void qc.invalidateQueries({ queryKey: queryKeys.jobs.all });
    },
  });
}
