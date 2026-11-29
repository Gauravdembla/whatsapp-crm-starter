import { api, unwrap } from "@/lib/api/client";
import type { CreateTagBody, DeleteTagResponse, PatchTagBody, TagDto } from "@/lib/api/dto";

const path = (id: string) => ({ params: { path: { id } } });

export const tagsApi = {
  list: (): Promise<TagDto[]> => unwrap(api.GET("/v1/tags")),
  create: (body: CreateTagBody): Promise<TagDto> => unwrap(api.POST("/v1/tags", { body })),
  patch: (id: string, body: PatchTagBody): Promise<TagDto> => unwrap(api.PATCH("/v1/tags/{id}", { ...path(id), body })),
  remove: (id: string, force: boolean): Promise<DeleteTagResponse> =>
    unwrap(api.DELETE("/v1/tags/{id}", { params: { path: { id }, query: { force: force ? "true" : "false" } } })),
};
