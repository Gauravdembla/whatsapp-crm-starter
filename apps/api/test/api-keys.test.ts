import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer } from './platform-helpers.js';

describe('api keys', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); admin = await loginAs(ctx.app, 'admin'); });

  const create = (payload: Record<string, unknown>, token = admin) => ctx.app.inject({ method: 'POST', url: '/v1/api-keys', headers: bearer(token), payload });
  const current = (key: string) => ctx.app.inject({ method: 'GET', url: '/v1/webinars/current?programCode=MC', headers: { 'x-api-key': key } });

  it('creates a key returned once, with prefix and scopes; validates scopes', async () => {
    const r = await create({ name: 'n8n', scopes: ['webinars:read', 'contacts:write'], rateLimitPerMin: 100 });
    expect(r.statusCode).toBe(201);
    const k = r.json();
    expect(k.key).toMatch(/^aoe_live_[A-Za-z0-9_-]{32}$/);
    expect(k.prefix).toBe(k.key.slice(0, 16));
    expect(k.scopes).toEqual(['webinars:read', 'contacts:write']);
    expect(k.rateLimitPerMin).toBe(100);
    expect(k.keyHash).toBeUndefined();
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/api-keys', headers: bearer(admin) });
    expect(list.json()[0].key).toBeUndefined();
    expect(list.json()[0].prefix).toBe(k.prefix);
    expect((await create({ name: 'bad', scopes: ['root'] })).statusCode).toBe(400);
    expect((await create({ name: 'bad', scopes: [] })).statusCode).toBe(400);
    expect((await create({ name: 'bad', scopes: ['all'], expiresAt: '2000-01-01T00:00:00Z' })).statusCode).toBe(400);
    const mgr = await loginAs(ctx.app, 'manager');
    expect((await create({ name: 'x', scopes: ['all'] }, mgr)).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/api-keys', headers: bearer(mgr) })).statusCode).toBe(403);
  });

  it('a created key authenticates scope-guarded routes but not user-only routes', async () => {
    await ctx.app.inject({ method: 'POST', url: '/v1/webinars', headers: bearer(admin), payload: { programCode: 'MC', role: 'current', startsAt: '2026-09-24T13:30:00Z' } });
    const ok = (await create({ name: 'reader', scopes: ['webinars:read'] })).json().key as string;
    const wrongScope = (await create({ name: 'contacts', scopes: ['contacts:read'] })).json().key as string;
    const all = (await create({ name: 'all', scopes: ['all'] })).json().key as string;
    expect((await current(ok)).statusCode).toBe(200);
    expect((await current(all)).statusCode).toBe(200);
    expect((await current(wrongScope)).statusCode).toBe(403);
    expect((await current('aoe_live_doesnotexist')).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/auth/me', headers: { 'x-api-key': ok } })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/api-keys', headers: { 'x-api-key': all } })).statusCode).toBe(401);
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/api-keys', headers: bearer(admin) });
    expect(list.json().find((k: { name: string }) => k.name === 'reader').lastUsedAt).not.toBeNull();
  });

  it('patch, rotate and revoke', async () => {
    await ctx.app.inject({ method: 'POST', url: '/v1/webinars', headers: bearer(admin), payload: { programCode: 'MC', role: 'current' } });
    const k = (await create({ name: 'n8n', scopes: ['webinars:read'] })).json();
    const off = await ctx.app.inject({ method: 'PATCH', url: `/v1/api-keys/${k.id}`, headers: bearer(admin), payload: { isActive: false, name: 'n8n-old' } });
    expect(off.json()).toMatchObject({ isActive: false, name: 'n8n-old' });
    expect((await current(k.key)).statusCode).toBe(401);
    await ctx.app.inject({ method: 'PATCH', url: `/v1/api-keys/${k.id}`, headers: bearer(admin), payload: { isActive: true } });
    expect((await current(k.key)).statusCode).toBe(200);

    const rot = await ctx.app.inject({ method: 'POST', url: `/v1/api-keys/${k.id}/rotate`, headers: bearer(admin) });
    expect(rot.statusCode).toBe(200);
    const k2 = rot.json();
    expect(k2.id).toBe(k.id);
    expect(k2.key).not.toBe(k.key);
    expect(k2.prefix).not.toBe(k.prefix);
    expect((await current(k.key)).statusCode).toBe(401);
    expect((await current(k2.key)).statusCode).toBe(200);

    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/api-keys/${k.id}`, headers: bearer(admin) })).statusCode).toBe(200);
    expect((await current(k2.key)).statusCode).toBe(401);
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/api-keys', headers: bearer(admin) });
    expect(list.json()[0].revokedAt).not.toBeNull();
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/api-keys/${k.id}/rotate`, headers: bearer(admin) })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'PATCH', url: `/v1/api-keys/${k.id}`, headers: bearer(admin), payload: { isActive: true } })).statusCode).toBe(400);
  });
});
