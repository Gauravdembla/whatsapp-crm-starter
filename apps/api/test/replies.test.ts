import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { seedAdmin, seedContacts, phone } from './messaging-helpers.js';

describe('replies report', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    H = (await seedAdmin(ctx.app)).headers;
    const contacts = await seedContacts(ctx.app, 3);
    const rows: [string, string, string | null, string, boolean][] = [
      ['w1', 'button', "Yes, I'll attend", contacts[0]!.id, false],
      ['w2', 'button', "yes, i'll attend", contacts[1]!.id, false],
      ['w3', 'button', 'Stop Messages', contacts[2]!.id, true],
      ['w4', 'text', 'Thank you for your message.', contacts[0]!.id, false],
      ['w5', 'image', null, contacts[1]!.id, false],
    ];
    for (const [wamid, type, text, contactId, optOut] of rows) {
      await ctx.pool.query(
        `insert into inbound_messages (wamid, contact_id, from_phone, type, text_body, is_opt_out, received_at)
         values ($1, $2, $3, $4, $5, $6, now())`, [wamid, contactId, phone(0), type, text, optOut]);
    }
    await ctx.pool.query(
      `insert into inbound_messages (wamid, contact_id, from_phone, type, text_body, is_opt_out, received_at)
       values ('w6', null, '+919000000111', 'button', 'Stop Messages', true, now())`);
  });

  const get = (url: string) => ctx.app.inject({ method: 'GET', url, headers: H });

  it('groups replies by text ignoring case, most frequent first', async () => {
    const res = await get('/v1/replies/summary');
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    const top = body.data as { text: string | null; count: number; contacts: number; optOuts: number; unknownSenders: number }[];
    expect(top[0]).toMatchObject({ count: 2, optOuts: 2, unknownSenders: 1 });
    expect(top[0]!.text).toBe('Stop Messages');
    const attend = top.find((r) => r.text?.toLowerCase() === "yes, i'll attend")!;
    expect(attend).toMatchObject({ count: 2, contacts: 2, optOuts: 0 });
    expect(body.totals).toMatchObject({ replies: 6, contacts: 3, optOuts: 2, unknownSenders: 1 });
    expect(body.totals.distinctReplies).toBe(4);
    expect(body.byType).toEqual(expect.arrayContaining([{ type: 'button', count: 4 }, { type: 'text', count: 1 }, { type: 'image', count: 1 }]));
    expect(body.truncated).toBe(false);
  });

  it('a message with no text groups under its own type', async () => {
    const body = (await get('/v1/replies/summary')).json();
    const image = (body.data as { text: string | null; type: string }[]).find((r) => r.type === 'image')!;
    expect(image.text).toBeNull();
  });

  it('searches, filters by type and by opt-out, and marks truncation', async () => {
    expect(((await get('/v1/replies/summary?q=attend')).json().data as unknown[]).length).toBe(1);
    expect(((await get('/v1/replies/summary?type=text')).json().data as unknown[]).length).toBe(1);
    const optOuts = (await get('/v1/replies/summary?optOut=true')).json();
    expect(optOuts.totals.replies).toBe(2);
    expect((await get('/v1/replies/summary?limit=1')).json().truncated).toBe(true);
  });

  it('drills into one reply and names the contacts who sent it', async () => {
    const res = await get(`/v1/replies?text=${encodeURIComponent("Yes, I'll attend")}`);
    expect(res.statusCode, res.body).toBe(200);
    const data = res.json().data as { text: string; contactName: string | null; contactId: string | null }[];
    expect(data).toHaveLength(2);
    expect(data.every((r) => r.contactId !== null)).toBe(true);
    const unknown = (await get('/v1/replies?text=Stop%20Messages')).json().data as { contactId: string | null }[];
    expect(unknown.filter((r) => r.contactId === null)).toHaveLength(1);
  });

  it('needs a reader', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/replies/summary' })).statusCode).toBe(401);
  });
});

describe('reply interest', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    H = (await seedAdmin(ctx.app)).headers;
    const contacts = await seedContacts(ctx.app, 2);
    await ctx.pool.query(
      `insert into inbound_messages (wamid, contact_id, from_phone, type, text_body, received_at, interest, interest_reason) values
       ('i1', $1, $3, 'text', 'yes i want', now(), 'interested', 'A clear yes'),
       ('i2', $2, $4, 'text', 'kab hai', now(), 'question', 'Asks when'),
       ('i3', $2, $4, 'text', 'ok send', now() - interval '2 days', null, null),
       ('i4', $2, $4, 'text', 'https://x.y', now(), null, null)`, [contacts[0]!.id, contacts[1]!.id, phone(0), phone(1)]);
    await ctx.pool.query(`update inbound_messages set is_ignored = true where wamid = 'i4'`);
  });

  it('lists by interest, lets a person correct it, and backfills only unjudged typed replies', async () => {
    const only = await ctx.app.inject({ method: 'GET', url: '/v1/replies?interest=interested', headers: H });
    expect(only.statusCode, only.body).toBe(200);
    expect((only.json().data as { wamid: string; interest: string; interestReason: string }[]).map((r) => [r.wamid, r.interest, r.interestReason])).toEqual([['i1', 'interested', 'A clear yes']]);

    const id = (await ctx.pool.query(`select id from inbound_messages where wamid = 'i2'`)).rows[0]!.id as number;
    const fix = await ctx.app.inject({ method: 'PATCH', url: `/v1/replies/${id}/interest`, headers: H, payload: { interest: 'interested' } });
    expect(fix.statusCode, fix.body).toBe(200);
    const [row] = (await ctx.pool.query(`select interest, interest_reason from inbound_messages where wamid = 'i2'`)).rows as { interest: string; interest_reason: string }[];
    expect(row?.interest).toBe('interested');
    expect(row?.interest_reason).toMatch(/^Set by admin-.*@aoe\.test$/);
    expect((await ctx.app.inject({ method: 'PATCH', url: '/v1/replies/999999/interest', headers: H, payload: { interest: 'other' } })).statusCode).toBe(404);

    const back = await ctx.app.inject({ method: 'POST', url: '/v1/replies/interest/backfill', headers: H, payload: { days: 30 } });
    expect(back.statusCode, back.body).toBe(200);
    expect(back.json()).toEqual({ queued: 1 });
  });
});

describe('ignore rules', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    H = (await seedAdmin(ctx.app)).headers;
    const contacts = await seedContacts(ctx.app, 2);
    const rows: [string, string, string | null, string, boolean][] = [
      ['a1', 'text', "Thank you for your message. We're away.", contacts[0]!.id, false],
      ['a2', 'text', "thank you for your message. we're away.", contacts[1]!.id, false],
      ['a3', 'button', "Yes, I'll attend", contacts[0]!.id, false],
      ['a4', 'reaction', null, contacts[1]!.id, false],
      ['a5', 'button', 'Stop Messages', contacts[1]!.id, true],
    ];
    for (const [wamid, type, text, contactId, optOut] of rows) {
      await ctx.pool.query(
        `insert into inbound_messages (wamid, contact_id, from_phone, type, text_body, is_opt_out, received_at)
         values ($1, $2, $3, $4, $5, $6, now())`, [wamid, contactId, phone(0), type, text, optOut]);
    }
  });

  const post = (payload: Record<string, unknown>) => ctx.app.inject({ method: 'POST', url: '/v1/reply-ignore-rules', headers: H, payload });
  const summary = async (qs = '') => (await ctx.app.inject({ method: 'GET', url: `/v1/replies/summary${qs}`, headers: H })).json();
  const texts = (body: { data: { text: string | null }[] }) => body.data.map((r) => r.text);

  it('hides matching replies from the report, counting them separately', async () => {
    const before = await summary();
    expect(before.data).toHaveLength(4);
    const res = await post({ pattern: 'Thank you for your message', match: 'starts_with', note: 'Business auto-reply' });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().hidden).toBe(2);
    expect(res.json().rule).toMatchObject({ match: 'starts_with', matched: 2, isEnabled: true });
    const after = await summary();
    expect(texts(after).some((t) => t?.toLowerCase().startsWith('thank you'))).toBe(false);
    expect(after.totals).toMatchObject({ replies: 3, ignored: 2 });
    const shown = await summary('?includeIgnored=true');
    expect(shown.data).toHaveLength(4);
    expect(shown.data.find((r: { text: string | null }) => r.text?.toLowerCase().startsWith('thank you'))).toMatchObject({ isIgnored: true });
    const only = await summary('?onlyIgnored=true');
    expect(only.totals.replies).toBe(2);
  });

  it('matches one case-insensitively and a whole kind of message', async () => {
    expect((await post({ pattern: "THANK YOU FOR YOUR MESSAGE. WE'RE AWAY.", match: 'exact' })).json().hidden).toBe(2);
    expect((await post({ type: 'reaction' })).json().hidden).toBe(1);
    expect((await summary()).totals).toMatchObject({ replies: 2, ignored: 3 });
  });

  it('treats LIKE characters in a pattern literally', async () => {
    await ctx.pool.query(`insert into inbound_messages (wamid, from_phone, type, text_body, received_at) values ('a6', $1, 'text', '100% agreed', now())`, [phone(0)]);
    expect((await post({ pattern: '100%_', match: 'contains' })).json().hidden).toBe(0);
    expect((await post({ pattern: '100% a', match: 'contains' })).json().hidden).toBe(1);
  });

  it('never stops an opt-out being an opt-out', async () => {
    expect((await post({ pattern: 'Stop Messages', match: 'exact' })).json().hidden).toBe(1);
    const [row] = (await ctx.pool.query(`select is_ignored, is_opt_out from inbound_messages where wamid = 'a5'`)).rows;
    expect(row).toMatchObject({ is_ignored: true, is_opt_out: true });
  });

  it('releases the replies again when the rule is disabled or deleted', async () => {
    const id = (await post({ pattern: 'Thank you', match: 'starts_with' })).json().rule.id as string;
    expect((await summary()).totals.replies).toBe(3);
    const off = await ctx.app.inject({ method: 'PATCH', url: `/v1/reply-ignore-rules/${id}`, headers: H, payload: { isEnabled: false } });
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json().rule.matched).toBe(0);
    expect((await summary()).totals).toMatchObject({ replies: 5, ignored: 0 });
    await ctx.app.inject({ method: 'PATCH', url: `/v1/reply-ignore-rules/${id}`, headers: H, payload: { isEnabled: true } });
    expect((await summary()).totals.replies).toBe(3);
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/reply-ignore-rules/${id}`, headers: H })).statusCode).toBe(200);
    expect((await summary()).totals.replies).toBe(5);
  });

  it('applies a standing rule to a reply that arrives later', async () => {
    await post({ pattern: 'out of office', match: 'contains' });
    await ctx.pool.query(`insert into inbound_messages (wamid, from_phone, type, text_body, received_at) values ('a7', $1, 'text', 'I am Out Of Office until Monday', now())`, [phone(0)]);
    const { markIfIgnored } = await import('../src/modules/replies/ignore-rules.js');
    const [row] = (await ctx.pool.query(`select id from inbound_messages where wamid = 'a7'`)).rows as { id: string }[];
    expect(await markIfIgnored(ctx.app, Number(row!.id))).toBe(true);
    expect(texts(await summary())).not.toContain('I am Out Of Office until Monday');
  });

  it('needs a manager to change the rules', async () => {
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/reply-ignore-rules', payload: { pattern: 'x' } })).statusCode).toBe(401);
    expect((await post({ note: 'no pattern and no kind' })).statusCode).toBe(400);
  });
});
