"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { PatchTagBody } from "@/lib/api/dto";
import { tagsApi } from "./api";

export function useTags() {
  return useQuery({ queryKey: queryKeys.tags.list(), queryFn: tagsApi.list });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: queryKeys.tags.all });
}

export function useCreateTag() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: tagsApi.create, onSuccess: invalidate });
}

export function usePatchTag() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: PatchTagBody }) => tagsApi.patch(id, body), onSuccess: invalidate });
}

export function useDeleteTag() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: ({ id, force }: { id: string; force: boolean }) => tagsApi.remove(id, force), onSuccess: invalidate });
}
