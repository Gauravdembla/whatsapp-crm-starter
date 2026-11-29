import type { FastifyInstance } from 'fastify';
import type { Job } from 'pg-boss';
import { apiKeys, contacts, messageTemplates, users } from '@aoe/db';
import { allJobs } from '../src/jobs/index.js';
import { hashPassword, sha256 } from '../src/lib/crypto.js';
import { newId } from '../src/lib/ids.js';
import { setProviderFactory, type MetaTemplate, type ProviderError, type TemplateMessage, type WhatsAppProvider } from '../src/lib/whatsapp/index.js';
import type { QueueName } from '../src/plugins/boss.js';

export async function seedAdmin(app: FastifyInstance) {
  const id = newId();
  await app.db.insert(users).values({ id, email: `admin-${id.slice(0, 8)}@aoe.test`, firstName: 'Ada', passwordHash: await hashPassword('secret123'), role: 'admin' });
  const token = await app.signAccessToken({ id, role: 'admin', sessionId: newId() });
  return { id, headers: { authorization: `Bearer ${token}` } };
}

export async function seedApiKey(app: FastifyInstance, scopes: string[]) {
  const raw = `aoe_${newId().replace(/-/g, '')}`;
  await app.db.insert(apiKeys).values({ id: newId(), name: 'n8n', prefix: raw.slice(0, 8), keyHash: sha256(raw), scopes });
  return { raw, headers: { 'x-api-key': raw } };
}

export interface FakeProvider extends WhatsAppProvider {
  sent: TemplateMessage[];
  failWith: (to: string) => ProviderError | null;
  templates: MetaTemplate[];
}

/** In-memory provider: records sends, returns deterministic wamids, and fails per phone when `failWith` says so. */
export function fakeProvider(): FakeProvider {
  let n = 0;
  const p: FakeProvider = {
    sent: [], failWith: () => null, templates: [],
    async sendTemplate(msg) {
      const err = p.failWith(msg.to);
      if (err) return { ok: false, error: err };
      p.sent.push(msg);
      return { ok: true, wamid: `wamid.test.${msg.to}.${++n}` };
    },
    async listTemplates() { return p.templates; },
    async getTemplate(id) { return p.templates.find((t) => t.id === id) ?? null; },
    async uploadMedia() { return { ok: true, mediaId: `media.${++n}` }; },
    async getPhoneNumberHealth() { return { ok: true, health: { displayPhone: '+91 99999 00000', qualityRating: 'GREEN', messagingTier: 'TIER_10K', nameStatus: 'APPROVED' } }; },
  };
  setProviderFactory(() => p);
  return p;
}

export const metaError = (code: number, httpStatus = 400, message = `error ${code}`): ProviderError => ({ code, title: `code_${code}`, message, httpStatus });

export async function createConnection(app: FastifyInstance, headers: Record<string, string>, name = 'Sender A', phoneNumberId = `pn-${newId().slice(-10)}`) {
  const r = await app.inject({ method: 'POST', url: '/v1/connections', headers, payload: { name, phoneNumberId, wabaId: 'waba-1', accessToken: 'EAAB-secret-token-1234', ratePerSec: 50, sendConcurrency: 6 } });
  if (r.statusCode !== 201) throw new Error(`createConnection failed: ${r.body}`);
  return r.json() as { id: string; name: string };
}

export const SAMPLE_COMPONENTS = [
  { type: 'HEADER', format: 'TEXT', text: 'Hi {{1}}' },
  { type: 'BODY', text: 'Hello {{1}}, your batch is {{2}}.' },
  { type: 'FOOTER', text: 'Reply STOP to opt out' },
  { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open', url: 'https://aoe.example/{{1}}' }, { type: 'QUICK_REPLY', text: 'Stop' }] },
];

export async function insertTemplate(app: FastifyInstance, connectionId: string, name = 'hello_lead') {
  const id = newId();
  await app.db.insert(messageTemplates).values({
    id, connectionId, metaTemplateId: `meta-${id.slice(0, 8)}`, name, language: 'en', category: 'MARKETING', status: 'APPROVED', components: SAMPLE_COMPONENTS,
    headerFormat: 'TEXT', headerText: 'Hi {{1}}', bodyText: 'Hello {{1}}, your batch is {{2}}.', footerText: 'Reply STOP to opt out',
    bodyParamCount: 2, headerParamCount: 1, paramStyle: 'positional',
    buttons: [{ index: 0, type: 'URL', text: 'Open', url: 'https://aoe.example/{{1}}', has_param: true }, { index: 1, type: 'QUICK_REPLY', text: 'Stop', has_param: true }],
  });
  return id;
}

export const VALID_PARAMS = { bodyParams: ['{{contact.name}}', '{{batch.label}}'], headerParam: { kind: 'text', text: '{{name}}' }, buttonParams: [{ index: 0, value: 'lead-{{contact.phone}}' }] };

export const phone = (i: number) => `+9198${String(10000000 + i).slice(-8)}`;

export async function seedContacts(app: FastifyInstance, n: number, offset = 0) {
  const rows = Array.from({ length: n }, (_, i) => {
    const p = phone(offset + i);
    return { id: newId(), lifecycle: 'lead' as const, name: `Lead ${offset + i}`, email: `lead${offset + i}@aoe.test`, phoneE164: p, phoneNational: p.slice(3), phoneCountry: 'IN', createdAt: new Date(Date.now() - (n - i) * 1000) };
  });
  for (let i = 0; i < rows.length; i += 1000) await app.db.insert(contacts).values(rows.slice(i, i + 1000));
  return rows;
}

/** Invokes a registered job handler directly with a fake pg-boss job. */
export async function runJob<T extends object>(app: FastifyInstance, queue: QueueName, data: T) {
  const def = allJobs().find((d) => d.queue === queue);
  if (!def) throw new Error(`no handler for ${queue}`);
  const job: Job<T> = { id: newId(), name: queue, data, expireInSeconds: 60, heartbeatSeconds: null, signal: new AbortController().signal };
  await def.handler(app, [job as never]);
}

export const q = async <T = Record<string, unknown>>(app: FastifyInstance, text: string, values: unknown[] = []): Promise<T[]> => (await app.pool.query(text, values)).rows as T[];
