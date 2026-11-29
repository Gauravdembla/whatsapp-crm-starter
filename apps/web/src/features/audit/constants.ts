/** Where an audit row's entity can be opened in the dashboard; null keeps it as plain text. */
export function entityHref(entityType: string | null, entityId: string | null): string | null {
  if (!entityType || !entityId) return null;
  switch (entityType) {
    case "contact":
      return `/contacts/${entityId}`;
    case "campaign":
      return `/campaigns/${entityId}`;
    case "connection":
      return `/connections/${entityId}`;
    case "batch":
    case "batch_run":
      return `/batches/${entityId}`;
    case "webhook_subscription":
      return `/automation/webhooks/${entityId}`;
    case "webhook_delivery":
      return null;
    case "webinar":
      return "/webinars";
    case "webinar_tag_rule":
      return "/webinars/tag-rules";
    case "api_key":
      return "/automation/api-keys";
    case "custom_field":
      return "/settings/custom-fields";
    case "tag":
      return "/settings/tags";
    case "course":
      return "/settings/courses";
    case "user":
      return "/settings/team";
    case "integration_settings":
      return "/settings/integrations";
    case "job":
      return `/jobs?job=${entityId}`;
    default:
      return null;
  }
}

export const KNOWN_ENTITY_TYPES = [
  "contact", "campaign", "connection", "batch_run", "batch", "webhook_subscription", "webhook_delivery", "webinar", "webinar_tag_rule",
  "api_key", "custom_field", "tag", "course", "user", "integration_settings", "job", "suppression", "import",
] as const;
