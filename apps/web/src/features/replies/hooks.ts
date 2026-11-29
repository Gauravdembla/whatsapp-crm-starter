import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/problem";
import type { IgnoreRuleResult } from "@/lib/api/dto";
import { queryKeys } from "@/lib/query-keys";
import { ignoreRulesApi, repliesApi, type IgnoreRuleInput, type RepliesFilter, type ReplyInterest } from "./api";

export function useRepliesSummary(filter: RepliesFilter) {
  return useQuery({
    queryKey: queryKeys.replies.summary(filter),
    queryFn: () => repliesApi.summary({ ...filter, limit: 200 }),
  });
}

export function useReplies(filter: RepliesFilter & { text?: string }, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: queryKeys.replies.list(filter),
    queryFn: ({ pageParam }) => repliesApi.list({ ...filter, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    enabled,
  });
}

export function useIgnoreRules() {
  return useQuery({ queryKey: queryKeys.replies.ignoreRules(), queryFn: () => ignoreRulesApi.list() });
}

/** Every change re-decides what is hidden, so the report and the rule list both have to refetch. */
function useRuleMutation<T>(fn: (input: T) => Promise<unknown>, message: (result: unknown) => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (result) => {
      toast.success(message(result));
      void qc.invalidateQueries({ queryKey: ["replies"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

export function useCreateIgnoreRule() {
  return useRuleMutation<IgnoreRuleInput>(
    (body) => ignoreRulesApi.create(body),
    (r) => {
      const hidden = (r as IgnoreRuleResult).hidden;
      return hidden ? `Hidden ${hidden.toLocaleString()} ${hidden === 1 ? "reply" : "replies"}` : "Rule added";
    },
  );
}

export function usePatchIgnoreRule() {
  return useRuleMutation<{ id: string; body: IgnoreRuleInput }>(({ id, body }) => ignoreRulesApi.patch(id, body), () => "Rule updated");
}

export function useDeleteIgnoreRule() {
  return useRuleMutation<string>((id) => ignoreRulesApi.remove(id), () => "Rule removed");
}

/** A person overrides what the AI read into a reply; every replies list refetches. */
export function useSetInterest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, interest }: { id: number; interest: ReplyInterest }) => repliesApi.setInterest(id, interest),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["replies"] }); },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
}

export function useBackfillInterest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (days: number) => repliesApi.backfillInterest(days),
    onSuccess: (r) => {
      toast.success(r.queued ? `${r.queued.toLocaleString()} older ${r.queued === 1 ? "reply" : "replies"} handed to the AI; this list fills in over the next minutes` : "Every typed reply in that window is already judged");
      void qc.invalidateQueries({ queryKey: ["replies"] });
    },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  });
}
