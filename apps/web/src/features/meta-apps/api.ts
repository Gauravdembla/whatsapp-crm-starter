import { api, unwrap } from "@/lib/api/client";
import type { Body, Ok } from "@/lib/api/schema";

export type MetaAppDto = Ok<"/v1/meta-apps", "get">[number];
export type CreateMetaAppBody = Body<"/v1/meta-apps", "post">;
export type PatchMetaAppBody = Body<"/v1/meta-apps/{id}", "patch">;

export const metaAppsApi = {
  list: (): Promise<MetaAppDto[]> => unwrap(api.GET("/v1/meta-apps")),
  create: (body: CreateMetaAppBody): Promise<MetaAppDto> => unwrap(api.POST("/v1/meta-apps", { body })),
  patch: (id: string, body: PatchMetaAppBody): Promise<MetaAppDto> => unwrap(api.PATCH("/v1/meta-apps/{id}", { params: { path: { id } }, body })),
  remove: (id: string) => unwrap(api.DELETE("/v1/meta-apps/{id}", { params: { path: { id } } })),
};
