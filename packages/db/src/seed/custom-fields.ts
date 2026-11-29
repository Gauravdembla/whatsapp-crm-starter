/** The 36 custom field definitions found in the old CRM, plus storage decisions (11 promoted to columns). */
export interface SeedCustomField {
  label: string; key: string; type?: 'string' | 'number' | 'date' | 'datetime' | 'boolean';
  storage: 'column' | 'jsonb'; columnName?: string; showInTable?: boolean; isSensitive?: boolean; aliases?: string[];
}
export const SEED_CUSTOM_FIELDS: SeedCustomField[] = [
  { label: 'Lead Source', key: 'lead_source', storage: 'column', columnName: 'lead_source', showInTable: true },
  { label: 'Primary Lead Source', key: 'primary_lead_source', storage: 'column', columnName: 'primary_lead_source' },
  { label: 'UTM Source', key: 'utm_source', storage: 'column', columnName: 'utm_source' },
  { label: 'UTM Medium', key: 'utm_medium', storage: 'column', columnName: 'utm_medium' },
  { label: 'UTM Campaign', key: 'utm_campaign', storage: 'column', columnName: 'utm_campaign' },
  { label: 'UTM Content', key: 'utm_content', storage: 'column', columnName: 'utm_content' },
  { label: 'UTM Term', key: 'utm_term', storage: 'column', columnName: 'utm_term' },
  { label: 'Clid Type', key: 'clid_type', storage: 'column', columnName: 'clid_type' },
  { label: 'Clid Value', key: 'clid_value', storage: 'column', columnName: 'clid_value' },
  { label: 'Agency Name', key: 'agency', storage: 'column', columnName: 'agency', aliases: ['Agency'] },
  { label: 'City', key: 'city', storage: 'column', columnName: 'city' },
  { label: 'Webinar Tag', key: 'webinar_tag', storage: 'jsonb' },
  { label: 'Webinar Date', key: 'webinar_date', storage: 'jsonb' },
  { label: 'Webinar Day', key: 'webinar_day', storage: 'jsonb' },
  { label: 'Webinar Time', key: 'webinar_time', storage: 'jsonb' },
  { label: 'Webinar Joining Link', key: 'webinar_joining_link', storage: 'jsonb' },
  { label: 'Webinar Registration Link', key: 'webinar_registration_link', storage: 'jsonb' },
  { label: 'WA Group Joining link', key: 'wa_group_joining_link', storage: 'jsonb' },
  { label: 'WA Group Name', key: 'wa_group_name', storage: 'jsonb' },
  { label: 'WA Group ID', key: 'wa_group_id', storage: 'jsonb' },
  { label: 'WA Group Joined Status', key: 'wa_group_joined_status', storage: 'jsonb' },
  { label: 'WA Message Link', key: 'wa_message_link', storage: 'jsonb' },
  { label: 'WA Status Link', key: 'wa_status_link', storage: 'jsonb' },
  { label: 'URL Parameters', key: 'url_parameters', storage: 'jsonb' },
  { label: 'Full Url', key: 'full_url', storage: 'jsonb' },
  { label: 'Tiny Url', key: 'tiny_url', storage: 'jsonb' },
  { label: 'address', key: 'address', storage: 'jsonb' },
  { label: 'Category', key: 'category', storage: 'jsonb' },
  { label: 'Contact ID', key: 'contact_id_external', storage: 'jsonb' },
  { label: 'Google Sheet Row ID', key: 'google_sheet_row_id', storage: 'jsonb' },
  { label: 'Tag Mango Access Token', key: 'tag_mango_access_token', storage: 'jsonb', isSensitive: true },
  { label: 'Tag Mango Fan ID', key: 'tag_mango_fan_id', storage: 'jsonb' },
  { label: 'Lead Creation Month', key: 'lead_creation_month', storage: 'jsonb', showInTable: true },
  { label: 'AOE 3 Hours Workshop Invites', key: 'aoe_3_hours_workshop_invites', storage: 'jsonb' },
  { label: 'Membership Type', key: 'membership_type', storage: 'jsonb', showInTable: true },
];
export const SEED_TAGS = ['AOE - Gold Members', 'AOE - Diamond Members', 'AOE - Platinum Members'];
