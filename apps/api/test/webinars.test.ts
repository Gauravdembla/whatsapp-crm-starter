import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { webinars, webinarHistory, domainEvents } from '@aoe/db';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer } from './platform-helpers.js';
import { runTransition, sweepTransitions } from '../src/jobs/webinar-transition.js';
import { QUEUES } from '../src/plugins/boss.js';

// 2026-09-24T13:30:00Z is Thursday 24 September 2026, 19:00 IST.
const START = '2026-09-24T13:30:00.000Z';

describe('webinars', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); admin = await loginAs(ctx.app, 'admin'); });

  const post = (url: string, payload: Record<string, unknown>, token = admin) => ctx.app.inject({ method: 'POST', url, headers: bearer(token), payload });
  const preview = async (prefixFormat: string, content = '', suffix = '') =>
    (await post('/v1/webinar-tag-rules/preview', { rule: { prefixFormat, content, suffix }, startsAt: START })).json() as { tag: string; prefix: string };

  it('previews every tag prefix format in IST', async () => {
    expect((await preview('ddmmyy')).prefix).toBe('240926');
    expect((await preview('ddmmmyyyy')).prefix).toBe('24SEP2026');
    expect((await preview('ddmmmmyyyy')).prefix).toBe('24SEPTEMBER2026');
    expect((await preview('ddmmyy-hh:mm')).prefix).toBe('240926-19:00');
    expect((await preview('ddmmmyyyy-hh:mm')).prefix).toBe('24SEP2026-19:00');
    expect((await preview('ddmmmmyyyy-hh:mm')).prefix).toBe('24SEPTEMBER2026-19:00');
    expect((await preview('', 'MC', 'WEB')).tag).toBe('MC-WEB');
    expect((await preview('ddmmmyyyy', 'MC', '')).tag).toBe('24SEP2026-MC');
    expect((await preview('ddmmmyyyy-hh:mm', 'MC', 'WEB')).tag).toBe('24SEP2026-19:00-MC-WEB');
    expect((await post('/v1/webinar-tag-rules/preview', { rule: { prefixFormat: 'yyyy' }, startsAt: START })).statusCode).toBe(400);
  });

  it('creates a future webinar with derived labels and default-rule tag; edit recomputes unless locked', async () => {
    const rule = await post('/v1/webinar-tag-rules', { name: 'default', prefixFormat: 'ddmmmyyyy', content: 'MC', isDefault: true });
    expect(rule.statusCode).toBe(201);
    const c = await post('/v1/webinars', { programCode: 'MC', programName: 'Acme Masterclass', startsAt: START, webinarId: 'W1' });
    expect(c.statusCode).toBe(201);
    const w = c.json();
    expect(w.role).toBe('future');
    expect(w.dayLabel).toBe('Thursday');
    expect(w.dateLabel).toBe('24th September 2026');
    expect(w.timeLabel).toBe('07:00 PM');
    expect(w.tag).toBe('24SEP2026-MC');
    expect(w.tagRuleId).toBe(rule.json().id);

    const moved = await ctx.app.inject({ method: 'PATCH', url: `/v1/webinars/${w.id}`, headers: bearer(admin), payload: { startsAt: '2026-10-01T04:30:00.000Z' } });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().dateLabel).toBe('1st October 2026');
    expect(moved.json().timeLabel).toBe('10:00 AM');
    expect(moved.json().tag).toBe('01OCT2026-MC');

    const locked = await ctx.app.inject({ method: 'PATCH', url: `/v1/webinars/${w.id}`, headers: bearer(admin), payload: { tag: 'CUSTOM-TAG' } });
    expect(locked.json().tagLocked).toBe(true);
    const moved2 = await ctx.app.inject({ method: 'PATCH', url: `/v1/webinars/${w.id}`, headers: bearer(admin), payload: { startsAt: '2026-11-02T13:30:00.000Z' } });
    expect(moved2.json().tag).toBe('CUSTOM-TAG');
    expect(moved2.json().dateLabel).toBe('2nd November 2026');

    const list = await ctx.app.inject({ method: 'GET', url: '/v1/webinars?role=future', headers: bearer(admin) });
    expect(list.json().length).toBe(1);
  });

  it('enforces one current webinar per program code and role rules', async () => {
    expect((await post('/v1/webinars', { programCode: 'MC', role: 'current', startsAt: START })).statusCode).toBe(201);
    const dup = await post('/v1/webinars', { programCode: 'MC', role: 'current', startsAt: START });
    expect(dup.statusCode).toBe(409);
    expect((await post('/v1/webinars', { programCode: 'OTHER', role: 'current', startsAt: START })).statusCode).toBe(201);
    const agent = await loginAs(ctx.app, 'agent');
    expect((await post('/v1/webinars', { programCode: 'X' }, agent)).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/webinars', headers: bearer(agent) })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/webinars' })).statusCode).toBe(401);
  });

  it('schedules a transition job on save, re-save cancels and re-sends, handler swaps roles atomically', async () => {
    const future = (await post('/v1/webinars', { programCode: 'MC', startsAt: '2026-10-01T13:30:00.000Z', webinarId: 'W2' })).json();
    const past = new Date(Date.now() - 60_000).toISOString();
    const c = await post('/v1/webinars', { programCode: 'MC', role: 'current', startsAt: START, webinarId: 'W1', transitionAt: past, successorId: future.id });
    expect(c.statusCode).toBe(201);
    const cur = c.json();
    expect(cur.transitionJobId).toBeTruthy();
    const job1 = await ctx.app.boss.getJobById(QUEUES.webinarTransition, cur.transitionJobId);
    expect(job1?.state).toBe('created');
    expect(job1?.singletonKey).toBe(`webinar:${cur.id}`);

    const resaved = (await ctx.app.inject({ method: 'PATCH', url: `/v1/webinars/${cur.id}`, headers: bearer(admin), payload: { transitionAt: past } })).json();
    expect(resaved.transitionJobId).not.toBe(cur.transitionJobId);
    expect((await ctx.app.boss.getJobById(QUEUES.webinarTransition, cur.transitionJobId))?.state).toBe('cancelled');
    expect((await ctx.app.boss.getJobById(QUEUES.webinarTransition, resaved.transitionJobId))?.state).toBe('created');

    expect(await runTransition(ctx.app, cur.id)).toBe(true);
    const rows = await ctx.app.db.select().from(webinars);
    const a = rows.find((r) => r.id === cur.id)!; const b = rows.find((r) => r.id === future.id)!;
    expect(a.role).toBe('past'); expect(a.transitionJobId).toBeNull();
    expect(b.role).toBe('current'); expect(b.programCode).toBe('MC');
    const hist = await ctx.app.db.select().from(webinarHistory);
    expect(hist.map((h) => h.action).sort()).toEqual(['created', 'created', 'promoted:scheduled', 'retired:scheduled', 'updated']);
    const events = await ctx.app.db.select().from(domainEvents).where(eq(domainEvents.type, 'webinar.current_changed'));
    expect(events.map((e) => e.aggregateId)).toEqual([cur.id, b.id]);
    expect((events.at(-1)!.payload as { webinarid: string }).webinarid).toBe('W2');
    expect(await runTransition(ctx.app, cur.id)).toBe(false);

    const sweep = await sweepTransitions(ctx.app);
    expect(sweep).toBe(0);
  });

  it('safety sweep transitions overdue webinars whose job is gone', async () => {
    const future = (await post('/v1/webinars', { programCode: 'MC', startsAt: '2026-10-01T13:30:00.000Z' })).json();
    const cur = (await post('/v1/webinars', { programCode: 'MC', role: 'current', startsAt: START, transitionAt: new Date(Date.now() - 1000).toISOString(), successorId: future.id })).json();
    expect(await sweepTransitions(ctx.app)).toBe(0);
    await ctx.app.boss.cancel(QUEUES.webinarTransition, cur.transitionJobId);
    expect(await sweepTransitions(ctx.app)).toBe(1);
    expect((await ctx.app.db.select().from(webinars).where(eq(webinars.id, future.id)))[0]!.role).toBe('current');
  });

  it('promote, retire (delete) and trigger-webhook', async () => {
    const cur = (await post('/v1/webinars', { programCode: 'MC', role: 'current', startsAt: START })).json();
    const future = (await post('/v1/webinars', { programCode: 'MC', startsAt: '2026-10-01T13:30:00.000Z' })).json();
    const p = await post(`/v1/webinars/${future.id}/promote`, {});
    expect(p.statusCode).toBe(200);
    expect(p.json().role).toBe('current');
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/webinars/${cur.id}`, headers: bearer(admin) })).json().role).toBe('past');
    expect((await post(`/v1/webinars/${cur.id}/promote`, {})).statusCode).toBe(400);

    const t = await post(`/v1/webinars/${future.id}/trigger-webhook`, {});
    expect(t.statusCode).toBe(202);
    expect(t.json().eventId).toBeTruthy();

    const d = await ctx.app.inject({ method: 'DELETE', url: `/v1/webinars/${future.id}`, headers: bearer(admin) });
    expect(d.statusCode).toBe(200);
    expect(d.json().role).toBe('past');
    expect((await ctx.app.inject({ method: 'PATCH', url: `/v1/webinars/${future.id}`, headers: bearer(admin), payload: { programName: 'x' } })).statusCode).toBe(400);
  });

  it('public current-webinar endpoint works with an API key and legacy fields', async () => {
    await post('/v1/webinars', { programCode: 'MC', role: 'current', startsAt: START, programName: 'Acme Masterclass', webinarId: 'W1', tag: 'T1' });
    const key = (await post('/v1/api-keys', { name: 'n8n', scopes: ['webinars:read'] })).json().key as string;
    const r = await ctx.app.inject({ method: 'GET', url: '/v1/webinars/current?programCode=MC', headers: { 'x-api-key': key } });
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.webinardate).toBe('09/24/2026, 07:00:00 PM');
    expect(b.startsAt).toBe(START);
    expect(b.programcode).toBe('MC'); expect(b.programname).toBe('Acme Masterclass'); expect(b.webinarid).toBe('W1'); expect(b.webinartag).toBe('T1');
    expect(b.day).toBe('Thursday'); expect(b.date).toBe('24th September 2026'); expect(b.time).toBe('07:00 PM');
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/webinars/current?programCode=NOPE', headers: { 'x-api-key': key } })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/webinars/current?programCode=MC' })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/webinars/current?programCode=MC', headers: { authorization: `Bearer ${key}` } })).statusCode).toBe(200);
  });

  it('tag rules: single default, delete blocked while in use', async () => {
    const r1 = (await post('/v1/webinar-tag-rules', { name: 'a', prefixFormat: 'ddmmyy', isDefault: true })).json();
    const r2 = (await post('/v1/webinar-tag-rules', { name: 'b', prefixFormat: 'ddmmmyyyy', isDefault: true })).json();
    const list = (await ctx.app.inject({ method: 'GET', url: '/v1/webinar-tag-rules', headers: bearer(admin) })).json() as { id: string; isDefault: boolean }[];
    expect(list.find((r) => r.id === r1.id)!.isDefault).toBe(false);
    expect(list.find((r) => r.id === r2.id)!.isDefault).toBe(true);
    await post('/v1/webinars', { programCode: 'MC', startsAt: START, tagRuleId: r2.id });
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/webinar-tag-rules/${r2.id}`, headers: bearer(admin) })).statusCode).toBe(409);
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/webinar-tag-rules/${r1.id}`, headers: bearer(admin) })).statusCode).toBe(200);
  });
});
