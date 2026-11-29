import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { campaignStats, campaigns } from '@aoe/db';
import type { CampaignStatus } from '@aoe/shared';
import { makeApp, truncateAll } from './helpers.js';
import { createConnection, fakeProvider, seedAdmin, seedApiKey } from './messaging-helpers.js';
import { bearer, loginAs } from './platform-helpers.js';
import { newId } from '../src/lib/ids.js';

interface UsageRow {
  connectionId: string; name: string; provider: string; status: string;
  campaignCount: number; lastUsedAt: string | null; lastCampaignId: string | null; lastCampaignName: string | null;
  messagesSent: number; messagesFailed: number; daysSinceLastUse: number | null;
}

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

describe('connection usage report', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;
  let busy: { id: string; name: string };
  let idle: { id: string; name: string };

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    fakeProvider();
    H = (await seedAdmin(ctx.app)).headers;
    busy = await createConnection(ctx.app, H, 'Sender Busy', 'pn-busy');
    idle = await createConnection(ctx.app, H, 'Sender Idle', 'pn-idle');
  });

  /** Inserts a campaign straight into the table so its status and start time can be arbitrary. */
  const ranCampaign = async (connectionId: string, opts: { startedAt: Date | null; status: CampaignStatus; sent?: number; failed?: number; name?: string }) => {
    const id = newId();
    await ctx.app.db.insert(campaigns).values({
      id, name: opts.name ?? `Camp ${id.slice(-8)}`, connectionId, audienceType: 'phones', audienceRef: {},
      status: opts.status, startedAt: opts.startedAt,
    });
    await ctx.app.db.insert(campaignStats).values({ campaignId: id, total: (opts.sent ?? 0) + (opts.failed ?? 0), sent: opts.sent ?? 0, failed: opts.failed ?? 0 });
    return id;
  };

  const usage = async (headers: Record<string, string>, query = '') => {
    const r = await ctx.app.inject({ method: 'GET', url: `/v1/connections/usage${query}`, headers });
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as UsageRow[];
  };
  const byName = (rows: UsageRow[], name: string) => rows.find((r) => r.name === name)!;

  it('is readable by admin, manager and agent and by a campaigns:read key, but not anonymously', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/connections/usage' })).statusCode).toBe(401);
    for (const role of ['admin', 'manager', 'agent'] as const) {
      const token = await loginAs(ctx.app, role, `${role}-usage@aoe.test`);
      expect((await ctx.app.inject({ method: 'GET', url: '/v1/connections/usage', headers: bearer(token) })).statusCode).toBe(200);
    }
    const ok = await seedApiKey(ctx.app, ['campaigns:read']);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/connections/usage', headers: ok.headers })).statusCode).toBe(200);
    const wrong = await seedApiKey(ctx.app, ['contacts:read']);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/connections/usage', headers: wrong.headers })).statusCode).toBe(403);
  });

  it('includes a connection with zero campaigns and sorts least-recently-used first', async () => {
    await ranCampaign(busy.id, { startedAt: daysAgo(2), status: 'completed', sent: 40, failed: 2 });

    const rows = await usage(H);
    expect(rows.map((r) => r.name)).toEqual(['Sender Idle', 'Sender Busy']);

    const never = byName(rows, 'Sender Idle');
    expect(never).toMatchObject({
      campaignCount: 0, messagesSent: 0, messagesFailed: 0,
      lastUsedAt: null, lastCampaignId: null, lastCampaignName: null, daysSinceLastUse: null,
      provider: 'meta_cloud', status: 'active',
    });
    expect(byName(rows, 'Sender Busy')).toMatchObject({ campaignCount: 1, messagesSent: 40, messagesFailed: 2, daysSinceLastUse: 2 });
  });

  it('counts only campaigns that actually ran', async () => {
    await ranCampaign(busy.id, { startedAt: daysAgo(1), status: 'running', sent: 10 });
    await ranCampaign(busy.id, { startedAt: daysAgo(1), status: 'paused', sent: 5 });
    await ranCampaign(busy.id, { startedAt: daysAgo(1), status: 'completed', sent: 3, failed: 1 });
    await ranCampaign(busy.id, { startedAt: null, status: 'draft', sent: 999 });
    await ranCampaign(busy.id, { startedAt: null, status: 'scheduled', sent: 999 });
    await ranCampaign(busy.id, { startedAt: daysAgo(1), status: 'cancelled', sent: 999 });

    expect(byName(await usage(H), 'Sender Busy')).toMatchObject({ campaignCount: 3, messagesSent: 18, messagesFailed: 1 });
  });

  it('windows the counters to 90 days by default while lastUsedAt stays all-time', async () => {
    await ranCampaign(busy.id, { startedAt: daysAgo(200), status: 'completed', sent: 500, failed: 50, name: 'Ancient blast' });
    await ranCampaign(busy.id, { startedAt: daysAgo(10), status: 'completed', sent: 7, failed: 1, name: 'Recent blast' });
    // Only run is outside the default window: counters are zero, but the number still shows when it last ran.
    await ranCampaign(idle.id, { startedAt: daysAgo(120), status: 'completed', sent: 900, failed: 9, name: 'Resting blast' });

    const windowed = await usage(H);
    expect(byName(windowed, 'Sender Busy')).toMatchObject({ campaignCount: 1, messagesSent: 7, messagesFailed: 1, lastCampaignName: 'Recent blast', daysSinceLastUse: 10 });
    expect(byName(windowed, 'Sender Idle')).toMatchObject({ campaignCount: 0, messagesSent: 0, messagesFailed: 0, lastCampaignName: 'Resting blast', daysSinceLastUse: 120 });

    const all = await usage(H, `?since=${daysAgo(365).toISOString()}`);
    expect(byName(all, 'Sender Busy')).toMatchObject({ campaignCount: 2, messagesSent: 507, messagesFailed: 51, lastCampaignName: 'Recent blast' });
    expect(byName(all, 'Sender Idle')).toMatchObject({ campaignCount: 1, messagesSent: 900, messagesFailed: 9 });
  });

  it('reports the most recent run as the last campaign', async () => {
    await ranCampaign(busy.id, { startedAt: daysAgo(30), status: 'completed', name: 'Older' });
    const newest = await ranCampaign(busy.id, { startedAt: daysAgo(3), status: 'completed', name: 'Newest' });
    await ranCampaign(idle.id, { startedAt: daysAgo(40), status: 'completed', name: 'Idle run' });

    const rows = await usage(H);
    expect(byName(rows, 'Sender Busy')).toMatchObject({ lastCampaignId: newest, lastCampaignName: 'Newest', daysSinceLastUse: 3 });
    expect(rows.map((r) => r.name)).toEqual(['Sender Idle', 'Sender Busy']);
  });

  it('filters the connections list by provider', async () => {
    await ctx.app.inject({
      method: 'POST', url: '/v1/connections', headers: H,
      payload: { name: 'WT One', provider: 'wateam', phoneNumberId: 'wt-1', apiBaseUrl: 'https://crmapi.example/api/meta', accessToken: 'wateam-secret-token-1234', ratePerSec: 6 },
    });
    const all = await ctx.app.inject({ method: 'GET', url: '/v1/connections', headers: H });
    expect(all.json()).toHaveLength(3);
    const wateam = await ctx.app.inject({ method: 'GET', url: '/v1/connections?provider=wateam', headers: H });
    expect(wateam.json().map((c: { name: string }) => c.name)).toEqual(['WT One']);
    const meta = await ctx.app.inject({ method: 'GET', url: '/v1/connections?provider=meta_cloud', headers: H });
    expect(meta.json()).toHaveLength(2);
  });
});
