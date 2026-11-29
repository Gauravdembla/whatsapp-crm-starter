"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { PatchWebhookBody } from "@/lib/api/dto";
import { webhooksApi } from "./api";

export function useWebhooks() {
  return useQuery({ queryKey: queryKeys.webhooks.list(), queryFn: webhooksApi.list });
}

export function useWebhook(id: string) {
  const list = useWebhooks();
  return { ...list, data: list.data?.find((s) => s.id === id) };
}

export function useEventCatalogue() {
  return useQuery({ queryKey: queryKeys.events.catalogue(), queryFn: webhooksApi.catalogue, staleTime: Infinity });
}

function useInvalidateWebhooks() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: queryKeys.webhooks.all });
}

export function useCreateWebhook() {
  const invalidate = useInvalidateWebhooks();
  return useMutation({ mutationFn: webhooksApi.create, onSuccess: invalidate });
}

export function usePatchWebhook() {
  const invalidate = useInvalidateWebhooks();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: PatchWebhookBody }) => webhooksApi.patch(id, body), onSuccess: invalidate });
}

export function useDeleteWebhook() {
  const invalidate = useInvalidateWebhooks();
  return useMutation({ mutationFn: webhooksApi.remove, onSuccess: invalidate });
}

export function useTestWebhook() {
  const invalidate = useInvalidateWebhooks();
  return useMutation({ mutationFn: webhooksApi.test, onSettled: invalidate });
}

export function useDeliveries(subscriptionId: string, limit = 25) {
  return useInfiniteQuery({
    queryKey: queryKeys.webhooks.deliveries(subscriptionId),
    queryFn: ({ pageParam }) => webhooksApi.deliveries(subscriptionId, { limit, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    refetchInterval: (q) => (q.state.data?.pages[0]?.data.some((d) => d.status === "pending") ? 5_000 : false),
  });
}

export function useRedeliver(subscriptionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: webhooksApi.redeliver,
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.webhooks.deliveries(subscriptionId) }),
  });
}
