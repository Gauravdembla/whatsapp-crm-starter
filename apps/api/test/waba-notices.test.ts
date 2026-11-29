import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer } from './platform-helpers.js';
import { q } from './messaging-helpers.js';
import { parseMetaNotices } from '../src/modules/waba-notices/parse.js';

const FORWARD = `Your WhatsApp Business account is violating policy
Hi the owner,
   Policy issue unchangedThe review you requested for 918036371875-BM14-Wa... has confirmed that the account's activity violates WhatsApp's WhatsApp Terms for WhatsApp Business Platform against sending spam.The issue remains unchanged.
Hi the owner,
   Account activity issueWhatsApp Business account 918116154465-WA.Team V2 – 2396156803543000 has been identified as sending spam.This activity does not comply with WhatsApp Terms for WhatsApp Business Platform.
Hi Neha,
   Account activity issueWhatsApp Business account 918936158261-NS2-Wa.... – 920064053290162 has been identified as sending spam.
Hi the owner,
   Account activity issueWhatsApp Business account 918116154465-WA.Team V2 – 2396156803543000 has been identified as sending spam.
Account activity issueWhatsApp Business account SC - KZU - 918123260731 – 20304362506869470 has been identified as sending spam.`;

describe('Meta policy notices put numbers in the do-not-use zone (20 Oct 2026)', () => {
  it('parses every notice in a forward once, with the number from the account name and Meta\'s WABA id', () => {
    const n = parseMetaNotices(FORWARD);
    expect(n.map((x) => [x.kind, x.number, x.metaWabaId])).toEqual([
      ['spam', '+918116154465', '2396156803543000'], ['spam', '+918936158261', '920064053290162'], ['spam', '+918123260731', '20304362506869470'],
      ['review_confirmed', '+918036371875', null],
    ]);
    expect(n[2]!.accountName).toBe('SC - KZU - 918123260731');
    expect(parseMetaNotices('Your WhatsApp Business account review is complete. The issue has been resolved.')).toEqual([]);
  });

  describe('routes', () => {
    let ctx: Awaited<ReturnType<typeof makeApp>>;
    let admin: string, manager: string, agent: string;
    beforeAll(async () => { ctx = await makeApp(); });
    afterAll(async () => { await ctx.close(); });
    beforeEach(async () => {
      await truncateAll(ctx.pool);
      admin = await loginAs(ctx.app, 'admin'); manager = await loginAs(ctx.app, 'manager'); agent = await loginAs(ctx.app, 'agent');
      await q(ctx.app, `insert into waba_numbers (number, bm, platform, waba_id, sheet_quality, sheet_status) values
        ('+918116154465', 'BM15', 'wa.team', 'W-A', 'RED', 'CONNECTED'), ('+919407644988', 'BM15', 'wa.team', 'W-A', 'GREEN', 'CONNECTED'),
        ('+918036371875', 'BM14', 'wa.team', 'W-B', 'RED', 'CONNECTED'), ('+917880917958', 'BM14', 'wa.team', 'W-B', 'GREEN', 'CONNECTED'),
        ('+918942188518', 'NS2', 'wa.team', '920064053290162', 'GREEN', 'CONNECTED'), ('+918942188519', 'NS2', 'wa.team', 'W-C', 'GREEN', 'CONNECTED')`);
    });

    it('marks the named number, its WABA partners from the sheet and any number under Meta\'s id; a repeat of the same email changes nothing', async () => {
      const r = await ctx.app.inject({ method: 'POST', url: '/v1/waba-notices/apply', headers: bearer(manager), payload: { text: FORWARD, subject: 'Your WhatsApp Business account is violating policy', receivedAt: '2026-10-20T04:06:17Z', messageId: 'm1' } });
      expect(r.statusCode, r.body).toBe(201);
      const out = r.json();
      expect(out.parsed).toBe(4);
      // 918116154465 + partner 919407644988 (same sheet WABA); 918936158261 (not in the registry, still blocked) + 918942188518 (registry row under Meta's id);
      // 918123260731 (not in the registry); 918036371875 + partner 917880917958 from the review.
      expect(out.numbersMarked).toEqual(['+917880917958', '+918036371875', '+918116154465', '+918123260731', '+918936158261', '+918942188518', '+919407644988']);
      expect(out.rulesAdded).toBe(7);
      const rules = await q<{ target: string; note: string }>(ctx.app, `select target, note from planner_rules where kind = 'waba' and action = 'never' order by target`);
      expect(rules.map((x) => x.target)).toEqual(out.numbersMarked);
      expect(rules.find((x) => x.target === '+919407644988')!.note).toContain('shares its WABA with +918116154465');
      expect(rules.find((x) => x.target === '+918116154465')!.note).toMatch(/^Meta notice 20-10-2026: sending spam, account 918116154465-WA.Team V2$/);
      // The registry shows the reason right away; the untouched number keeps none.
      expect((await q<{ n: string }>(ctx.app, `select count(*)::text as n from waba_numbers where excluded_reason like 'Meta notice%'`))[0]!.n).toBe('5');
      expect((await q<{ r: string | null }>(ctx.app, `select excluded_reason as r from waba_numbers where number = '+918942188519'`))[0]!.r).toBeNull();
      // Same email again: duplicates, no new rules.
      const again = await ctx.app.inject({ method: 'POST', url: '/v1/waba-notices/apply', headers: bearer(manager), payload: { text: FORWARD, messageId: 'm1' } });
      expect(again.json()).toMatchObject({ parsed: 4, rulesAdded: 0, numbersMarked: [] });
      expect(again.json().notices.every((n: { duplicate: boolean }) => n.duplicate)).toBe(true);
      const list = (await ctx.app.inject({ method: 'GET', url: '/v1/waba-notices', headers: bearer(manager) })).json();
      expect(list.active).toBe(4);
      expect(list.data[0]).toMatchObject({ source: 'paste', subject: 'Your WhatsApp Business account is violating policy' });
      expect((await ctx.app.inject({ method: 'GET', url: '/v1/waba-notices', headers: bearer(agent) })).statusCode).toBe(403);
    });

    it('clearing a notice releases its numbers unless another notice still names them; only Meta-notice rules are removed', async () => {
      await q(ctx.app, `insert into planner_rules (id, kind, target, action, note) values (gen_random_uuid(), 'waba', '+917880917958', 'never', 'the owner: keep blocked')`);
      const res2 = await ctx.app.inject({ method: 'POST', url: '/v1/waba-notices/apply', headers: bearer(admin), payload: { text: FORWARD, messageId: 'm2' } });
      expect(res2.statusCode, res2.body).toBe(201);
      const r = res2.json();
      expect(r.rulesAdded).toBe(6);
      const list = (await ctx.app.inject({ method: 'GET', url: '/v1/waba-notices', headers: bearer(admin) })).json();
      const review = list.data.find((n: { kind: string }) => n.kind === 'review_confirmed');
      const cleared = await ctx.app.inject({ method: 'POST', url: `/v1/waba-notices/${review.id}/clear`, headers: bearer(admin) });
      expect(cleared.json()).toEqual({ released: ['+917880917958', '+918036371875'], kept: [] });
      // the owner's own rule on the partner stays; the module's rule on the named number is gone.
      expect((await q<{ target: string; note: string }>(ctx.app, `select target, note from planner_rules where target in ('+917880917958', '+918036371875') order by target`))).toEqual([{ target: '+917880917958', note: 'the owner: keep blocked' }]);
      expect((await ctx.app.inject({ method: 'POST', url: `/v1/waba-notices/${review.id}/clear`, headers: bearer(manager) })).statusCode).toBe(403);
    });

    it('the Gmail script\'s webhook needs the token: 503 before one exists, 401 with a wrong one, 201 with the right one', async () => {
      const body = { text: FORWARD, subject: 'Your WhatsApp Business account is violating policy', messageId: 'gmail-1' };
      expect((await ctx.app.inject({ method: 'POST', url: '/v1/webhooks/meta-notice', payload: body })).statusCode).toBe(503);
      const made = await ctx.app.inject({ method: 'POST', url: '/v1/waba-notices/webhook-token', headers: bearer(admin) });
      expect(made.statusCode).toBe(201);
      const token = made.json().token as string;
      expect(token.length).toBeGreaterThan(20);
      expect((await ctx.app.inject({ method: 'POST', url: '/v1/webhooks/meta-notice', headers: { 'x-notice-token': 'nope' }, payload: body })).statusCode).toBe(401);
      const ok = await ctx.app.inject({ method: 'POST', url: '/v1/webhooks/meta-notice', headers: { 'x-notice-token': token }, payload: body });
      expect(ok.statusCode, ok.body).toBe(201);
      expect(ok.json().numbersMarked).toHaveLength(7);
      expect((await q<{ s: string }>(ctx.app, `select distinct source as s from waba_policy_notices`))[0]!.s).toBe('webhook');
      expect((await ctx.app.inject({ method: 'GET', url: '/v1/waba-notices', headers: bearer(admin) })).json().webhook.configured).toBe(true);
      expect((await ctx.app.inject({ method: 'POST', url: '/v1/waba-notices/webhook-token', headers: bearer(manager) })).statusCode).toBe(403);
    });
  });
});
