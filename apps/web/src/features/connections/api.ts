import { api, unwrap } from "@/lib/api/client";
import type { ConnectionDto, ConnectionsQuery, ConnectionTestResult, ConnectionUsageDto, CreateConnectionBody, PatchConnectionBody, TemplateDto, TemplatesQuery } from "./types";

export const connectionsApi = {
  list: (query: ConnectionsQuery = {}): Promise<ConnectionDto[]> => unwrap(api.GET("/v1/connections", { params: { query } })),
  usage: (since?: string): Promise<ConnectionUsageDto[]> => unwrap(api.GET("/v1/connections/usage", { params: { query: since ? { since } : {} } })),
  get: (id: string): Promise<ConnectionDto> => unwrap(api.GET("/v1/connections/{id}", { params: { path: { id } } })),
  create: (body: CreateConnectionBody): Promise<ConnectionDto> => unwrap(api.POST("/v1/connections", { body })),
  patch: (id: string, body: PatchConnectionBody): Promise<ConnectionDto> => unwrap(api.PATCH("/v1/connections/{id}", { params: { path: { id } }, body })),
  remove: (id: string) => unwrap(api.DELETE("/v1/connections/{id}", { params: { path: { id } } })),
  test: (id: string): Promise<ConnectionTestResult> => unwrap(api.POST("/v1/connections/{id}/test", { params: { path: { id } } })),
  syncTemplates: (id: string): Promise<{ jobId: string }> => unwrap(api.POST("/v1/connections/{id}/templates/sync", { params: { path: { id } } })),
  templates: (id: string, query: TemplatesQuery): Promise<TemplateDto[]> =>
    unwrap(api.GET("/v1/connections/{id}/templates", { params: { path: { id }, query } })),
  template: (id: string): Promise<TemplateDto> => unwrap(api.GET("/v1/templates/{id}", { params: { path: { id } } })),
};
