"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import type { CreateTagRuleBody, CreateWebinarBody, PatchTagRuleBody, PatchWebinarBody, TagPrefixFormat, WebinarRole } from "@/lib/api/dto";
import { tagRulesApi, webinarsApi } from "./api";

export function useWebinars(role?: WebinarRole, programCode?: string) {
  const filters = { ...(role ? { role } : {}), ...(programCode ? { programCode } : {}) };
  return useQuery({ queryKey: queryKeys.webinars.list(filters), queryFn: () => webinarsApi.list(filters) });
}

function useInvalidateWebinars() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: queryKeys.webinars.all }), qc.invalidateQueries({ queryKey: queryKeys.events.all })]);
}

export function useCreateWebinar() {
  const invalidate = useInvalidateWebinars();
  return useMutation({ mutationFn: webinarsApi.create, onSuccess: invalidate });
}

export function usePatchWebinar() {
  const invalidate = useInvalidateWebinars();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: PatchWebinarBody }) => webinarsApi.patch(id, body), onSuccess: invalidate });
}

export function useRetireWebinar() {
  const invalidate = useInvalidateWebinars();
  return useMutation({ mutationFn: webinarsApi.retire, onSuccess: invalidate });
}

export function usePromoteWebinar() {
  const invalidate = useInvalidateWebinars();
  return useMutation({ mutationFn: webinarsApi.promote, onSuccess: invalidate });
}

export function useTriggerWebinarWebhook() {
  const invalidate = useInvalidateWebinars();
  return useMutation({ mutationFn: webinarsApi.triggerWebhook, onSuccess: invalidate });
}

export function useTagRules() {
  return useQuery({ queryKey: queryKeys.webinars.tagRules(), queryFn: tagRulesApi.list });
}

function useInvalidateTagRules() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: queryKeys.webinars.tagRules() });
}

export function useCreateTagRule() {
  const invalidate = useInvalidateTagRules();
  return useMutation({ mutationFn: (body: CreateTagRuleBody) => tagRulesApi.create(body), onSuccess: invalidate });
}

export function usePatchTagRule() {
  const invalidate = useInvalidateTagRules();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: PatchTagRuleBody }) => tagRulesApi.patch(id, body), onSuccess: invalidate });
}

export function useDeleteTagRule() {
  const invalidate = useInvalidateTagRules();
  return useMutation({ mutationFn: tagRulesApi.remove, onSuccess: invalidate });
}

export interface TagPreviewInput {
  prefixFormat: TagPrefixFormat;
  content: string;
  suffix: string;
  /** ISO instant; preview is skipped when null. */
  startsAt: string | null;
}

/** Live tag preview from the API so the dashboard never re-implements the formatting rules. */
export function useTagPreview(input: TagPreviewInput | null) {
  const enabled = input !== null && input.startsAt !== null;
  return useQuery({
    queryKey: queryKeys.webinars.preview(input),
    queryFn: () => tagRulesApi.preview({ rule: { prefixFormat: input!.prefixFormat, content: input!.content, suffix: input!.suffix }, startsAt: input!.startsAt }),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export type CreateWebinarInput = CreateWebinarBody;
export type CreateTagRuleInput = CreateTagRuleBody;
