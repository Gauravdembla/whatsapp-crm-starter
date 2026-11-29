import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { apiKeys, customFieldDefinitions, users, SEED_CUSTOM_FIELDS } from '@aoe/db';
import type { ApiScope, UserRole } from '@aoe/shared';
import { hashPassword, randomToken, sha256 } from '../src/lib/crypto.js';
import { newId } from '../src/lib/ids.js';
import { customFieldRegistry } from '../src/modules/custom-fields/registry.js';

export interface Tokens { admin: string; manager: string; agent: string; adminId: string }

/** Three users (one per role) plus a helper to mint API keys with given scopes. Tokens are signed directly — no login round trip. */
export async function seedAuth(app: FastifyInstance): Promise<Tokens & { apiKey(scopes: ApiScope[]): Promise<string> }> {
  const hash = await hashPassword('secret123');
  const mk = async (role: UserRole) => {
    const id = newId();
    await app.db.insert(users).values({ id, email: `${role}@aoe.test`, firstName: role, passwordHash: hash, role });
    return { id, token: await app.signAccessToken({ id, role, sessionId: newId() }) };
  };
  const [admin, manager, agent] = await Promise.all([mk('admin'), mk('manager'), mk('agent')]);
  return {
    admin: admin.token, manager: manager.token, agent: agent.token, adminId: admin.id,
    async apiKey(scopes) {
      const raw = `aoe_${randomToken(24)}`;
      await app.db.insert(apiKeys).values({ id: newId(), name: `key ${scopes.join(',')}`, prefix: raw.slice(0, 8), keyHash: sha256(raw), scopes, createdBy: admin.id });
      return raw;
    },
  };
}

/** Inserts the 35 seed definitions (11 promoted) and drops the in-process cache. */
export async function seedCustomFields(app: FastifyInstance) {
  await app.db.insert(customFieldDefinitions).values(SEED_CUSTOM_FIELDS.map((f, i) => ({
    id: newId(), key: f.key, label: f.label, type: f.type ?? 'string', storage: f.storage, columnName: f.columnName ?? null,
    showInTable: f.showInTable ?? false, isSystem: f.storage === 'column', isSensitive: f.isSensitive ?? false, position: i,
  }))).onConflictDoNothing();
  customFieldRegistry(app).invalidate();
}

type Auth = { bearer: string } | { apiKey: string } | null;
const headersFor = (auth: Auth): Record<string, string> => !auth ? {} : 'bearer' in auth ? { authorization: `Bearer ${auth.bearer}` } : { 'x-api-key': auth.apiKey };

type Call = (url: string, payload?: unknown) => Promise<LightMyRequestResponse>;
export interface Api { get: (url: string) => Promise<LightMyRequestResponse>; post: Call; put: Call; patch: Call; delete: (url: string) => Promise<LightMyRequestResponse> }

/** Thin `app.inject` wrapper: `api(app, { bearer }).post('/v1/contacts', body)`. */
export function api(app: FastifyInstance, auth: Auth): Api {
  const call = (method: InjectOptions['method'], url: string, payload?: unknown): Promise<LightMyRequestResponse> =>
    app.inject({ method, url, headers: headersFor(auth), ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
  return {
    get: (url: string) => call('GET', url),
    post: (url: string, payload?: unknown) => call('POST', url, payload ?? {}),
    put: (url: string, payload?: unknown) => call('PUT', url, payload ?? {}),
    patch: (url: string, payload?: unknown) => call('PATCH', url, payload ?? {}),
    delete: (url: string) => call('DELETE', url),
  };
}
