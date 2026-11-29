# WhatsApp Campaign CRM — API reference

Base URL: `https://api.crm.example.com`
Interactive docs: `https://api.crm.example.com/docs`
Machine-readable: `https://api.crm.example.com/v1/openapi.json`

**Postman:** import `docs/crm.postman_collection.json` (165 requests, folders per area, auth and example bodies pre-filled) and `docs/crm.postman_environment.json`, then paste your key into the `apiKey` variable. Regenerate after API changes with `node tools/postman/build.mjs`.

165 endpoints. Everything below is versioned under `/v1`.

---

## Authenticating

External systems use an **API key**. Create one in the dashboard under **Automation → API keys**, choose its scopes, and copy the key once at creation.

```
x-api-key: aoe_live_xxxxxxxxxxxxxxxxxxxxxxxx
```

`Authorization: Bearer aoe_live_...` works too. Staff sessions use a JWT from `POST /v1/auth/login`; ignore that for integrations.

### Scopes

| Scope | Grants |
|---|---|
| `contacts:read` | read contacts, search, lookup |
| `contacts:write` | create and update contacts, tags, notes |
| `contacts:bulk` | bulk tag, edit, delete, suppress |
| `suppressions:write` | add to or remove from the do-not-contact list |
| `campaigns:read` | read campaigns, connections, templates, batches |
| `campaigns:write` | create, trigger and cancel campaigns |
| `connections:write` | manage WhatsApp sender numbers |
| `webinars:read` | read the current webinar |
| `exports:write` | request exports |
| `usage:write` | mark numbers as sent a campaign (Google Sheets Apps Script) |
| `all` | everything above |

Keys are rate limited per key (default 600 requests/minute). Exceeding it returns `429` with a `retry-after` header.

### Errors

Every error is `application/problem+json`:

```json
{ "type": "https://aoe.crm/errors/contact_exists", "title": "contact_exists",
  "status": 409, "detail": "A contact with this phone already exists",
  "requestId": "0199c4d2-..." }
```

Quote `requestId` when reporting a problem. Mutating calls accept an `Idempotency-Key` header.

### Conventions

- **Phones** are accepted in any format and normalised to E.164 (`+919876543210`). Responses carry both `phone` (E.164) and `phoneLegacy` (12 digits, no plus) so you can feed either.
- **Dates** are ISO-8601 UTC. The dashboard displays them in IST.
- **Lists** use keyset pagination, never offsets: pass `cursor` from `pageInfo.nextCursor` and `limit` (max 500). Counts are estimates unless you ask for `count=exact`.
- **Long work** (bulk operations, imports, exports) returns `202` with a `jobId`. Poll `GET /v1/jobs/{id}` for progress.

---

## The endpoints you will actually use

### Create or update a lead

```bash
curl -X POST https://api.crm.example.com/v1/contacts?upsert=true \
  -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{
    "name": "Priya Sharma",
    "phone": "9876543210",
    "email": "priya@example.com",
    "lifecycle": "lead",
    "tags": ["AOE - Gold Members"],
    "customFields": { "lead_source": "Facebook", "utm_campaign": "sep_webinar", "city": "Pune" }
  }'
```

`?upsert=true` updates the existing person instead of returning `409`. Without it, a duplicate phone or email returns `409` with `existingId`. A number on the suppression list returns `409 contact_suppressed`. Unknown custom field keys are rejected unless you pass `?createUnknownFields=true`.

### Find someone

```bash
curl "https://api.crm.example.com/v1/contacts/lookup?phone=9876543210" -H "x-api-key: $KEY"
```

### Search and filter

`GET /v1/contacts?lifecycle=lead&q=priya&tag=AOE%20-%20Gold%20Members&limit=50&cursor=`

For anything more complex, `POST /v1/contacts/query` takes a filter object:

```json
{ "where": { "and": [
    { "field": "lifecycle", "op": "eq", "value": "lead" },
    { "field": "cf.lead_source", "op": "contains", "value": "Facebook" },
    { "field": "wa_exported", "op": "eq", "value": false } ] },
  "fields": ["id","name","phone","cf.lead_source"], "limit": 100 }
```

Operators: `eq, neq, in, not_in, contains, not_contains, starts_with, ends_with, is_empty, is_not_empty, exists, not_exists, gt, gte, lt, lte, between`. Tag operators: `has_any, has_all, has_none`. Any custom field is addressable as `cf.<key>`.

### Suppress someone (opt-out)

```bash
curl -X POST https://api.crm.example.com/v1/suppressions \
  -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{ "phone": "9876543210", "reason": "Unsubscribed via website" }'
```

Bulk: `POST /v1/suppressions/bulk` with up to 1,000 entries. Check before sending: `GET /v1/suppressions/check?phone=`.

### Send dates from a Google Sheet (last send, mark as sent)

For campaigns sent outside the CRM from a sheet. `tools/apps-script/crm-usage.gs` is a ready Apps Script that adds a **CRM** menu to any sheet; these are the two calls it makes.

```bash
# When was each number last sent anything, and may it be messaged? Up to 5,000 numbers per call,
# any spelling; the answer keeps the sheet's order and spelling. Changes nothing.
curl -X POST https://api.crm.example.com/v1/contacts/usage/lookup \
  -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{ "phones": ["98765 43210", "+91 9876543211", "09876543212"] }'
# → { rows: [{ phone, status: ok|unsubscribed|customer|not_in_crm|invalid, name, leadSource, lastSentAt, lastLabel, sendsLast30Days }], counts }

# After the campaign went out: stamp these numbers with the send, exactly as a daily run does, so
# cooldown, "skip messaged in the last N days" and Campaigns → Data usage all count it.
curl -X POST https://api.crm.example.com/v1/contacts/usage/mark \
  -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{ "phones": ["98765 43210", "+91 9876543211"], "label": "02-10-2026 - 11 AM" }'
# → { marked, alreadyMarked, unsubscribed, notInCrm, invalid, unsubscribedPhones }
```

`mark` needs the `usage:write` scope and is safe to repeat: a number already stamped with that label on that day is left alone. Unsubscribed numbers are stamped too (the record must say what was sent) but come back in `unsubscribedPhones` so the sheet can show them. Pass `sentAt` (ISO date) to record a send from an earlier day.

### Create and fire a campaign

```bash
curl -X POST https://api.crm.example.com/v1/campaigns \
  -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{
    "name": "Batch-1-23-09-2026-AOEWEB",
    "batchLabel": "Batch-1-23-09-2026-AOEWEB",
    "connectionName": "918201132173-WABA",
    "templateName": "aoe_web_ivt_long_2025",
    "bodyParams": ["{{contact.name}}", "Today", "11:00 AM"],
    "scheduleType": "scheduled",
    "scheduledAt": "2026-09-23T05:30:00Z"
  }'
```

Then, by name so a spreadsheet can drive it:

- `POST /v1/campaigns/by-name/{name}/trigger-now`
- `POST /v1/campaigns/by-name/{name}/cancel`
- `GET  /v1/campaigns/by-name/{name}` — status plus sent, delivered, read and failed counts

See `docs/GOOGLE_SHEETS.md` for a ready-made Apps Script.

Merge tokens available inside `bodyParams`: `{{contact.name}}`, `{{contact.email}}`, `{{contact.phone}}`, `{{contact.cf.<key>}}`, `{{batch.label}}`, plus the legacy `{{name}}`, `{{email}}`, `{{whatsappMobile}}`.

### Daily batch workflow

| Step | Call |
|---|---|
| How many fresh leads remain | `GET /v1/fresh-count` |
| Reserve them into batches | `POST /v1/batch-runs` `{count, batchSize, labelSuffix}` |
| Allocate sender numbers | `POST /v1/batch-runs/{id}/allocate` |
| Create one campaign per batch | `POST /v1/batch-runs/{id}/create-campaigns` |
| Push to Google Sheets or CSV | `POST /v1/batch-runs/{id}/export` |
| Which numbers were used recently | `GET /v1/connections/usage` |

### Current webinar

`GET /v1/webinars/current?programCode=AOE` — returns the webinar with `startsAt` plus legacy-shaped fields so existing automations keep working.

---

## Full endpoint list

| Area | Count | Notable |
|---|---|---|
| Contacts | 11 | CRUD, lookup, filter query |
| Contact sub-resources | 15 | notes, activities, enrolments, personal information, campaign usage |
| Bulk operations | 5 | tag, edit, lifecycle, suppress, delete |
| Campaigns | 21 | create, submit, pause, cancel, resend-failed, live stream, reports |
| Batches | 10 | runs, allocate, create-campaigns, export |
| Connections | 10 | senders, templates, sync, usage |
| Suppressions | 5 | single, bulk, check |
| Imports and exports | 10 | CSV upload, mapping, apply, download |
| Webhooks | 9 | subscriptions, deliveries, redeliver, Meta receiver |
| Webinars | 13 | webinars and tag rules |
| Custom fields, tags, courses | 16 | reference data |
| Users, API keys, audit, settings | 14 | administration |
| Jobs | 3 | progress and cancellation |

Browse them all at `https://api.crm.example.com/docs`.

---

## Receiving events (outbound webhooks)

Create a subscription in **Automation → Webhooks**, or by API. Every delivery is signed:

```
X-AOE-Event: contact.created
X-AOE-Delivery: 0199c4d2-...
X-AOE-Timestamp: 1790123456
X-AOE-Signature: v1=<hex hmac_sha256(secret, timestamp + "." + body)>
```

Verify by recomputing the HMAC over `timestamp + "." + rawBody` with your subscription secret. Reject anything older than five minutes.

Body:

```json
{ "id": "…", "type": "contact.created", "occurredAt": "2026-09-23T05:30:00Z", "data": { } }
```

Failed deliveries retry after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours, then stop. Twenty consecutive failures disable the subscription. Respond `2xx` quickly and do the work asynchronously.

Available event types: `GET /v1/events/catalogue`. Past events: `GET /v1/events`.

---

## Testing with webhook.site

1. Open webhook.site and copy your unique URL.
2. In **Automation → Webhooks**, create a subscription with that URL and tick the events you want.
3. Press **Test** to send a ping, then watch real events arrive.

`GET /v1/webhook-subscriptions/{id}/deliveries` shows every attempt with its response code and duration, and you can redeliver any of them.
