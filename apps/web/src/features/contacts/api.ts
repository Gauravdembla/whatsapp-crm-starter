import { api, unwrap } from "@/lib/api/client";
import type {
  ActivitiesPage,
  ActivityType,
  CampaignUsageResponse,
  ContactDetailDto,
  ContactMessagesResponse,
  ContactPaymentsResponse,
  ContactSort,
  ContactsPage,
  ContactsQuery,
  ContactsQueryPage,
  CountMode,
  CreateContactBody,
  CreateEnrolmentBody,
  CreateNoteBody,
  EnrolmentDto,
  FreshCountResponse,
  NoteDto,
  PatchContactBody,
  PatchNoteBody,
  PersonalInformationDto,
  PutPersonalInformationBody,
  TagRef,
} from "@/lib/api/dto";
import type { FilterNode } from "./filter-dsl";

export interface QueryContactsBody {
  where?: FilterNode;
  cursor?: string;
  limit?: number;
  sort?: ContactSort;
  count?: CountMode;
  fields?: string[];
}

const path = (id: string) => ({ params: { path: { id } } });

export const contactsApi = {
  list: (query: ContactsQuery): Promise<ContactsPage> => unwrap(api.GET("/v1/contacts", { params: { query } })),
  query: (body: QueryContactsBody): Promise<ContactsQueryPage> => unwrap(api.POST("/v1/contacts/query", { body })) as Promise<ContactsQueryPage>,
  /** Cheapest possible count for a filter: one row, estimate mode, id only. */
  count: (where: FilterNode | undefined, mode: CountMode = "estimate") =>
    contactsApi.query({ where, limit: 1, count: mode, fields: ["id"] }).then((r) => r.pageInfo),
  freshCount: (): Promise<FreshCountResponse> => unwrap(api.GET("/v1/contacts/fresh-count")),

  get: (id: string): Promise<ContactDetailDto> => unwrap(api.GET("/v1/contacts/{id}", path(id))),
  lookup: (q: { phone?: string; email?: string }): Promise<ContactDetailDto> => unwrap(api.GET("/v1/contacts/lookup", { params: { query: q } })),
  create: (body: CreateContactBody, opts?: { upsert?: boolean; createUnknownFields?: boolean }): Promise<ContactDetailDto> =>
    unwrap(api.POST("/v1/contacts", { body, params: { query: { upsert: String(opts?.upsert ?? false), createUnknownFields: String(opts?.createUnknownFields ?? false) } } })),
  patch: (id: string, body: PatchContactBody): Promise<ContactDetailDto> => unwrap(api.PATCH("/v1/contacts/{id}", { ...path(id), body })),
  remove: (id: string) => unwrap(api.DELETE("/v1/contacts/{id}", path(id))),
  restore: (id: string): Promise<ContactDetailDto> => unwrap(api.POST("/v1/contacts/{id}/restore", path(id))),

  setTags: (id: string, tags: string[]): Promise<{ tags: TagRef[] }> => unwrap(api.PUT("/v1/contacts/{id}/tags", { ...path(id), body: { tags } })),
  addTags: (id: string, tags: string[]): Promise<{ tags: TagRef[] }> => unwrap(api.POST("/v1/contacts/{id}/tags", { ...path(id), body: { tags } })),
  removeTag: (id: string, tagId: string): Promise<{ tags: TagRef[] }> =>
    unwrap(api.DELETE("/v1/contacts/{id}/tags/{tagId}", { params: { path: { id, tagId } } })),

  notes: {
    list: (id: string): Promise<NoteDto[]> => unwrap(api.GET("/v1/contacts/{id}/notes", path(id))),
    create: (id: string, body: CreateNoteBody): Promise<NoteDto> => unwrap(api.POST("/v1/contacts/{id}/notes", { ...path(id), body })),
    patch: (id: string, noteId: string, body: PatchNoteBody): Promise<NoteDto> =>
      unwrap(api.PATCH("/v1/contacts/{id}/notes/{noteId}", { params: { path: { id, noteId } }, body })),
    remove: (id: string, noteId: string) => unwrap(api.DELETE("/v1/contacts/{id}/notes/{noteId}", { params: { path: { id, noteId } } })),
  },

  activities: (id: string, q: { cursor?: string; limit?: number; type?: ActivityType }): Promise<ActivitiesPage> =>
    unwrap(api.GET("/v1/contacts/{id}/activities", { params: { path: { id }, query: q } })),

  enrolments: {
    list: (id: string): Promise<EnrolmentDto[]> => unwrap(api.GET("/v1/contacts/{id}/enrolments", path(id))),
    create: (id: string, body: CreateEnrolmentBody): Promise<EnrolmentDto> => unwrap(api.POST("/v1/contacts/{id}/enrolments", { ...path(id), body })),
    remove: (id: string, enrolmentId: string) =>
      unwrap(api.DELETE("/v1/contacts/{id}/enrolments/{enrolmentId}", { params: { path: { id, enrolmentId } } })),
  },

  personalInformation: {
    get: (id: string): Promise<PersonalInformationDto> => unwrap(api.GET("/v1/contacts/{id}/personal-information", path(id))),
    put: (id: string, body: PutPersonalInformationBody): Promise<PersonalInformationDto> =>
      unwrap(api.PUT("/v1/contacts/{id}/personal-information", { ...path(id), body })),
  },

  campaignUsage: (id: string): Promise<CampaignUsageResponse> => unwrap(api.GET("/v1/contacts/{id}/campaign-usage", path(id))),

  payments: (id: string, q: { cursor?: string; limit?: number } = {}): Promise<ContactPaymentsResponse> =>
    unwrap(api.GET("/v1/contacts/{id}/payments", { params: { path: { id }, query: q } })),
  messages: (id: string, q: { cursor?: string; limit?: number } = {}): Promise<ContactMessagesResponse> =>
    unwrap(api.GET("/v1/contacts/{id}/messages", { params: { path: { id }, query: q } })),
};
