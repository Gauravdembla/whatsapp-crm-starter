import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { createConnection, fakeProvider, insertTemplate, phone, q, runJob, seedAdmin, seedContacts, VALID_PARAMS } from './messaging-helpers.js';
import { hmacSha256Hex } from '../src/lib/crypto.js';
import { QUEUES } from '../src/plugins/boss.js';
import { pumpConnection } from '../src/jobs/connection-pump.js';
import { processInboxRow } from '../src/modules/meta-webhooks/process.js';
import { checkReplyOptOut } from '../src/jobs/reply-optout-check.js';
import { fakeFetch, restoreFetch, json } from './platform-helpers.js';

const SECRET = 'meta-app-secret-xyz';

describe('meta webhooks', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;
  let conn: { id: string; name: string };
  let phoneNumberId: string;
  let wamids: Map<string, string>;

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    fakeProvider();
    H = (await seedAdmin(ctx.app)).headers;
    phoneNumberId = 'pn-webhook-1';
    conn = await createConnection(ctx.app, H, 'Sender W', phoneNumberId);
    const templateId = await insertTemplate(ctx.app, conn.id);
    const ma = await ctx.app.inject({ method: 'POST', url: '/v1/meta-apps', headers: H, payload: { slug: 'aoe-main', name: 'AOE Main', appId: '123', appSecret: SECRET, verifyToken: 'verify-me-please' } });
    expect(ma.statusCode, ma.body).toBe(201);
    expect(ma.json().webhookUrl).toContain('/v1/webhooks/meta/aoe-main');
    expect(ma.body).not.toContain(SECRET);
    await seedContacts(ctx.app, 5);
    const c = await ctx.app.inject({ method: 'POST', url: '/v1/campaigns', headers: H, payload: { name: 'WH Camp', connectionId: conn.id, templateId, ...VALID_PARAMS, audience: { type: 'phones', phones: [0, 1, 2].map((i) => ({ phone: phone(i) })) }, submit: true } });
    await runJob(ctx.app, QUEUES.campaignStart, { campaignId: c.json().id });
    await runJob(ctx.app, QUEUES.campaignMaterialize, { campaignId: c.json().id });
    await pumpConnection(ctx.app, conn.id);
    wamids = new Map((await q<{ phone_e164: string; wamid: string }>(ctx.app, `select phone_e164, wamid from campaign_recipients`)).map((r) => [r.phone_e164, r.wamid]));
  });

  const statusPayload = (statuses: Record<string, unknown>[], messages: Record<string, unknown>[] = []) => ({
    object: 'whatsapp_business_account',
    entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '919045263324', phone_number_id: phoneNumberId }, statuses, messages } }] }],
  });
  const post = async (payload: unknown, sign = true) => {
    const raw = JSON.stringify(payload);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (sign) headers['x-hub-signature-256'] = `sha256=${hmacSha256Hex(SECRET, raw)}`;
    return ctx.app.inject({ method: 'POST', url: '/v1/webhooks/meta/aoe-main', headers, payload: raw });
  };
  const processAll = async () => {
    const rows = await q<{ id: string }>(ctx.app, `select id from webhook_inbox where processed_at is null and signature_valid order by id`);
    for (const r of rows) await processInboxRow(ctx.app, Number(r.id));
  };
  const recipient = async (p: string) => (await q<{ status: string; delivered_at: Date | null; read_at: Date | null; error_code: number | null }>(ctx.app, `select status, delivered_at, read_at, error_code from campaign_recipients where phone_e164 = $1`, [p]))[0]!;

  it('verifies the subscription handshake', async () => {
    const ok = await ctx.app.inject({ method: 'GET', url: '/v1/webhooks/meta/aoe-main?hub.mode=subscribe&hub.verify_token=verify-me-please&hub.challenge=12345' });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('12345');
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/webhooks/meta/aoe-main?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1' })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/webhooks/meta/nope?hub.mode=subscribe&hub.verify_token=verify-me-please&hub.challenge=1' })).statusCode).toBe(403);
  });

  it('rejects unsigned payloads but keeps a record; accepts signed ones and enqueues processing', async () => {
    const bad = await post(statusPayload([]), false);
    expect(bad.statusCode).toBe(401);
    const good = await post(statusPayload([]));
    expect(good.statusCode).toBe(200);
    expect(good.body).toBe('EVENT_RECEIVED');
    const rows = await q<{ signature_valid: boolean; app_slug: string; phone_number_id: string }>(ctx.app, `select signature_valid, app_slug, phone_number_id from webhook_inbox order by id`);
    expect(rows.map((r) => r.signature_valid)).toEqual([false, true]);
    expect(rows[1]!.phone_number_id).toBe(phoneNumberId);
    const jobs = await q<{ n: number }>(ctx.app, `select count(*)::int as n from pgboss.job where name = $1 and state = 'created'`, [QUEUES.webhookInboxProcess]);
    expect(jobs[0]!.n).toBe(1);
  });

  it('accepts a relayed payload authenticated by the verify token instead of a signature', async () => {
    const raw = JSON.stringify(statusPayload([]));
    const json = { 'content-type': 'application/json' };
    const viaHeader = await ctx.app.inject({ method: 'POST', url: '/v1/webhooks/meta/aoe-main', headers: { ...json, 'x-aoe-webhook-token': 'verify-me-please' }, payload: raw });
    expect(viaHeader.statusCode, viaHeader.body).toBe(200);
    const viaQuery = await ctx.app.inject({ method: 'POST', url: '/v1/webhooks/meta/aoe-main?token=verify-me-please', headers: json, payload: raw });
    expect(viaQuery.statusCode).toBe(200);
    const wrong = await ctx.app.inject({ method: 'POST', url: '/v1/webhooks/meta/aoe-main?token=not-the-token', headers: json, payload: raw });
    expect(wrong.statusCode).toBe(401);
    const rows = await q<{ signature_valid: boolean }>(ctx.app, `select signature_valid from webhook_inbox order by id`);
    expect(rows.map((r) => r.signature_valid)).toEqual([true, true, false]);
  });

  it('a relayed status still advances its recipient, with no app secret configured', async () => {
    const noSecret = await ctx.app.inject({ method: 'POST', url: '/v1/meta-apps', headers: H, payload: { slug: 'relay', name: 'Relay only', verifyToken: 'relay-token-123456' } });
    expect(noSecret.statusCode, noSecret.body).toBe(201);
    const w0 = wamids.get(phone(0))!;
    const res = await ctx.app.inject({
      method: 'POST', url: '/v1/webhooks/meta/relay', headers: { 'content-type': 'application/json', 'x-aoe-webhook-token': 'relay-token-123456' },
      payload: JSON.stringify(statusPayload([{ id: w0, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }])),
    });
    expect(res.statusCode, res.body).toBe(200);
    await processAll();
    expect((await recipient(phone(0))).status).toBe('delivered');
  });

  describe('messages this CRM did not send', () => {
    // A real wa.team tracking blob: JSON whose `field` is itself a JSON string.
    const tracking = JSON.stringify({ field: JSON.stringify({ campaign: '', template: 'wa_reg_webinar_confirmation_v_287' }), ud: 41299, source: 'api/partners' });
    const outside = (wamid: string, status: string, to: string, extra: Record<string, unknown> = {}) =>
      statusPayload([{ id: wamid, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: to.slice(1), biz_opaque_callback_data: tracking, ...extra }]);
    const external = async (wamid: string) => (await q<{ status: string; contact_id: string | null; template_name: string | null; phone_e164: string; read_at: Date | null; sent_at: Date | null }>(
      ctx.app, `select status, contact_id, template_name, phone_e164, read_at, sent_at from external_messages where wamid = $1`, [wamid]))[0];

    it('hangs an unmatched status on the contact behind the recipient phone, with the template', async () => {
      const to = phone(4);
      await post(outside('wamid.OUTSIDE1', 'delivered', to));
      await processAll();
      const row = await external('wamid.OUTSIDE1');
      expect(row!.status).toBe('delivered');
      expect(row!.phone_e164).toBe(to);
      expect(row!.template_name).toBe('wa_reg_webinar_confirmation_v_287');
      const [contact] = await q<{ id: string }>(ctx.app, `select id from contacts where phone_e164 = $1`, [to]);
      expect(row!.contact_id).toBe(contact!.id);
      const [stats] = await q<{ delivered: number; read: number }>(ctx.app, `select delivered, read from contact_message_stats where contact_id = $1`, [contact!.id]);
      expect(stats).toMatchObject({ delivered: 1, read: 0 });
      const list = await ctx.app.inject({ method: 'GET', url: `/v1/contacts/${contact!.id}/messages`, headers: H });
      expect(list.statusCode, list.body).toBe(200);
      expect(list.json().data[0]).toMatchObject({ source: 'external', status: 'delivered', templateName: 'wa_reg_webinar_confirmation_v_287', wamid: 'wamid.OUTSIDE1' });
    });

    it('moves forward only: sent → delivered → read, and a replayed sent does not regress it', async () => {
      const to = phone(4);
      for (const st of ['sent', 'delivered', 'read']) { await post(outside('wamid.OUTSIDE2', st, to)); await processAll(); }
      expect((await external('wamid.OUTSIDE2'))!.status).toBe('read');
      await post(outside('wamid.OUTSIDE2', 'sent', to));
      await processAll();
      const row = await external('wamid.OUTSIDE2');
      expect(row!.status).toBe('read');
      expect(row!.read_at).not.toBeNull();
      const [contact] = await q<{ id: string }>(ctx.app, `select id from contacts where phone_e164 = $1`, [to]);
      const [stats] = await q<{ sent: number; read: number }>(ctx.app, `select sent, read from contact_message_stats where contact_id = $1`, [contact!.id]);
      expect(stats).toMatchObject({ sent: 1, read: 1 });
    });

    it('records a failure on the timeline, and leaves an unknown number unattached', async () => {
      await post(outside('wamid.OUTSIDE3', 'failed', phone(4), { errors: [{ code: 131049, title: 'Per-user marketing limit', message: 'Not delivered' }] }));
      await post(outside('wamid.OUTSIDE4', 'delivered', '+919000000999'));
      await processAll();
      const [contact] = await q<{ id: string }>(ctx.app, `select id from contacts where phone_e164 = $1`, [phone(4)]);
      const acts = await q<{ type: string; title: string; data: Record<string, unknown> }>(ctx.app, `select type, title, data from activities where contact_id = $1`, [contact!.id]);
      expect(acts).toHaveLength(1);
      expect(acts[0]).toMatchObject({ type: 'wa_message_status', title: 'WhatsApp message failed' });
      expect(acts[0]!.data).toMatchObject({ errorCode: 131049, sentElsewhere: true });
      const orphan = await external('wamid.OUTSIDE4');
      expect(orphan!.contact_id).toBeNull();
      expect(orphan!.phone_e164).toBe('+919000000999');
    });

    it('counts a stage as reached: a message first seen as delivered still counts as sent', async () => {
      const to = phone(4);
      await post(outside('wamid.STAGE1', 'delivered', to));
      await processAll();
      const [contact] = await q<{ id: string }>(ctx.app, `select id from contacts where phone_e164 = $1`, [to]);
      const stats = async () => (await q<{ sent: number; delivered: number; read: number }>(ctx.app, `select sent, delivered, read from contact_message_stats where contact_id = $1`, [contact!.id]))[0]!;
      expect(await stats()).toMatchObject({ sent: 1, delivered: 1, read: 0 });
      const row = await external('wamid.STAGE1');
      expect(row!.sent_at).not.toBeNull();
      await post(outside('wamid.STAGE1', 'read', to));
      await processAll();
      expect(await stats()).toMatchObject({ sent: 1, delivered: 1, read: 1 });
      await post(outside('wamid.STAGE1', 'sent', to));
      await processAll();
      expect(await stats()).toMatchObject({ sent: 1, delivered: 1, read: 1 });
    });

    it('opens the message from the wa.team send acknowledgement and keeps its queue id', async () => {
      const to = phone(4);
      const ack = {
        messaging_channel: 'whatsapp',
        message: { queue_id: '359c9f59-d2ca-4886-8ae2-00de48ce5064', message_status: 'sent' },
        response: { messaging_product: 'whatsapp', contacts: [{ input: to.slice(1), wa_id: to.slice(1) }], messages: [{ id: 'wamid.ACK1', message_status: 'accepted' }] },
      };
      await post(ack);
      await processAll();
      const [opened] = await q<{ status: string; provider_ref: string; phone_e164: string }>(ctx.app, `select status, provider_ref, phone_e164 from external_messages where wamid = 'wamid.ACK1'`);
      expect(opened).toMatchObject({ status: 'queued', provider_ref: '359c9f59-d2ca-4886-8ae2-00de48ce5064', phone_e164: to });
      const [contact] = await q<{ id: string }>(ctx.app, `select id from contacts where phone_e164 = $1`, [to]);
      expect(await q(ctx.app, `select 1 from contact_message_stats where contact_id = $1`, [contact!.id])).toHaveLength(0);
      await post(outside('wamid.ACK1', 'sent', to));
      await processAll();
      const [after] = await q<{ status: string; provider_ref: string; phone_number_id: string | null; waba_id: string | null; connection_id: string | null }>(ctx.app,
        `select status, provider_ref, phone_number_id, waba_id, connection_id from external_messages where wamid = 'wamid.ACK1'`);
      expect(after).toMatchObject({ status: 'sent', provider_ref: '359c9f59-d2ca-4886-8ae2-00de48ce5064', phone_number_id: phoneNumberId, waba_id: 'waba-1' });
      // The acknowledgement carried no sender; the status callback's number is now on the row.
      expect(after!.connection_id).not.toBeNull();
    });

    it('a reply lands in the same list as the messages, marked inbound', async () => {
      const to = phone(4);
      await post(outside('wamid.THREAD1', 'read', to));
      await post(statusPayload([], [{ id: 'wamid.REPLY1', from: to.slice(1), timestamp: String(Math.floor(Date.now() / 1000)), type: 'button', button: { payload: "Yes, I'll attend", text: "Yes, I'll attend" } }]));
      await processAll();
      const [contact] = await q<{ id: string }>(ctx.app, `select id from contacts where phone_e164 = $1`, [to]);
      const list = await ctx.app.inject({ method: 'GET', url: `/v1/contacts/${contact!.id}/messages`, headers: H });
      expect(list.statusCode, list.body).toBe(200);
      const rows = list.json().data as { source: string; direction: string; status: string; text: string | null }[];
      expect(rows.map((r) => r.source)).toContain('inbound');
      const reply = rows.find((r) => r.source === 'inbound')!;
      expect(reply).toMatchObject({ direction: 'inbound', status: 'received', text: "Yes, I'll attend" });
    });

    it('a repeated callback for one of our own sends stays ours', async () => {
      const w0 = wamids.get(phone(0))!;
      const ts = String(Math.floor(Date.now() / 1000));
      for (let i = 0; i < 2; i++) {
        await post(statusPayload([{ id: w0, status: 'delivered', timestamp: ts, recipient_id: phone(0).slice(1) }]));
        await processAll();
      }
      const [n] = await q<{ n: number }>(ctx.app, `select count(*)::int as n from external_messages`);
      expect(n!.n).toBe(0);
    });

    it('finds the contacts behind a reply, by exact button label and by text', async () => {
      const reply = (to: string, wamid: string, text: string) => statusPayload([], [{
        id: wamid, from: to.slice(1), timestamp: String(Math.floor(Date.now() / 1000)), type: 'button', button: { payload: text, text },
      }]);
      await post(reply(phone(1), 'wamid.R1', "Yes, I'll attend"));
      await post(reply(phone(2), 'wamid.R2', 'Stop Messages'));
      await post(reply(phone(3), 'wamid.R3', "yes, i'll attend"));
      await processAll();
      const query = async (filter: Record<string, unknown>) => {
        const res = await ctx.app.inject({ method: 'POST', url: '/v1/contacts/query', headers: H, payload: { where: filter, fields: ['id', 'phone'] } });
        expect(res.statusCode, res.body).toBe(200);
        return (res.json().data as { phone: string }[]).map((c) => c.phone).sort();
      };
      expect(await query({ field: 'reply_text', op: 'eq', value: "Yes, I'll attend" })).toEqual([phone(1), phone(3)].sort());
      expect(await query({ field: 'reply_text', op: 'contains', value: 'attend' })).toEqual([phone(1), phone(3)].sort());
      expect(await query({ field: 'reply_text', op: 'eq', value: 'Stop Messages' })).toEqual([phone(2)]);
      expect(await query({ field: 'reply_text', op: 'is_not_empty' })).toEqual([phone(1), phone(2), phone(3)].sort());
      const none = await query({ field: 'reply_text', op: 'eq', value: 'never sent this' });
      expect(none).toEqual([]);
    });

    it('a status for one of our own campaign sends never becomes an external message', async () => {
      await post(statusPayload([{ id: wamids.get(phone(0))!, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: phone(0).slice(1) }]));
      await processAll();
      const [n] = await q<{ n: number }>(ctx.app, `select count(*)::int as n from external_messages`);
      expect(n!.n).toBe(0);
      expect((await recipient(phone(0))).status).toBe('delivered');
    });
  });

  it('treats a "Stop Messages" quick-reply button as an opt-out', async () => {
    const to = phone(4);
    const reply = (text: string, wamid: string) => statusPayload([], [{
      id: wamid, from: to.slice(1), timestamp: String(Math.floor(Date.now() / 1000)), type: 'button', button: { payload: text, text },
    }]);
    await post(reply("Yes, I'll attend", 'wamid.BTN1'));
    await processAll();
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from suppressions`))[0]!.n).toBe(0);
    await post(reply('Stop Messages', 'wamid.BTN2'));
    await processAll();
    const sup = await q<{ phone_e164: string; source: string }>(ctx.app, `select phone_e164, source from suppressions`);
    expect(sup).toHaveLength(1);
    expect(sup[0]).toMatchObject({ phone_e164: to, source: 'whatsapp_reply' });
    const [c] = await q<{ suppressed_at: Date | null }>(ctx.app, `select suppressed_at from contacts where phone_e164 = $1`, [to]);
    expect(c!.suppressed_at).not.toBeNull();
  });

  it('applies statuses monotonically: sent → delivered → read, late sent does not regress, failed records error', async () => {
    const w0 = wamids.get(phone(0))!, w1 = wamids.get(phone(1))!;
    const ts = String(Math.floor(Date.now() / 1000));
    expect((await post(statusPayload([{ id: w0, status: 'delivered', timestamp: ts, recipient_id: phone(0).slice(1), conversation: { id: 'conv1', origin: { type: 'marketing' } }, pricing: { billable: true, category: 'marketing' } }]))).statusCode).toBe(200);
    await processAll();
    expect((await recipient(phone(0))).status).toBe('delivered');
    await post(statusPayload([{ id: w0, status: 'read', timestamp: ts }, { id: w0, status: 'sent', timestamp: ts }]));
    await processAll();
    const r0 = await recipient(phone(0));
    expect(r0.status).toBe('read');
    expect(r0.read_at).not.toBeNull();
    expect(r0.delivered_at).not.toBeNull();
    await post(statusPayload([{ id: w0, status: 'delivered', timestamp: ts }]));
    await processAll();
    expect((await recipient(phone(0))).status).toBe('read');
    const events = await q<{ status: string; recipient_id: string | null }>(ctx.app, `select status, recipient_id from message_events where wamid = $1 order by id`, [w0]);
    expect(events.map((e) => e.status)).toEqual(['delivered', 'read', 'sent']);
    expect(events.every((e) => e.recipient_id !== null)).toBe(true);

    await post(statusPayload([{ id: w1, status: 'failed', timestamp: ts, errors: [{ code: 131026, title: 'Message undeliverable', message: 'Message Undeliverable.', error_data: { details: 'Not on WhatsApp' } }] }]));
    await post(statusPayload([{ id: 'wamid.unknown.1', status: 'delivered', timestamp: ts }]));
    await processAll();
    const r1 = await recipient(phone(1));
    expect(r1.status).toBe('failed');
    expect(r1.error_code).toBe(131026);
    const unknown = await q<{ recipient_id: string | null }>(ctx.app, `select recipient_id from message_events where wamid = 'wamid.unknown.1'`);
    expect(unknown[0]!.recipient_id).toBeNull();
    const stats = await q<{ read: number; delivered: number; failed: number; sent: number }>(ctx.app, `select read, delivered, failed, sent from campaign_stats`);
    expect(stats[0]).toMatchObject({ read: 1, delivered: 0, failed: 1, sent: 1 });
    const cms = await q<{ read: number; delivered: number }>(ctx.app, `select read, delivered from contact_message_stats where contact_id = (select id from contacts where phone_e164 = $1)`, [phone(0)]);
    expect(cms[0]).toMatchObject({ read: 1, delivered: 1 });
    const inbox = await q<{ processed_at: Date | null; attempts: number }>(ctx.app, `select processed_at, attempts from webhook_inbox`);
    expect(inbox.every((i) => i.processed_at !== null && i.attempts === 1)).toBe(true);
  });

  it('STOP replies create a suppression and mark the contact; other replies are recorded', async () => {
    const ts = String(Math.floor(Date.now() / 1000));
    await post(statusPayload([], [
      { from: phone(2).slice(1), id: 'wamid.in.1', timestamp: ts, type: 'text', text: { body: ' Stop ' } },
      { from: phone(3).slice(1), id: 'wamid.in.2', timestamp: ts, type: 'text', text: { body: 'Tell me more' } },
      { from: phone(4).slice(1), id: 'wamid.in.3', timestamp: ts, type: 'button', button: { payload: 'STOP', text: 'Stop' } },
      { from: phone(2).slice(1), id: 'wamid.in.1', timestamp: ts, type: 'text', text: { body: 'Stop' } },
    ]));
    await processAll();
    const sup = await q<{ phone_e164: string; source: string; contact_id: string | null }>(ctx.app, `select phone_e164, source, contact_id from suppressions order by phone_e164`);
    expect(sup.map((s) => s.phone_e164)).toEqual([phone(2), phone(4)]);
    expect(sup.every((s) => s.source === 'whatsapp_reply' && s.contact_id !== null)).toBe(true);
    const contacts = await q<{ phone_e164: string; suppressed_at: Date | null }>(ctx.app, `select phone_e164, suppressed_at from contacts where phone_e164 = any($1) order by phone_e164`, [[phone(2), phone(3), phone(4)]]);
    expect(contacts.map((c) => c.suppressed_at !== null)).toEqual([true, false, true]);
    const inbound = await q<{ wamid: string; is_opt_out: boolean; contact_id: string | null; connection_id: string }>(ctx.app, `select wamid, is_opt_out, contact_id, connection_id from inbound_messages order by wamid`);
    expect(inbound.length).toBe(3);
    expect(inbound.map((i) => i.is_opt_out)).toEqual([true, false, true]);
    expect(inbound.every((i) => i.connection_id === conn.id && i.contact_id !== null)).toBe(true);
    const cms = await q<{ last_inbound_at: Date | null }>(ctx.app, `select last_inbound_at from contact_message_stats where contact_id = (select id from contacts where phone_e164 = $1)`, [phone(3)]);
    expect(cms[0]!.last_inbound_at).not.toBeNull();
  });

  it('"stop" in any case unsubscribes at once; other typed replies wait for the AI, which decides with our message as context', async () => {
    const ts = String(Math.floor(Date.now() / 1000));
    await post(statusPayload([], [
      { from: phone(2).slice(1), id: 'wamid.ai.1', timestamp: ts, type: 'text', text: { body: 'please STOP sending these' } },
      { from: phone(3).slice(1), id: 'wamid.ai.2', timestamp: ts, type: 'text', text: { body: 'No' } },
      { from: phone(4).slice(1), id: 'wamid.ai.3', timestamp: ts, type: 'text', text: { body: 'band karo ye sab' } },
      { from: phone(5).slice(1), id: 'wamid.ai.4', timestamp: ts, type: 'text', text: { body: 'nonstop learning!' } },
      { from: phone(6).slice(1), id: 'wamid.ai.5', timestamp: ts, type: 'button', button: { payload: 'yes', text: 'Interested' } },
    ]));
    await processAll();
    const state = async () => q<{ wamid: string; is_opt_out: boolean; opt_out_check: string | null }>(ctx.app, `select wamid, is_opt_out, opt_out_check from inbound_messages order by wamid`);
    expect(await state()).toEqual([
      { wamid: 'wamid.ai.1', is_opt_out: true, opt_out_check: null },
      { wamid: 'wamid.ai.2', is_opt_out: false, opt_out_check: 'pending' },
      { wamid: 'wamid.ai.3', is_opt_out: false, opt_out_check: 'pending' },
      { wamid: 'wamid.ai.4', is_opt_out: false, opt_out_check: 'pending' },
      { wamid: 'wamid.ai.5', is_opt_out: false, opt_out_check: null },
    ]);
    const ids = new Map((await q<{ wamid: string; id: number }>(ctx.app, 'select wamid, id from inbound_messages')).map((r) => [r.wamid, Number(r.id)]));

    // Without a key nobody is unsubscribed by guesswork: the reply waits for a person.
    expect(await checkReplyOptOut(ctx.app, ids.get('wamid.ai.4')!)).toBe('unsure');

    const verdicts: Record<string, { decision: string; reason: string; interest: string; interestReason: string }> = {
      No: { decision: 'keep', reason: 'Answers the question in our message', interest: 'not_interested', interestReason: 'A plain no' },
      'band karo ye sab': { decision: 'unsubscribe', reason: 'Asks us to stop the messages', interest: 'other', interestReason: 'Wants no messages' },
    };
    const calls = fakeFetch((req) => {
      const body = JSON.parse(req.body) as { model: string; messages: { content: string }[] };
      const reply = /<their_reply>\n([\s\S]*?)\n<\/their_reply>/.exec(body.messages[0]!.content)![1]!;
      return json(200, { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 10 }, content: [{ type: 'text', text: JSON.stringify(verdicts[reply]) }] });
    });
    const config = ctx.app.config as { ANTHROPIC_API_KEY?: string };
    config.ANTHROPIC_API_KEY = 'test-key';
    try {
      expect(await checkReplyOptOut(ctx.app, ids.get('wamid.ai.2')!)).toBe('keep');
      expect(await checkReplyOptOut(ctx.app, ids.get('wamid.ai.3')!)).toBe('unsubscribe');
      expect(await checkReplyOptOut(ctx.app, ids.get('wamid.ai.3')!)).toBeNull();
    } finally {
      delete config.ANTHROPIC_API_KEY;
      restoreFetch();
    }
    expect(calls.length).toBe(2);
    expect(JSON.parse(calls[0]!.body).model).toBe('claude-haiku-4-5');

    const sup = await q<{ phone_e164: string; source: string }>(ctx.app, `select phone_e164, source from suppressions order by phone_e164`);
    expect(sup).toEqual([{ phone_e164: phone(2), source: 'whatsapp_reply' }, { phone_e164: phone(4), source: 'whatsapp_reply_ai' }]);
    expect((await state()).map((r) => [r.wamid, r.is_opt_out, r.opt_out_check])).toEqual([
      ['wamid.ai.1', true, null], ['wamid.ai.2', false, 'keep'], ['wamid.ai.3', true, 'unsubscribe'], ['wamid.ai.4', false, 'unsure'], ['wamid.ai.5', false, null],
    ]);
    const blocked = await q<{ phone_e164: string }>(ctx.app, `select phone_e164 from contacts where suppressed_at is not null order by phone_e164`);
    expect(blocked.map((c) => c.phone_e164)).toEqual([phone(2), phone(4)]);
    // The same call also says what the reply means for interest.
    const interest = await q<{ wamid: string; interest: string | null }>(ctx.app, `select wamid, interest from inbound_messages order by wamid`);
    expect(interest.map((r) => [r.wamid, r.interest])).toEqual([
      ['wamid.ai.1', null], ['wamid.ai.2', 'not_interested'], ['wamid.ai.3', 'other'], ['wamid.ai.4', 'other'], ['wamid.ai.5', null],
    ]);

    // Someone who has already said stop is not sent to the AI again.
    await post(statusPayload([], [{ from: phone(2).slice(1), id: 'wamid.ai.6', timestamp: ts, type: 'text', text: { body: 'No' } }]));
    await processAll();
    const [later] = await q<{ id: number }>(ctx.app, `select id from inbound_messages where wamid = 'wamid.ai.6'`);
    expect(await checkReplyOptOut(ctx.app, Number(later!.id))).toBeNull();
    const [row] = await q<{ opt_out_check: string | null; opt_out_reason: string }>(ctx.app, `select opt_out_check, opt_out_reason from inbound_messages where wamid = 'wamid.ai.6'`);
    expect(row).toEqual({ opt_out_check: null, opt_out_reason: 'Already unsubscribed before this reply, so not checked' });
  });

  it('a reply that is only a link or only numbers is kept but ignored, and never sent to the AI', async () => {
    const ts = String(Math.floor(Date.now() / 1000));
    await post(statusPayload([], [
      { from: phone(2).slice(1), id: 'wamid.n.1', timestamp: ts, type: 'text', text: { body: ' https://youtu.be/abc123 ' } },
      { from: phone(3).slice(1), id: 'wamid.n.2', timestamp: ts, type: 'text', text: { body: '786' } },
      { from: phone(4).slice(1), id: 'wamid.n.3', timestamp: ts, type: 'text', text: { body: '60013 95869' } },
      { from: phone(5).slice(1), id: 'wamid.n.4', timestamp: ts, type: 'text', text: { body: 'see https://youtu.be/abc123' } },
      { from: phone(6).slice(1), id: 'wamid.n.5', timestamp: ts, type: 'text', text: { body: '2 people will join' } },
    ]));
    await processAll();
    const rows = await q<{ wamid: string; is_ignored: boolean; opt_out_check: string | null }>(ctx.app, `select wamid, is_ignored, opt_out_check from inbound_messages order by wamid`);
    expect(rows.map((r) => [r.wamid, r.is_ignored, r.opt_out_check])).toEqual([
      ['wamid.n.1', true, null], ['wamid.n.2', true, null], ['wamid.n.3', true, null], ['wamid.n.4', false, 'pending'], ['wamid.n.5', false, 'pending'],
    ]);
  });

  it('account-level errors land on the connection', async () => {
    await post({ object: 'whatsapp_business_account', entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, errors: [{ code: 131042, title: 'Business eligibility payment issue', message: 'Payment method missing' }] } }] }] });
    await processAll();
    const [c] = await q<{ last_error: string }>(ctx.app, `select last_error from whatsapp_connections where id = $1`, [conn.id]);
    expect(c!.last_error).toContain('131042');
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/meta-apps' })).statusCode).toBe(401);
  });
});
