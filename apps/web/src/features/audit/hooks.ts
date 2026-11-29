"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { auditApi } from "./api";

export interface AuditFilters {
  entityType?: string;
  entityId?: string;
  action?: string;
  actorId?: string;
  /** ISO instants. */
  from?: string;
  to?: string;
}

function compact(f: AuditFilters): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(f).filter(([, v]) => typeof v === "string" && v !== ""));
}

export function useAuditLog(filters: AuditFilters, limit = 50) {
  const clean = compact(filters);
  return useInfiniteQuery({
    queryKey: queryKeys.audit.list(clean),
    queryFn: ({ pageParam }) => auditApi.list({ ...clean, limit, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
  });
}
