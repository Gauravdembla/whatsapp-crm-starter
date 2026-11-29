import { api, unwrap } from "@/lib/api/client";
import type {
  CreateTagRuleBody,
  CreateWebinarBody,
  PatchTagRuleBody,
  PatchWebinarBody,
  PreviewTagBody,
  PreviewTagResponse,
  TagRuleDto,
  WebinarDto,
  WebinarsQuery,
} from "@/lib/api/dto";

const path = (id: string) => ({ params: { path: { id } } });

export const webinarsApi = {
  list: (query: WebinarsQuery): Promise<WebinarDto[]> => unwrap(api.GET("/v1/webinars", { params: { query } })),
  get: (id: string): Promise<WebinarDto> => unwrap(api.GET("/v1/webinars/{id}", path(id))),
  create: (body: CreateWebinarBody): Promise<WebinarDto> => unwrap(api.POST("/v1/webinars", { body })),
  patch: (id: string, body: PatchWebinarBody): Promise<WebinarDto> => unwrap(api.PATCH("/v1/webinars/{id}", { ...path(id), body })),
  retire: (id: string): Promise<WebinarDto> => unwrap(api.DELETE("/v1/webinars/{id}", path(id))),
  promote: (id: string): Promise<WebinarDto> => unwrap(api.POST("/v1/webinars/{id}/promote", path(id))),
  triggerWebhook: (id: string): Promise<{ eventId: string }> => unwrap(api.POST("/v1/webinars/{id}/trigger-webhook", path(id))),
};

export const tagRulesApi = {
  list: (): Promise<TagRuleDto[]> => unwrap(api.GET("/v1/webinar-tag-rules")),
  create: (body: CreateTagRuleBody): Promise<TagRuleDto> => unwrap(api.POST("/v1/webinar-tag-rules", { body })),
  patch: (id: string, body: PatchTagRuleBody): Promise<TagRuleDto> => unwrap(api.PATCH("/v1/webinar-tag-rules/{id}", { ...path(id), body })),
  remove: (id: string) => unwrap(api.DELETE("/v1/webinar-tag-rules/{id}", path(id))),
  preview: (body: PreviewTagBody): Promise<PreviewTagResponse> => unwrap(api.POST("/v1/webinar-tag-rules/preview", { body })),
};
