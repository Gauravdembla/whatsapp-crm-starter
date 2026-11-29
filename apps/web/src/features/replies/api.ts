import { api, unwrap } from "@/lib/api/client";
import type { IgnoreRuleDto, IgnoreRuleResult, RepliesListResponse, RepliesSummaryResponse } from "@/lib/api/dto";

export type ReplyInterest = "interested" | "not_interested" | "question" | "other";
export interface RepliesFilter { from?: string; to?: string; q?: string; type?: string; optOut?: boolean; optOutCheck?: "pending" | "unsubscribe" | "keep" | "unsure"; interest?: ReplyInterest; includeIgnored?: boolean }

export const repliesApi = {
  summary: (f: RepliesFilter & { limit?: number } = {}): Promise<RepliesSummaryResponse> =>
    unwrap(api.GET("/v1/replies/summary", { params: { query: f } })),
  list: (f: RepliesFilter & { text?: string; cursor?: string; limit?: number } = {}): Promise<RepliesListResponse> =>
    unwrap(api.GET("/v1/replies", { params: { query: f } })),
  setInterest: (id: number, interest: ReplyInterest): Promise<{ ok: true }> =>
    unwrap(api.PATCH("/v1/replies/{id}/interest", { params: { path: { id } }, body: { interest } })),
  backfillInterest: (days: number): Promise<{ queued: number }> =>
    unwrap(api.POST("/v1/replies/interest/backfill", { body: { days } })),
};

export interface IgnoreRuleInput {
  pattern?: string | null;
  match?: "exact" | "contains" | "starts_with";
  type?: string | null;
  note?: string | null;
  isEnabled?: boolean;
}

export const ignoreRulesApi = {
  list: (): Promise<IgnoreRuleDto[]> => unwrap(api.GET("/v1/reply-ignore-rules", {})),
  create: (body: IgnoreRuleInput): Promise<IgnoreRuleResult> => unwrap(api.POST("/v1/reply-ignore-rules", { body: body as never })) as Promise<IgnoreRuleResult>,
  patch: (id: string, body: IgnoreRuleInput): Promise<IgnoreRuleResult> =>
    unwrap(api.PATCH("/v1/reply-ignore-rules/{id}", { params: { path: { id } }, body: body as never })) as Promise<IgnoreRuleResult>,
  remove: (id: string): Promise<{ ok: boolean }> => unwrap(api.DELETE("/v1/reply-ignore-rules/{id}", { params: { path: { id } } })) as Promise<{ ok: boolean }>,
};
