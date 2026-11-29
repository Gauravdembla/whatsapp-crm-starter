# contacts module

The contacts core: CRUD, keyset listing, search, the filter DSL, sub-resources (notes, activities, enrolments, personal information) and campaign-usage bookkeeping. Custom-field storage is transparent everywhere: a key resolves through the `custom-fields` registry to either a promoted column (`lead_source`, `city`, …) or `attributes->>'key'`.

## Files

| File | Role |
|---|---|
| `routes.ts` | `/contacts` endpoints; mounts `sub-routes.ts` and `campaign-usage.ts` |
| `service.ts` | create / get / lookup / patch / delete / restore / tags; re-exports `compileFilter`, `resolveTarget`, `iterateTargetIds` |
| `listing.ts` | keyset `pageQuery`/`runPage`, list predicate, `resolveTarget` + `iterateTargetIds` |
| `filter-compiler.ts` | DSL → Drizzle `SQL`, predicates ordered cheapest-first |
| `search.ts` | `q` predicate (phone prefix / E.164 / email prefix / name prefix / trigram) — every branch index-backed |
| `counts.ts` | `estimate` (EXPLAIN plan rows or `contact_counts`), `exact` (5 s `statement_timeout`), `none` |
| `custom-values.ts` | `customFields` payload → column patch + jsonb merge/remove, typed coercion, diff for activities |
| `dto.ts` | row → DTO (E.164 + legacy digits, tags, custom fields with sensitive masking) |
| `activities.ts` | `recordActivities` used by contacts and suppressions |
| `events.ts` | `contact.*` outbox events: `contactSummary` payload, `emitTagEvents`/`emitUpdateEvents` for single contacts, `emitBulkEvent` (one event per chunk with `contactIds[]`) for bulk ops and imports |

## Filter DSL (`POST /contacts/query`)

```json
{ "where": { "and": [
    { "field": "lifecycle", "op": "eq", "value": "lead" },
    { "field": "cf.lead_source", "op": "in", "value": ["facebook", "google"] },
    { "or": [ { "field": "tags", "op": "has_any", "value": ["AOE - Gold Members"] },
              { "field": "cf.webinar_tag", "op": "starts_with", "value": "21Sep" } ] },
    { "field": "wa_exported", "op": "eq", "value": false }
  ] },
  "sort": "-created_at", "limit": 50, "count": "estimate", "fields": ["id", "name", "phone", "cf.lead_source"] }
```

- Fields: `id, name, email, phone, lifecycle, tags, suppressed, wa_exported, wa_batch_label, last_wa_export_at, created_at, updated_at, cf.<key|label>`.
- Ops: `eq neq in not_in contains not_contains starts_with ends_with is_empty is_not_empty exists not_exists gt gte lt lte between`; tags: `has_any has_all has_none is_empty is_not_empty` (EXISTS on `contact_tags`, by name or id).
- Limits: nesting ≤ 3 groups, ≤ 20 conditions, ≤ 1000 values per list.
- jsonb values are cast per definition type (`numeric`, `date`, `timestamptz`, `boolean`); string `eq` uses `attributes @> {...}` and `exists` uses `attributes ? key` so the GIN index applies. `name`/`email` `eq`/`starts_with` are case-insensitive; `contains` on them is ANDed with a trigram `search_text ILIKE` so the GIN index prunes first.
- Predicates in an `and` are emitted cheapest-first: key/flag columns → promoted columns → tags → jsonb → ILIKE scans.

Pagination is keyset only (`(sort key, id)` row comparison); `-created_at` is served by `contacts_list_ix`. Cursors are bound to the sort they were issued for.

## Reusing the compiler from bulk ops / imports

```ts
import { compileFilter, resolveTarget, iterateTargetIds, type BulkTarget } from '../contacts/service.js';
import { customFieldRegistry } from '../custom-fields/registry.js';

const resolver = await customFieldRegistry(app).load();
const target: BulkTarget = body.ids ? { ids: body.ids } : { where: body.where };
const predicate = resolveTarget(target, resolver);          // SQL over live contacts (deleted_at is null included)

// a) chunked id stream for a job (5k ids per chunk, keyset on id)
for await (const ids of iterateTargetIds(app.db, predicate)) {
  await app.db.update(contacts).set({ lifecycle: 'customer' }).where(sql`${contacts.id} = any(${pgArray(ids, 'uuid')})`);
}
// b) or a single statement when the change is cheap
await app.db.update(contacts).set({ waBatchLabel: 'x' }).where(predicate);
// c) preview size before enqueueing
const { count } = await countContacts(app.db, { mode: 'estimate', where: predicate });
```

`compileFilter(node, resolver)` alone returns `{ where, cost, conditions }` if you need the predicate without the `deleted_at` guard. `resolveTarget` throws `badRequest` for invalid filters, so validate before enqueueing. Always bind arrays with `lib/sql.ts#pgArray` — a bare array inside a `sql` template is spliced, not bound.

## Invariants worth knowing

- Phones are stored E.164 (`phone_e164`) plus `phone_national`; `whatsapp_e164` is set only when it differs from the phone. Emails are lowercased (`email_raw` keeps the input).
- Create/patch refuse suppressed identities (`409 contact_suppressed`) and duplicate identities (`409 contact_exists` with `existingId`); `POST /contacts?upsert=true` merges into the existing row instead.
- `suppressed_at` is a cache maintained by the suppressions service (single code path for add/remove/`syncContact`); never set it directly.
- Sensitive custom fields (`is_sensitive`) are masked as `••••••` for non-admins; sending the mask back in a patch is a no-op.
- `mark`/`reset` campaign usage keep `wa_export_count`, `last_wa_export_at`, `wa_batch_label` in sync; the `contacts_fresh_ix` predicate (`GET /contacts/fresh-count`) depends on them.
