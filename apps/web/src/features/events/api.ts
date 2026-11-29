import { api, unwrap } from "@/lib/api/client";
import type { EventsPage, EventsQuery } from "@/lib/api/dto";

export const eventsApi = {
  list: (query: EventsQuery): Promise<EventsPage> => unwrap(api.GET("/v1/events", { params: { query } })),
};
