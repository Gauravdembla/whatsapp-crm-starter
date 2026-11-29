"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { WebhookEventType } from "@/lib/api/dto";
import { eventsApi } from "./api";

export function useEventsList(type: WebhookEventType | undefined, limit = 50) {
  return useInfiniteQuery({
    queryKey: queryKeys.events.list({ type }),
    queryFn: ({ pageParam }) => eventsApi.list({ limit, ...(type ? { type } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
  });
}
