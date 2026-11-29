import type { Body, Ok, Query } from "@/lib/api/schema";

export type PreviewBody = Body<"/v1/audience/preview", "post">;
/** The one shape a preview counts, a batch run reserves from and a campaign sends to. */
export type AudienceDefinition = PreviewBody["audience"];
export type AudienceInclude = NonNullable<AudienceDefinition["include"]>;
export type AudienceExclude = NonNullable<AudienceDefinition["exclude"]>;
export type AudienceOrder = NonNullable<AudienceDefinition["order"]>;

export type AudiencePreview = Ok<"/v1/audience/preview", "post">;
export type AudienceAdvisory = AudiencePreview["advisories"][number];

export type LeadSourcesResult = Ok<"/v1/contacts/lead-sources", "get">;
export type LeadSource = LeadSourcesResult["data"][number];
export type LeadSourcesQuery = Query<"/v1/contacts/lead-sources", "get">;
