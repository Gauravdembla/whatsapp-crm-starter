import type { Body, Ok, Query } from "@/lib/api/schema";

export type RunsPage = Ok<"/v1/batch-runs", "get">;
export type RunDto = RunsPage["data"][number];
export type RunStatus = RunDto["status"];
export type RunDetailDto = Ok<"/v1/batch-runs/{id}", "get">;
export type BatchDto = RunDetailDto["batches"][number];
export type BatchStatus = BatchDto["status"];
export type CreateRunBody = Body<"/v1/batch-runs", "post">;
export type AllocateBody = Body<"/v1/batch-runs/{id}/allocate", "post">;
export type CreateCampaignsBody = Body<"/v1/batch-runs/{id}/create-campaigns", "post">;
export type CreateCampaignsResult = Ok<"/v1/batch-runs/{id}/create-campaigns", "post", 201>;
export type BatchesPage = Ok<"/v1/batches", "get">;
export type BatchesQuery = Query<"/v1/batches", "get">;
export type FreshCount = Ok<"/v1/fresh-count", "get">;
export type RunDataUsedDto = Ok<"/v1/batch-runs/{id}/data-used", "get">;
export type DataUsageDto = Ok<"/v1/reports/data-usage", "get">;
