import type { Body, Ok, Query } from "@/lib/api/schema";

export type ConnectionDto = Ok<"/v1/connections", "get">[number];
export type ConnectionStatus = ConnectionDto["status"];
export type Provider = ConnectionDto["provider"];
export type CreateConnectionBody = Body<"/v1/connections", "post">;
export type PatchConnectionBody = Body<"/v1/connections/{id}", "patch">;
export type ConnectionTestResult = Ok<"/v1/connections/{id}/test", "post">;
export type ConnectionsQuery = Query<"/v1/connections", "get">;
export type ConnectionUsageDto = Ok<"/v1/connections/usage", "get">[number];

export type TemplateDto = Ok<"/v1/connections/{id}/templates", "get">[number];
export type TemplateButton = TemplateDto["buttons"][number];
export type TemplatesQuery = Query<"/v1/connections/{id}/templates", "get">;
