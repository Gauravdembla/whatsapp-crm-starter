"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { suppressionsApi } from "./api";

export function useSuppressions(q: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.suppressions.list(q),
    queryFn: ({ pageParam }) => suppressionsApi.list({ q: q || undefined, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
  });
}

function useInvalidateSuppressions() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.suppressions.all });
    void qc.invalidateQueries({ queryKey: queryKeys.contacts.all });
  };
}

export function useCreateSuppression() {
  const invalidate = useInvalidateSuppressions();
  return useMutation({ mutationFn: suppressionsApi.create, onSuccess: invalidate });
}

export function useBulkSuppress() {
  const invalidate = useInvalidateSuppressions();
  return useMutation({ mutationFn: suppressionsApi.bulk, onSuccess: invalidate });
}

export function useRemoveSuppression() {
  const invalidate = useInvalidateSuppressions();
  return useMutation({ mutationFn: suppressionsApi.remove, onSuccess: invalidate });
}

export function useCheckSuppression(params: { phone?: string; email?: string }, enabled: boolean) {
  return useQuery({ queryKey: queryKeys.suppressions.check(params), queryFn: () => suppressionsApi.check(params), enabled });
}
