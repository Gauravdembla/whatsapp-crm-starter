"use client";

import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { exportsApi } from "./api";

const ACTIVE = new Set(["queued", "running"]);

export function useExportsList() {
  return useInfiniteQuery({
    queryKey: queryKeys.exports.list(),
    queryFn: ({ pageParam }) => exportsApi.list(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.data.some((e) => ACTIVE.has(e.status))) ? 4_000 : false),
  });
}

export function useDownloadExport() {
  return useMutation({ mutationFn: ({ id, fileName }: { id: string; fileName: string | null }) => exportsApi.download(id, fileName) });
}
