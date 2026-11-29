"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { useDebounced } from "@/hooks/use-debounced";
import { audienceApi } from "./api";
import { hasSource } from "./state";
import type { AudienceDefinition } from "./types";

/**
 * Live counts, debounced so typing in a limit box does not hammer a 2M-row table.
 * Nothing is cached beyond the current key — the operator expects live numbers.
 */
export function useAudiencePreview(audience: AudienceDefinition, enabled = true, delay = 400) {
  const debounced = useDebounced(audience, delay);
  // Top up without a total is an unfinished form, not a server error: the screen says what is missing instead.
  const ready = enabled && hasSource(debounced) && !(debounced.topUp && (debounced.limit ?? null) === null);
  return useQuery({
    queryKey: queryKeys.audience.preview(debounced),
    queryFn: () => audienceApi.preview(debounced),
    enabled: ready,
    placeholderData: keepPreviousData,
    staleTime: 0,
    gcTime: 60_000,
    retry: false,
  });
}

export function useLeadSources(q: string, enabled = true, limit = 100) {
  const search = useDebounced(q.trim(), 250);
  return useQuery({
    queryKey: queryKeys.audience.leadSources(search, limit),
    queryFn: () => audienceApi.leadSources({ ...(search ? { q: search } : {}), limit }),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}
