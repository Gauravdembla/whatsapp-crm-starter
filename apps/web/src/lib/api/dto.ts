import type { paths } from "./types";

type Json<T> = T extends { content: { "application/json": infer B } } ? B : never;
type Ok<P extends keyof paths, M extends keyof paths[P], S extends number = 200> =
  paths[P][M] extends { responses: infer R } ? (S extends keyof R ? Json<R[S]> : never) : never;
type Body<P extends keyof paths, M extends keyof paths[P]> =
  paths[P][M] extends { requestBody?: infer RB } ? (RB extends { content: { "application/json": infer B } } ? B : never) : never;

export type UserDto = Ok<"/v1/auth/me", "get">;
export type UserRole = UserDto["role"];
export type LoginBody = Body<"/v1/auth/login", "post">;
export type LoginResponse = Ok<"/v1/auth/login", "post">;
export type ChangePasswordBody = Body<"/v1/auth/me/password", "put">;
export type SessionDto = Ok<"/v1/auth/sessions", "get">[number];

export type CreateUserBody = Body<"/v1/users", "post">;
export type CreateUserResponse = Ok<"/v1/users", "post", 201>;
export type PatchUserBody = Body<"/v1/users/{id}", "patch">;

export type JobsPage = Ok<"/v1/jobs", "get">;
export type JobDto = JobsPage["data"][number];
export type JobStatus = JobDto["status"];
export type JobsQuery = NonNullable<paths["/v1/jobs"]["get"]["parameters"]["query"]>;

// ---------- contacts ----------
export type ContactsPage = Ok<"/v1/contacts", "get">;
export type ContactDto = ContactsPage["data"][number];
export type ContactLifecycle = ContactDto["lifecycle"];
export type ContactPageInfo = ContactsPage["pageInfo"];
export type ContactsQuery = NonNullable<paths["/v1/contacts"]["get"]["parameters"]["query"]>;
export type ContactSort = NonNullable<ContactsQuery["sort"]>;
export type CountMode = NonNullable<ContactsQuery["count"]>;
export type ContactPartialDto = Partial<ContactDto> & Pick<ContactDto, "id">;
export interface ContactsQueryPage {
  data: ContactPartialDto[];
  pageInfo: ContactPageInfo;
}
export type ContactDetailDto = Ok<"/v1/contacts/{id}", "get">;
export type CreateContactBody = Body<"/v1/contacts", "post">;
export type PatchContactBody = Body<"/v1/contacts/{id}", "patch">;
export type TagRef = ContactDto["tags"][number];
export type CustomFieldValue = ContactDto["customFields"][string];
export type MessageStatsDto = NonNullable<ContactDetailDto["messageStats"]>;
export type CampaignUsageSummary = ContactDetailDto["campaignUsage"];
export type CampaignUsageResponse = Ok<"/v1/contacts/{id}/campaign-usage", "get">;
export type FreshCountResponse = Ok<"/v1/contacts/fresh-count", "get">;

export type NoteDto = Ok<"/v1/contacts/{id}/notes", "get">[number];
export type CreateNoteBody = Body<"/v1/contacts/{id}/notes", "post">;
export type PatchNoteBody = Body<"/v1/contacts/{id}/notes/{noteId}", "patch">;
export type ActivitiesPage = Ok<"/v1/contacts/{id}/activities", "get">;
export type ActivityDto = ActivitiesPage["data"][number];
export type ActivityType = ActivityDto["type"];
export type EnrolmentDto = Ok<"/v1/contacts/{id}/enrolments", "get">[number];
export type CreateEnrolmentBody = Body<"/v1/contacts/{id}/enrolments", "post">;
export type ContactPaymentsResponse = Ok<"/v1/contacts/{id}/payments", "get">;
export type ContactMessagesResponse = Ok<"/v1/contacts/{id}/messages", "get">;
export type RepliesSummaryResponse = Ok<"/v1/replies/summary", "get">;
export type ReplyGroupDto = RepliesSummaryResponse["data"][number];
export type RepliesListResponse = Ok<"/v1/replies", "get">;
export type ReplyDto = RepliesListResponse["data"][number];
export type IgnoreRuleResult = Ok<"/v1/reply-ignore-rules", "post", 201>;
export type IgnoreRuleDto = IgnoreRuleResult["rule"];
export type ContactMessageDto = ContactMessagesResponse["data"][number];
export type PaymentDto = ContactPaymentsResponse["data"][number];
export type PaymentTotals = ContactPaymentsResponse["totals"];
export type PersonalInformationDto = Ok<"/v1/contacts/{id}/personal-information", "get">;
export type PutPersonalInformationBody = Body<"/v1/contacts/{id}/personal-information", "put">;

// ---------- reference data ----------
export type CustomFieldDto = Ok<"/v1/custom-fields", "get">[number];
export type CustomFieldType = CustomFieldDto["type"];
export type CreateCustomFieldBody = Body<"/v1/custom-fields", "post">;
export type TagDto = Ok<"/v1/tags", "get">[number];
export type CreateTagBody = Body<"/v1/tags", "post">;
export type CourseDto = Ok<"/v1/courses", "get">[number];

// ---------- suppressions ----------
export type SuppressionsPage = Ok<"/v1/suppressions", "get">;
export type SuppressionDto = SuppressionsPage["data"][number];
export type CreateSuppressionBody = Body<"/v1/suppressions", "post">;
export type BulkSuppressionBody = Body<"/v1/suppressions/bulk", "post">;
export type BulkSuppressionResponse = Ok<"/v1/suppressions/bulk", "post">;
export type CheckSuppressionResponse = Ok<"/v1/suppressions/check", "get">;

// ---------- bulk / exports / imports ----------
export type BulkAccepted = Ok<"/v1/contacts/bulk/tag", "post", 202>;
export type BulkEditSet = Body<"/v1/contacts/bulk/edit", "post">["set"];
export type ExportAccepted = Ok<"/v1/exports", "post", 202>;
export type ExportDto = Ok<"/v1/exports/{id}", "get">;
export type ImportsPage = Ok<"/v1/imports", "get">;
export type ImportDto = ImportsPage["data"][number];
export type ImportStatus = ImportDto["status"];
export type ImportOptions = NonNullable<ImportDto["options"]>;
export type ImportMapping = NonNullable<ImportDto["mapping"]>;
export type PutMappingBody = Body<"/v1/imports/{id}/mapping", "put">;
export type MappingResult = Ok<"/v1/imports/{id}/mapping", "put">;
export type ImportConstants = NonNullable<PutMappingBody["constants"]>;
export type PasteImportBody = Body<"/v1/imports/paste", "post">;
export type StagedRowsPage = Ok<"/v1/imports/{id}/staged", "get">;
export type StagedRowDto = StagedRowsPage["data"][number];
export type StagedOutcome = StagedRowDto["outcome"];
/** Clean = insert, update, existing; removed = every other outcome. */
export type StagedGroup = "clean" | "removed";
export type SheetSourcesPage = Ok<"/v1/data-import/sources", "get">;
export type SheetSourceDto = SheetSourcesPage["data"][number];
export type AddSheetSourceBody = Body<"/v1/data-import/sources", "post">;
export type SheetTabsResponse = Ok<"/v1/data-import/sources/{id}/tabs", "get">;
export type SheetTabDto = SheetTabsResponse["tabs"][number];
export type SheetImportsPage = Ok<"/v1/data-import/queue", "get">;
export type SheetImportDto = SheetImportsPage["data"][number];
export type QueueSheetsBody = Body<"/v1/data-import/queue", "post">;
export type QueueSheetsResult = Ok<"/v1/data-import/queue", "post", 201>;
export type QueueState = Ok<"/v1/data-import/queue/state", "get">;
export type ApplyAccepted = Ok<"/v1/imports/{id}/apply", "post", 202>;

export interface PageInfo {
  nextCursor: string | null;
  hasMore: boolean;
}
export interface Paged<T> {
  data: T[];
  pageInfo: PageInfo;
}

// --- Webinars ---
export type WebinarDto = Ok<"/v1/webinars", "get">[number];
export type WebinarRole = WebinarDto["role"];
export type CreateWebinarBody = Body<"/v1/webinars", "post">;
export type PatchWebinarBody = Body<"/v1/webinars/{id}", "patch">;
export type WebinarsQuery = NonNullable<paths["/v1/webinars"]["get"]["parameters"]["query"]>;
export type TagRuleDto = Ok<"/v1/webinar-tag-rules", "get">[number];
export type CreateTagRuleBody = Body<"/v1/webinar-tag-rules", "post">;
export type PatchTagRuleBody = Body<"/v1/webinar-tag-rules/{id}", "patch">;
export type TagPrefixFormat = NonNullable<CreateTagRuleBody["prefixFormat"]>;
export type PreviewTagBody = Body<"/v1/webinar-tag-rules/preview", "post">;
export type PreviewTagResponse = Ok<"/v1/webinar-tag-rules/preview", "post">;

// --- Outbound webhooks & events ---
export type WebhookSubscriptionDto = Ok<"/v1/webhook-subscriptions", "get">[number];
export type WebhookEventType = WebhookSubscriptionDto["events"][number];
export type CreateWebhookBody = Body<"/v1/webhook-subscriptions", "post">;
export type CreatedWebhookResponse = Ok<"/v1/webhook-subscriptions", "post", 201>;
export type PatchWebhookBody = Body<"/v1/webhook-subscriptions/{id}", "patch">;
export type WebhookTestResponse = Ok<"/v1/webhook-subscriptions/{id}/test", "post">;
export type DeliveriesPage = Ok<"/v1/webhook-subscriptions/{id}/deliveries", "get">;
export type WebhookDeliveryDto = DeliveriesPage["data"][number];
export type EventCatalogue = Ok<"/v1/events/catalogue", "get">;
export type EventsPage = Ok<"/v1/events", "get">;
export type DomainEventDto = EventsPage["data"][number];
export type EventsQuery = NonNullable<paths["/v1/events"]["get"]["parameters"]["query"]>;

// --- API keys ---
export type ApiKeyDto = Ok<"/v1/api-keys", "get">[number];
export type CreateApiKeyBody = Body<"/v1/api-keys", "post">;
export type CreatedApiKeyResponse = Ok<"/v1/api-keys", "post", 201>;
export type PatchApiKeyBody = Body<"/v1/api-keys/{id}", "patch">;

// --- Custom fields, tags, courses ---
export type PatchCustomFieldBody = Body<"/v1/custom-fields/{id}", "patch">;
export type PatchTagBody = Body<"/v1/tags/{id}", "patch">;
export type DeleteTagResponse = Ok<"/v1/tags/{id}", "delete">;
export type CreateCourseBody = Body<"/v1/courses", "post">;
export type PatchCourseBody = Body<"/v1/courses/{id}", "patch">;

// --- Settings & audit ---
export type GoogleSheetsSettings = Ok<"/v1/settings/google-sheets", "get">;
export type GoogleSheetsBody = Body<"/v1/settings/google-sheets", "put">;
export type GoogleSheetsTest = Ok<"/v1/settings/google-sheets/test", "post">;
export type AuditPage = Ok<"/v1/audit-log", "get">;
export type AuditEntryDto = AuditPage["data"][number];
export type AuditQuery = NonNullable<paths["/v1/audit-log"]["get"]["parameters"]["query"]>;

// --- Exports ---
export type ExportStatus = ExportDto["status"];
