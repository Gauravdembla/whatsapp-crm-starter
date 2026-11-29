import { api, unwrap } from "@/lib/api/client";
import { ApiError, toProblem } from "@/lib/api/problem";
import { tokenStore } from "@/lib/auth/token-store";
import { refreshSession } from "@/lib/auth/refresh";
import type { AllocateBody, BatchesPage, BatchesQuery, CreateCampaignsBody, CreateCampaignsResult, CreateRunBody, DataUsageDto, FreshCount, RunDataUsedDto, RunDetailDto, RunsPage } from "./types";

const P = (id: string) => ({ params: { path: { id } } });

async function authedFetch(input: string, init?: RequestInit) {
  if (tokenStore.isExpiringSoon()) await refreshSession();
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${tokenStore.get() ?? ""}`);
  const res = await fetch(input, { ...init, headers, credentials: "include" });
  if (!res.ok) {
    let body: unknown;
    try { body = await res.json(); } catch { body = undefined; }
    throw new ApiError(toProblem(res.status, body, res.statusText));
  }
  return res;
}

export const batchesApi = {
  listRuns: (query: { cursor?: string; limit?: number }): Promise<RunsPage> => unwrap(api.GET("/v1/batch-runs", { params: { query } })),
  getRun: (id: string): Promise<RunDetailDto> => unwrap(api.GET("/v1/batch-runs/{id}", P(id))),
  dataUsed: (id: string): Promise<RunDataUsedDto> => unwrap(api.GET("/v1/batch-runs/{id}/data-used", P(id))),
  dataUsage: (from: string, to: string): Promise<DataUsageDto> => unwrap(api.GET("/v1/reports/data-usage", { params: { query: { from, to } } })),
  async dataUsageCsv(from: string, to: string): Promise<{ blob: Blob; filename: string }> {
    const res = await authedFetch(`/v1/reports/data-usage.csv?from=${from}&to=${to}`);
    return { blob: await res.blob(), filename: `data-usage-${from}-to-${to}.csv` };
  },
  createRun: (body: CreateRunBody): Promise<RunDetailDto> => unwrap(api.POST("/v1/batch-runs", { body })),
  allocate: (id: string, body: AllocateBody): Promise<RunDetailDto> => unwrap(api.POST("/v1/batch-runs/{id}/allocate", { ...P(id), body })),
  createCampaigns: (id: string, body: CreateCampaignsBody): Promise<CreateCampaignsResult> => unwrap(api.POST("/v1/batch-runs/{id}/create-campaigns", { ...P(id), body })),
  listBatches: (query: BatchesQuery): Promise<BatchesPage> => unwrap(api.GET("/v1/batches", { params: { query } })),
  freshCount: (): Promise<FreshCount> => unwrap(api.GET("/v1/fresh-count")),
  exportToSheet: (id: string) => unwrap(api.POST("/v1/batch-runs/{id}/export", { ...P(id), body: { target: "sheet" } })),
  /** Rows to tmc campaign_data: every batch, or only the chosen ones (14 Oct 2026). */
  tmcUpload: (id: string, batchIds?: string[]) => unwrap(api.POST("/v1/batch-runs/{id}/tmc-upload", { ...P(id), body: batchIds ? { batchIds } : {} })),

  async exportCsv(id: string): Promise<{ blob: Blob; filename: string }> {
    const res = await authedFetch(`/v1/batch-runs/${id}/export.csv`);
    const filename = /filename="?([^"]+)"?/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `batch-run-${id}.csv`;
    return { blob: await res.blob(), filename };
  },

  /** Multipart upload; openapi-fetch cannot type multipart bodies, so this goes through the same auth wrapper. */
  async importCsv(file: File): Promise<RunDetailDto> {
    const form = new FormData();
    form.append("file", file, file.name);
    const res = await authedFetch("/v1/batches/import", { method: "POST", body: form });
    return (await res.json()) as RunDetailDto;
  },
};
