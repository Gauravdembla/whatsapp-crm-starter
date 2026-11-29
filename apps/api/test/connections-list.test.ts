import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { fakeProvider, seedAdmin } from './messaging-helpers.js';

interface ListRow { id: string; name: string; provider: string; phoneNumberId: string; wabaId: string | null }

describe('connections list search', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    fakeProvider();
    H = (await seedAdmin(ctx.app)).headers;
    await create({ name: 'Acme Main', phoneNumberId: 'pn-111222', wabaId: 'waba-alpha' });
    await create({ name: 'Support Desk', phoneNumberId: 'pn-333444', wabaId: 'waba-beta' });
    await create({ name: 'Wa Team Bulk 07', phoneNumberId: 'pn-555666', wabaId: null, provider: 'wateam' });
  });

  const create = async (c: { name: string; phoneNumberId: string; wabaId: string | null; provider?: string }) => {
    const r = await ctx.app.inject({
      method: 'POST', url: '/v1/connections', headers: H,
      payload: {
        name: c.name, phoneNumberId: c.phoneNumberId, wabaId: c.wabaId, accessToken: 'EAAB-secret-token-1234',
        provider: c.provider ?? 'meta_cloud', ratePerSec: c.provider === 'wateam' ? 6 : 50, sendConcurrency: 6,
        ...(c.provider === 'wateam' ? { apiBaseUrl: 'https://api.wa.team' } : {}),
      },
    });
    expect(r.statusCode, r.body).toBe(201);
    return r.json() as ListRow;
  };

  const list = async (query = '') => {
    const r = await ctx.app.inject({ method: 'GET', url: `/v1/connections${query}`, headers: H });
    expect(r.statusCode, r.body).toBe(200);
    return (r.json() as ListRow[]).map((c) => c.name);
  };

  it('returns every connection when no search term is given', async () => {
    expect(await list()).toEqual(['Acme Main', 'Support Desk', 'Wa Team Bulk 07']);
  });

  it('matches on name, phone number id and WABA id, case-insensitively', async () => {
    expect(await list('?q=acme')).toEqual(['Acme Main']);
    expect(await list('?q=SUPPORT')).toEqual(['Support Desk']);
    expect(await list('?q=333444')).toEqual(['Support Desk']);
    expect(await list('?q=waba-ALPHA')).toEqual(['Acme Main']);
    expect(await list('?q=waba-')).toEqual(['Acme Main', 'Support Desk']);
    expect(await list('?q=pn-')).toEqual(['Acme Main', 'Support Desk', 'Wa Team Bulk 07']);
  });

  it('combines the search with the provider filter and returns nothing on a miss', async () => {
    expect(await list('?provider=wateam&q=bulk')).toEqual(['Wa Team Bulk 07']);
    expect(await list('?provider=meta_cloud&q=bulk')).toEqual([]);
    expect(await list('?q=nothing-matches-this')).toEqual([]);
  });

  it('keeps a wa.team connection on wa.team when only its token is changed (3 Nov 2026)', async () => {
    const [c] = (await ctx.app.inject({ method: 'GET', url: '/v1/connections?provider=wateam', headers: H })).json() as ListRow[];
    const r = await ctx.app.inject({ method: 'PATCH', url: `/v1/connections/${c!.id}`, headers: H, payload: { accessToken: 'new-wateam-token-5678' } });
    expect(r.statusCode, r.body).toBe(200);
    expect(await list('?provider=wateam')).toEqual(['Wa Team Bulk 07']);
  });

  it('treats an empty term as no filter and LIKE wildcards as literal text', async () => {
    expect(await list('?q=')).toEqual(['Acme Main', 'Support Desk', 'Wa Team Bulk 07']);
    expect(await list('?q=%25')).toEqual([]);
    expect(await list('?q=_')).toEqual([]);
  });
});
