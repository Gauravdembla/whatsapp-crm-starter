"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { PatchApiKeyBody } from "@/lib/api/dto";
import { apiKeysApi } from "./api";

export function useApiKeys() {
  return useQuery({ queryKey: queryKeys.apiKeys.list(), queryFn: apiKeysApi.list });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: queryKeys.apiKeys.all });
}

export function useCreateApiKey() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: apiKeysApi.create, onSuccess: invalidate });
}

export function usePatchApiKey() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: PatchApiKeyBody }) => apiKeysApi.patch(id, body), onSuccess: invalidate });
}

export function useRotateApiKey() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: apiKeysApi.rotate, onSuccess: invalidate });
}

export function useRevokeApiKey() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: apiKeysApi.revoke, onSuccess: invalidate });
}
