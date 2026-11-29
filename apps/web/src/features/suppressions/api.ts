import { api, unwrap } from "@/lib/api/client";
import type { BulkSuppressionBody, BulkSuppressionResponse, CheckSuppressionResponse, CreateSuppressionBody, SuppressionDto, SuppressionsPage } from "@/lib/api/dto";

export const suppressionsApi = {
  list: (q: { q?: string; cursor?: string; limit?: number }): Promise<SuppressionsPage> => unwrap(api.GET("/v1/suppressions", { params: { query: q } })),
  create: (body: CreateSuppressionBody): Promise<SuppressionDto> => unwrap(api.POST("/v1/suppressions", { body })),
  bulk: (body: BulkSuppressionBody): Promise<BulkSuppressionResponse> => unwrap(api.POST("/v1/suppressions/bulk", { body })),
  remove: (id: string) => unwrap(api.DELETE("/v1/suppressions/{id}", { params: { path: { id } } })),
  check: (q: { phone?: string; email?: string }): Promise<CheckSuppressionResponse> => unwrap(api.GET("/v1/suppressions/check", { params: { query: q } })),
};
