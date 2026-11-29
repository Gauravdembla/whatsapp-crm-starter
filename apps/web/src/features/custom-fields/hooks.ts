"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { PatchCustomFieldBody } from "@/lib/api/dto";
import { customFieldsApi } from "./api";

export function useCustomFields(includeArchived = false) {
  return useQuery({ queryKey: queryKeys.customFields.list(includeArchived), queryFn: () => customFieldsApi.list(includeArchived) });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: queryKeys.customFields.all });
}

export function useCreateCustomField() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: customFieldsApi.create, onSuccess: invalidate });
}

export function usePatchCustomField() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: PatchCustomFieldBody }) => customFieldsApi.patch(id, body), onSuccess: invalidate });
}

export function useArchiveCustomField() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: customFieldsApi.archive, onSuccess: invalidate });
}

export function useCreateFieldIndex() {
  return useMutation({ mutationFn: customFieldsApi.createIndex });
}
