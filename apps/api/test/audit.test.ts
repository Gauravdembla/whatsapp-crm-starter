import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer } from './platform-helpers.js';
import { audit } from '../src/lib/audit.js';

describe('audit log', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); admin = await loginAs(ctx.app, 'admin'); });

  const list = (qs: string, token = admin) => ctx.app.inject({ method: 'GET', url: `/v1/audit-log${qs}`, headers: bearer(token) });

  it('lists newest first with filters and keyset cursor; admin only', async () => {
    for (let i = 0; i < 7; i++) await audit(ctx.app.db, null, { action: i % 2 ? 'contact.update' : 'contact.create', entityType: 'contact', entityId: `c${i}` });
    await audit(ctx.app.db, null, { action: 'user.create', entityType: 'user', entityId: 'u1' });
    const me = (await ctx.app.inject({ method: 'GET', url: '/v1/auth/me', headers: bearer(admin) })).json();

    const p1 = await list('?limit=3');
    expect(p1.statusCode).toBe(200);
    const b1 = p1.json();
    expect(b1.data.length).toBe(3);
    expect(b1.pageInfo.hasMore).toBe(true);
    expect(b1.data[0].action).toBe('user.create');
    const p2 = (await list(`?limit=3&cursor=${b1.pageInfo.nextCursor}`)).json();
    const p3 = (await list(`?limit=3&cursor=${p2.pageInfo.nextCursor}`)).json();
    const ids = [...b1.data, ...p2.data, ...p3.data].map((r: { id: number }) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    expect(p3.pageInfo.hasMore).toBe(false);

    expect((await list('?entityType=contact')).json().data.length).toBe(7);
    expect((await list('?entityType=contact&entityId=c3')).json().data.length).toBe(1);
    expect((await list('?action=contact.create')).json().data.length).toBe(4);
    await ctx.app.inject({ method: 'POST', url: '/v1/api-keys', headers: bearer(admin), payload: { name: 'k', scopes: ['all'] } });
    expect((await list(`?actorId=${me.id}`)).json().data.map((r: { action: string }) => r.action)).toEqual(['api_key.create']);
    expect((await list('?from=2030-01-01T00:00:00Z')).json().data.length).toBe(0);
    expect((await list('?to=2000-01-01T00:00:00Z')).json().data.length).toBe(0);
    expect((await list('?cursor=not-base64-json')).statusCode).toBe(400);

    const mgr = await loginAs(ctx.app, 'manager');
    expect((await list('', mgr)).statusCode).toBe(403);
  });
});
