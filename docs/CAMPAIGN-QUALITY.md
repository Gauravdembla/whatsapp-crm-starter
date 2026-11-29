# Campaign quality: cooldown, deliverability and engagement

Design note for the six requirements raised on 22 September 2026. Three of them are already built
and working. Five need building. This records what exists, what is missing, and the recommended
behaviour for each.

## Already built, no work needed

**Unsubscribes leave the pool automatically.** An inbound reply is parsed in
`apps/api/src/modules/meta-webhooks/process.ts`. Opt-out text or an opt-out button payload writes
a suppression row, stamps `contacts.suppressed_at`, and the fresh-data predicate in
`apps/api/src/modules/contacts/campaign-usage.ts` excludes suppressed contacts. A person who
unsubscribes disappears from the download pool on the next export, with no manual step.

**Per-number delivery tracking.** `campaign_recipients` holds one row per recipient with its
status, the Meta error code, title and detail, and separate timestamps for sent, delivered, read
and failed. `message_events` keeps every status transition. `contact_message_stats` keeps
per-contact totals for sent, delivered, read, failed, plus the last inbound reply time.

**Button replies are captured.** `inbound_messages` stores the button text, the button payload id,
the full Meta payload and the matched contact. A reply of "Yes, I want to attend" is already
recorded against the contact today.

## Gap 1: cooldown between campaigns

Today a lead that has been exported once is never fresh again. There is no time window. The rule
lives in the `freshPredicate` and in the partial index `contacts_fresh_ix`, which is defined
`where last_wa_export_at is null`.

**Recommended rule: engagement-tiered, not a single number.**

| Contact's recent behaviour | Minimum gap | Ceiling per 30 days |
|---|---|---|
| Read or replied in the last 30 days | 3 days | 8 |
| Delivered but never read | 10 days | 4 |
| Never delivered, or no engagement in 90 days | 30 days, or park entirely | 2 |

Seven days is the right figure for cold leads if a single number is preferred over tiers. The
reason is arithmetic rather than theory: with roughly two million leads, a seven day cooldown
still allows about 287,000 sends a day without ever repeating a person. Volume is not the
constraint. Frequency is what drives blocks and reports, and those drive the per-number quality
rating that decides how much can be sent at all.

The three day figure for engaged contacts is set deliberately so that the normal weekly rhythm
needs no exception. Wednesday to Saturday is three days and Wednesday to Sunday is four, so a
weekend retarget of people who read or replied on Wednesday is ordinary behaviour rather than an
override. The matching ceiling of eight per thirty days allows about two sends a week to that
group, which is what the weekly rhythm actually costs.

Frequency follows engagement on purpose. Blocks and reports come disproportionately from people
who never wanted the message in the first place, so the people safe to message often are exactly
the people who respond.

**Implementation note.** The existing partial index cannot serve a time-window query, because it
only indexes rows where the export timestamp is null. A new partial index on `last_wa_export_at`
is required, created concurrently so the live table is not locked.

### Two audiences, two paths

These are different flows and the cooldown applies differently to each.

- **The daily blast** draws from the fresh pool. Cooldown and ceiling both apply as above.
- **A retarget of a past send**, such as Saturday's follow-up to Wednesday's batch, is not a fresh
  download at all. It is a segment over contacts already known: filter on the batch label from
  Wednesday, narrowed to people who read or replied. The tiers above are set so this needs no
  override.

The batch label side of that already works. Every export stamps a label and the contact filter can
already select on it. The engagement side does not: `contact_message_stats` holds read, delivered,
failed and last inbound reply per contact, but none of those are exposed as filter fields yet.
Adding them is what makes the weekend audience a real retarget rather than a repeat blast, and it
is a prerequisite for this whole pattern.

### The override, for genuine exceptions

A campaign may carry an explicit cooldown override. It requires a stated reason, it is written to
the audit log with the user who set it, and it is bounded:

- It can lower the gap but never below 24 hours.
- It cannot raise the 30 day ceiling for the cold and delivered-not-read tiers.
- It can never override suppression, the unreachable mark, or a sender's daily limit.

If overrides start appearing routinely, that is a signal the tiers are wrong and should be
changed, not a signal to keep overriding.

## Gap 2: classifying failures

Error codes are stored but never classified. The distinction matters more than it sounds, because
treating all failures the same would delete good leads.

| Meta error | Meaning | Whose fault | What to do |
|---|---|---|---|
| 131026 | Message undeliverable, usually not a WhatsApp user | recipient | count toward unreachable |
| 131049 | Per-user marketing cap, Meta is protecting the user | neither | **never count as a bad number**, retry later |
| 131047 | Re-engagement required, outside the session window | ours | fix the template or flow |
| 132000 to 132999 | Template problems, paused or mismatched parameters | ours | fix, affects everyone |
| 133000 to 133999, 131031 | Account or number restricted | ours | pause that sender |
| 130429 | Rate limit | ours | slow down and retry |

The one to be careful with is 131049. It looks like a failure and is not. Meta returns it when it
decides a given user has received too much marketing recently. Removing those contacts would
delete exactly the people Meta is throttling rather than the people who cannot be reached.

## Gap 3: retiring genuinely unreachable numbers

Recommended rule: three consecutive 131026 results with no successful delivery in between marks a
contact unreachable. Unreachable contacts leave the fresh pool but are never deleted, because the
number may belong to a real customer who later installs WhatsApp, and because deletion destroys
the record of why they left.

Counting consecutive failures needs one new column, since only lifetime totals are kept today.

## Gap 4: turning replies into targets

The reply is captured but nothing acts on it. Recommended: a configurable mapping from a button
payload id to a tag, applied when the inbound message is processed, plus a domain event so n8n and
ad platforms can pick it up in near real time.

That turns "Yes, I want to attend" into a tag on the contact, which is immediately filterable and
segmentable with the machinery already built, and exportable as a custom audience.

## Gap 5: Zoom attendance

Nothing exists. Recommended shape:

- A server-to-server OAuth app in Zoom, credentials stored encrypted like every other secret.
- A job that runs 60 minutes after a webinar ends and pulls both the registrants list and the past
  participants report. The delay matters, because Zoom's participant report is not complete the
  moment the session closes.
- Match on email first, then phone.
- Store per contact and per webinar: registered, joined, minutes attended, and percentage of the
  session watched.
- Derive three segments: no-show, partial, and full attendance.

No-show versus attended is the highest-value split available for retargeting, and it is the one
piece of engagement data that does not come from WhatsApp at all.

## Gap 6: customers leaving the lead pool

Half of this already works. `contacts.lifecycle` has three values, lead, customer and
webinar_lead, and the fresh-data predicate selects `lifecycle = 'lead'`. The moment a contact
becomes a customer they stop appearing in lead downloads, with no rule to write.

What is missing is the trigger. Nothing tells the CRM that someone paid.

**Available on day one, with no new code.** The payment provider or the webinar platform fires a
webhook into n8n or Flowmattic, which calls the existing contact update endpoint with an API key
and sets the lifecycle to customer. This works with what is deployed today.

**Better, and small.** One purpose-built endpoint that accepts a payment event, matches on phone
then email, sets the lifecycle, writes an enrolment row against the course with the provider's own
reference in `external_ref`, records an activity, and emits a domain event. One call instead of
three, properly audited, and idempotent on the provider's reference so a retried webhook does not
double-count.

Two design points worth settling now.

**Customer should not mean never contact again.** Customers leave the lead pool, which is what you
want for webinar invites, but they remain a targetable audience for course updates, reminders and
upsells. That is already the behaviour, since only the fresh pool filters on lifecycle.

**A single lifecycle flag is coarse.** Someone who bought one programme is still a valid prospect
for a different one. Once more than one product is sold, "customer" as a global flag will start
blocking legitimate campaigns. The `enrolments` table is the finer-grained answer: target on
"has not enrolled in course X" rather than on lifecycle alone. Not needed on day one, but the
table is already there for when it is.

## Gap 7: an AI layer for choosing the audience

Worth doing, and worth being precise about, because three different things get called AI here and
only two of them belong in this system.

**A deterministic engagement score.** Computed nightly per contact from delivery, read and reply
history, recency, webinar attendance and purchases. It feeds the cooldown tiers and ranks the
audience for each send. It is explainable, auditable, costs nothing to run, and will deliver most
of the value on this list. This is the right first step.

**A propensity model trained on real outcomes.** Once there are enough labelled results, meaning
who attended and who paid, a model that predicts those from the same features is genuinely
valuable at two million contacts. It needs a few months of clean data first, which does not exist
yet.

**A language model deciding per contact.** The wrong tool. At this scale it is slow, expensive and
non-deterministic, and it cannot answer the one question that matters when a campaign goes wrong,
which is why a particular person was or was not messaged.

Where a language model is the right tool:

- **Turning a sentence into an audience.** The contact filter is already a structured language.
  "Everyone who attended a webinar in the last sixty days and has not bought" compiles into a
  filter the operator reviews before sending. The output is an auditable filter, not a hidden
  decision.
- **Explaining results.** Asking why Tuesday's campaign underperformed, over the stats that exist.
- **Writing and varying message copy** within approved templates.

**Prerequisites before any of it.** Engagement fields are not yet filterable, failures are not
classified, there is no Zoom attendance and no payment signal. A model built on that would be
guessing confidently, which is worse than not having it. Finish the data, then score, then model.

**One safety rule.** No automated audience sends without a person approving the audience and its
size, at least for the first few months. A bad automated send costs sender numbers, and a burned
number takes weeks to replace.

## Recommended order of work

Cut-over is 6 to 8 October. Building all of this first would delay it, and most of it needs real
webhook traffic to tune.

1. **Before cut-over:** the cooldown with its index, the engagement filter fields, and the
   payment-to-customer trigger through n8n. Daily sending starts on day one, so the frequency rule
   and the customer exclusion both have to be right from the first campaign.
2. **Immediately after cut-over:** failure classification and the unreachable rule, tuned against
   the first week of real Meta responses.
3. **Then:** button payload to tag mapping, and the purpose-built payment endpoint.
4. **Then:** Zoom attendance.
5. **Then:** the nightly engagement score, once the three data sources above are flowing.
6. **Later, once there are months of outcomes:** natural-language audience building, and a
   propensity model.
