import { api, unwrap } from "@/lib/api/client";
import type { CreateCustomFieldBody, CustomFieldDto, PatchCustomFieldBody } from "@/lib/api/dto";

const path = (id: string) => ({ params: { path: { id } } });

export const customFieldsApi = {
  list: (includeArchived: boolean): Promise<CustomFieldDto[]> =>
    unwrap(api.GET("/v1/custom-fields", { params: { query: { includeArchived: includeArchived ? "true" : "false" } } })),
  create: (body: CreateCustomFieldBody): Promise<CustomFieldDto> => unwrap(api.POST("/v1/custom-fields", { body })),
  patch: (id: string, body: PatchCustomFieldBody): Promise<CustomFieldDto> => unwrap(api.PATCH("/v1/custom-fields/{id}", { ...path(id), body })),
  archive: (id: string) => unwrap(api.DELETE("/v1/custom-fields/{id}", path(id))),
  createIndex: (id: string): Promise<{ ok: true; indexName: string }> => unwrap(api.POST("/v1/custom-fields/{id}/index", path(id))),
};
