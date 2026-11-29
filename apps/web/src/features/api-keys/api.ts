import { api, unwrap } from "@/lib/api/client";
import type { ApiKeyDto, CreateApiKeyBody, CreatedApiKeyResponse, PatchApiKeyBody } from "@/lib/api/dto";

const path = (id: string) => ({ params: { path: { id } } });

export const apiKeysApi = {
  list: (): Promise<ApiKeyDto[]> => unwrap(api.GET("/v1/api-keys")),
  create: (body: CreateApiKeyBody): Promise<CreatedApiKeyResponse> => unwrap(api.POST("/v1/api-keys", { body })),
  patch: (id: string, body: PatchApiKeyBody): Promise<ApiKeyDto> => unwrap(api.PATCH("/v1/api-keys/{id}", { ...path(id), body })),
  rotate: (id: string): Promise<CreatedApiKeyResponse> => unwrap(api.POST("/v1/api-keys/{id}/rotate", path(id))),
  revoke: (id: string) => unwrap(api.DELETE("/v1/api-keys/{id}", path(id))),
};
