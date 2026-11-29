import { api, unwrap } from "@/lib/api/client";
import type { AudienceDefinition, AudiencePreview, LeadSourcesQuery, LeadSourcesResult } from "./types";

export const audienceApi = {
  preview: (audience: AudienceDefinition): Promise<AudiencePreview> => unwrap(api.POST("/v1/audience/preview", { body: { audience } })),
  leadSources: (query: LeadSourcesQuery): Promise<LeadSourcesResult> => unwrap(api.GET("/v1/contacts/lead-sources", { params: { query } })),
};
