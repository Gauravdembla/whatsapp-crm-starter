import type { Body, Ok, Query } from "@/lib/api/schema";

export type CampaignsPage = Ok<"/v1/campaigns", "get">;
export type CampaignDto = CampaignsPage["data"][number];
export type CampaignStatus = CampaignDto["status"];
export type CampaignStats = CampaignDto["stats"];
export type CampaignsQuery = Query<"/v1/campaigns", "get">;
export type CreateCampaignBody = Body<"/v1/campaigns", "post">;
export type PatchCampaignBody = Body<"/v1/campaigns/{id}", "patch">;
export type Audience = NonNullable<CreateCampaignBody["audience"]>;
export type HeaderParam = NonNullable<CreateCampaignBody["headerParam"]>;
export type ButtonParam = NonNullable<CreateCampaignBody["buttonParams"]>[number];
export type BodyParams = NonNullable<CreateCampaignBody["bodyParams"]>;

export type RecipientsPage = Ok<"/v1/campaigns/{id}/recipients", "get">;
export type RecipientDto = RecipientsPage["data"][number];
export type RecipientStatus = RecipientDto["status"];
export type RecipientsQuery = Query<"/v1/campaigns/{id}/recipients", "get">;
export type ErrorSummary = Ok<"/v1/campaigns/{id}/errors", "get">;
export type PreviewBody = Body<"/v1/campaigns/{id}/preview", "post">;
export type PreviewDto = Ok<"/v1/campaigns/{id}/preview", "post">;
export type SampleContext = NonNullable<PreviewBody["sample"]>;
export type TestSendBody = Body<"/v1/campaigns/{id}/test-send", "post">;
export type TestSendResult = Ok<"/v1/campaigns/{id}/test-send", "post">;
export type ResendFailedBody = Body<"/v1/campaigns/{id}/resend-failed", "post">;
export type StatsSnapshot = Ok<"/v1/campaigns/{id}/events", "get">;

export const ACTIVE_CAMPAIGN_STATUSES: CampaignStatus[] = ["queued", "running"];
export const TERMINAL_CAMPAIGN_STATUSES: CampaignStatus[] = ["draft", "completed", "cancelled"];
