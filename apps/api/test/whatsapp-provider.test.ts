import { describe, it, expect, afterEach } from 'vitest';
import { graphProvider } from '../src/lib/whatsapp/graph.js';
import { fakeFetch, json, restoreFetch } from './platform-helpers.js';

const msg = { to: '+919315507937', name: 'hello_lead', language: 'en', components: [] };
const metaCfg = { provider: 'meta_cloud' as const, phoneNumberId: 'pn-1', graphVersion: 'v21.0', accessToken: 'tok', apiBaseUrl: null, crmApiKey: null, wabaId: 'waba-1' };
const wateamCfg = { ...metaCfg, provider: 'wateam' as const, apiBaseUrl: 'https://crmapi.com.bot/api/meta', crmApiKey: 'crm-key' };

const WAMID = 'wamid.HBgMOTE5MTgyMDM1OTk5FQIAERgSQzk5QTJFODVCMkQyNDc1MjVBAA==';

describe('whatsapp provider: send response shapes', () => {
  afterEach(() => restoreFetch());

  it('reads the wamid from the top level for Meta Cloud', async () => {
    const calls = fakeFetch(() => json(200, { messaging_product: 'whatsapp', messages: [{ id: WAMID }] }));
    const r = await graphProvider(metaCfg).sendTemplate(msg);
    expect(r).toEqual({ ok: true, wamid: WAMID, queueId: null });
    expect(calls[0]!.url).toBe('https://graph.facebook.com/v21.0/pn-1/messages');
    expect(calls[0]!.headers['x-api-key']).toBeUndefined();
  });

  it('reads the wamid from inside `response` for wa.team, and keeps the queue id', async () => {
    // Exactly the body wa.team returns: its own envelope around Meta's reply.
    const calls = fakeFetch(() => json(200, {
      messaging_channel: 'whatsapp',
      message: { queue_id: '0218f968-1ef7-42f2-bdde-8a74a188830d', message_status: 'sent' },
      response: {
        messaging_product: 'whatsapp',
        contacts: [{ input: '919315507937', wa_id: '919315507937' }],
        messages: [{ id: WAMID, message_status: 'accepted' }],
      },
    }));
    const r = await graphProvider(wateamCfg).sendTemplate(msg);
    expect(r).toEqual({ ok: true, wamid: WAMID, queueId: '0218f968-1ef7-42f2-bdde-8a74a188830d' });
    // The proxy base is used and the CRM key is sent alongside the bearer token.
    expect(calls[0]!.url).toBe('https://crmapi.com.bot/api/meta/v21.0/pn-1/messages');
    expect(calls[0]!.headers['x-api-key']).toBe('crm-key');
  });

  it('fails cleanly when neither shape carries a message id', async () => {
    fakeFetch(() => json(200, { messaging_channel: 'whatsapp', message: { queue_id: 'q-1', message_status: 'queued' } }));
    const r = await graphProvider(wateamCfg).sendTemplate(msg);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.title).toBe('no_wamid');
  });

  it('surfaces a provider error body rather than a wamid', async () => {
    fakeFetch(() => json(400, { error: { code: 131026, type: 'OAuthException', message: 'Message undeliverable' } }));
    const r = await graphProvider(wateamCfg).sendTemplate(msg);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 131026, httpStatus: 400 });
  });
});
