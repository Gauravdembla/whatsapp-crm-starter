-- The "GD Personal Lead" (no lead source) and "WhatsApp enquiries" (WABA-<number>) data-set choices (4 Oct 2026).
create index if not exists contacts_no_lead_source_ix on contacts (created_at, id)
  where lead_source is null and primary_lead_source is null and deleted_at is null;
create index if not exists contacts_whatsapp_enquiry_ix on contacts (created_at, id)
  where (lead_source like 'WABA-%' or primary_lead_source like 'WABA-%') and deleted_at is null;
