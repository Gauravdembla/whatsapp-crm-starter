import { api, unwrap } from "@/lib/api/client";
import type {
  CreateWebhookBody,
  CreatedWebhookResponse,
  DeliveriesPage,
  EventCatalogue,
  PatchWebhookBody,
  WebhookDeliveryDto,
  WebhookSubscriptionDto,
  WebhookTestResponse,
} from "@/lib/api/dto";

const path = (id: string) => ({ params: { path: { id } } });

export const webhooksApi = {
  list: (): Promise<WebhookSubscriptionDto[]> => unwrap(api.GET("/v1/webhook-subscriptions")),
  create: (body: CreateWebhookBody): Promise<CreatedWebhookResponse> => unwrap(api.POST("/v1/webhook-subscriptions", { body })),
  patch: (id: string, body: PatchWebhookBody): Promise<WebhookSubscriptionDto> => unwrap(api.PATCH("/v1/webhook-subscriptions/{id}", { ...path(id), body })),
  remove: (id: string) => unwrap(api.DELETE("/v1/webhook-subscriptions/{id}", path(id))),
  test: (id: string): Promise<WebhookTestResponse> => unwrap(api.POST("/v1/webhook-subscriptions/{id}/test", path(id))),
  deliveries: (id: string, query: { cursor?: string; limit?: number }): Promise<DeliveriesPage> =>
    unwrap(api.GET("/v1/webhook-subscriptions/{id}/deliveries", { params: { path: { id }, query } })),
  redeliver: (deliveryId: string): Promise<WebhookDeliveryDto> => unwrap(api.POST("/v1/webhook-deliveries/{id}/redeliver", path(deliveryId))),
  catalogue: (): Promise<EventCatalogue> => unwrap(api.GET("/v1/events/catalogue")),
};
