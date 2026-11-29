"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { campaignsApi } from "./api";
import { ACTIVE_CAMPAIGN_STATUSES, type CampaignDto, type CampaignStatus, type PatchCampaignBody, type RecipientStatus, type ResendFailedBody, type SampleContext } from "./types";

export interface CampaignsFilters {
  status?: CampaignStatus;
  connectionId?: string;
  q?: string;
  limit?: number;
}

const isActive = (c: CampaignDto) => ACTIVE_CAMPAIGN_STATUSES.includes(c.status);

export function useCampaignsList(filters: CampaignsFilters, opts: { poll?: boolean } = {}) {
  const { limit = 25, ...rest } = filters;
  return useInfiniteQuery({
    queryKey: queryKeys.campaigns.list(rest),
    queryFn: ({ pageParam }) => campaignsApi.list({ ...rest, limit, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    refetchInterval: (q) => (opts.poll !== false && q.state.data?.pages.some((p) => p.data.some(isActive)) ? 5_000 : false),
  });
}

export function useCampaign(id: string | null, opts: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.campaigns.detail(id ?? ""),
    queryFn: () => campaignsApi.get(id as string),
    enabled: id !== null,
    refetchInterval: (q) => (opts.poll && q.state.data && (isActive(q.state.data) || q.state.data.status === "scheduled" || q.state.data.status === "paused") ? 5_000 : false),
  });
}

export interface RecipientsFilters {
  status?: RecipientStatus;
  error_code?: number;
  limit?: number;
}

export function useRecipients(campaignId: string | null, filters: RecipientsFilters, opts: { poll?: boolean } = {}) {
  const { limit = 50, ...rest } = filters;
  return useInfiniteQuery({
    queryKey: queryKeys.campaigns.recipients(campaignId ?? "", rest),
    queryFn: ({ pageParam }) => campaignsApi.recipients(campaignId as string, { ...rest, limit, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.pageInfo.hasMore ? (last.pageInfo.nextCursor ?? undefined) : undefined),
    enabled: campaignId !== null,
    refetchInterval: opts.poll ? 5_000 : false,
  });
}

export function useCampaignErrors(id: string | null, opts: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.campaigns.errors(id ?? ""),
    queryFn: () => campaignsApi.errors(id as string),
    enabled: id !== null,
    refetchInterval: opts.poll ? 5_000 : false,
  });
}

export function useCampaignPreview(id: string | null, sample?: SampleContext) {
  return useQuery({
    queryKey: queryKeys.campaigns.preview(id ?? "", sample ?? null),
    queryFn: () => campaignsApi.preview(id as string, sample),
    enabled: id !== null,
    staleTime: 0,
  });
}

export function useCustomFieldKeys() {
  return useQuery({ queryKey: queryKeys.customFields.list(), queryFn: campaignsApi.customFields, staleTime: 5 * 60_000 });
}

function useCampaignInvalidate() {
  const qc = useQueryClient();
  return (c?: CampaignDto) => {
    if (c) qc.setQueryData(queryKeys.campaigns.detail(c.id), c);
    void qc.invalidateQueries({ queryKey: queryKeys.campaigns.all });
    void qc.invalidateQueries({ queryKey: queryKeys.batches.all });
  };
}

export function useCreateCampaign() {
  const done = useCampaignInvalidate();
  return useMutation({ mutationFn: campaignsApi.create, onSuccess: (c) => done(c) });
}

export function usePatchCampaign() {
  const done = useCampaignInvalidate();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: PatchCampaignBody }) => campaignsApi.patch(id, body), onSuccess: (c) => done(c) });
}

export function useDeleteCampaign() {
  const done = useCampaignInvalidate();
  return useMutation({ mutationFn: campaignsApi.remove, onSuccess: () => done() });
}

export type CampaignAction = "submit" | "cancel" | "pause" | "resume" | "triggerNow" | "duplicate";

export function useCampaignAction() {
  const done = useCampaignInvalidate();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: CampaignAction }) => campaignsApi[action](id),
    onSuccess: (c, { action }) => done(action === "duplicate" ? undefined : c),
  });
}

export function useResendFailed() {
  const done = useCampaignInvalidate();
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: ResendFailedBody }) => campaignsApi.resendFailed(id, body), onSuccess: () => done() });
}

export function useTestSend() {
  return useMutation({ mutationFn: ({ id, phone, sample }: { id: string; phone: string; sample?: SampleContext }) => campaignsApi.testSend(id, phone, sample) });
}
