import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { q } from './messaging-helpers.js';

const FORM = 'https://api.jotform.com/form/220103042730114';
const QUESTIONS = {
  '1': { qid: '1', type: 'control_head', text: 'Payment entry', name: 'heading', order: '1' },
  '3': { qid: '3', type: 'control_fullname', text: 'Customer Name', name: 'customerName', order: '2', required: 'Yes' },
  '4': { qid: '4', type: 'control_phone', text: 'Mobile Number', name: 'mobileNumber', order: '3', required: 'Yes' },
  '5': { qid: '5', type: 'control_email', text: 'Email', name: 'email', order: '4' },
  '6': { qid: '6', type: 'control_number', text: 'Amount Paid', name: 'amountPaid', order: '5' },
  '7': { qid: '7', type: 'control_datetime', text: 'Payment Date', name: 'paymentDate', order: '6' },
  '8': { qid: '8', type: 'control_dropdown', text: 'Payment Source', name: 'paymentSource', order: '7', options: 'Gpay|Razorpay|bank transfer' },
  '9': { qid: '9', type: 'control_textbox', text: 'Transaction / Payment Id', name: 'paymentId', order: '8' },
  '10': { qid: '10', type: 'control_dropdown', text: 'Acme Masterclass', name: 'mcPart', order: '9', options: 'Acme MC ( Part ) 5k|Acme MC ( Part ) 4k' },
  '12': { qid: '12', type: 'control_radio', text: 'Program Name', name: 'programName', order: '8', options: 'Acme Masterclass|Acme 101|Acme Card Deck' },
  '11': { qid: '11', type: 'control_button', text: 'Submit', name: 'submit', order: '10' },
};

describe('payments recorded through JotForm (19 Oct 2026)', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string, manager: string, agent: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => { await truncateAll(ctx.pool); admin = await loginAs(ctx.app, 'admin'); manager = await loginAs(ctx.app, 'manager'); agent = await loginAs(ctx.app, 'agent'); });

  it('keeps the key secret, reads the form\'s questions, suggests a mapping and records a payment in the form\'s own shape', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/jotform/settings', headers: bearer(admin) })).json()).toMatchObject({ formId: '220103042730114', hasApiKey: false, mapping: {} });
    // No key yet: recording and reading questions say so plainly.
    const early = await ctx.app.inject({ method: 'GET', url: '/v1/jotform/questions', headers: bearer(admin) });
    expect(early.statusCode).toBe(400);
    expect(early.json().detail).toContain('No JotForm API key');
    const saved = await ctx.app.inject({ method: 'PUT', url: '/v1/jotform/settings', headers: bearer(admin), payload: { apiKey: 'jf-secret-key-0123456789' } });
    expect(saved.json()).toMatchObject({ hasApiKey: true });
    expect(saved.body).not.toContain('jf-secret-key');
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/jotform/settings', headers: bearer(manager), payload: { formId: '123456' } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/jotform/settings', headers: bearer(agent) })).statusCode).toBe(403);

    const calls = fakeFetch((req) => {
      if (req.headers['apikey'] !== 'jf-secret-key-0123456789') return json(401, { responseCode: 401, message: 'Invalid API key' });
      if (req.url === `${FORM}/questions`) return json(200, { responseCode: 200, content: QUESTIONS });
      if (req.url === `${FORM}/submissions` && req.method === 'POST') return json(200, { responseCode: 200, message: 'success', content: { submissionID: '6231234567890', URL: 'https://www.jotform.com/submission/6231234567890' } });
      return json(404, { responseCode: 404, message: 'no' });
    });
    const qs = await ctx.app.inject({ method: 'GET', url: '/v1/jotform/questions', headers: bearer(manager) });
    expect(qs.statusCode, qs.body).toBe(200);
    expect(qs.json().questions.map((x: { qid: string }) => x.qid)).toEqual(['3', '4', '5', '6', '7', '8', '9', '12', '10']);
    // The product goes to "Program Name", the choice that lists the programs, not to the Masterclass part-payment dropdown (22 Oct 2026).
    expect(qs.json().suggested).toEqual({ name: '3', phone: '4', email: '5', amount: '6', paidAt: '7', source: '8', paymentId: '9', product: '12' });
    expect(qs.json().questions.find((x: { qid: string }) => x.qid === '8').options).toEqual(['Gpay', 'Razorpay', 'bank transfer']);

    // Mapping must be saved before a payment can go.
    const tooEarly = await ctx.app.inject({ method: 'POST', url: '/v1/jotform/payments', headers: bearer(manager), payload: { name: 'Ravi Kumar', phone: '9480703736', amount: '5999', paidAt: '2026-10-19T06:59:00.000Z', source: 'Gpay', paymentId: '317230179130' } });
    expect(tooEarly.statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/jotform/settings', headers: bearer(admin), payload: { mapping: qs.json().suggested } })).json().mapping).toMatchObject({ name: '3', phone: '4' });

    const rec = await ctx.app.inject({ method: 'POST', url: '/v1/jotform/payments', headers: bearer(manager), payload: {
      contactId: null, name: 'Ravi Kumar', phone: '9480703736', email: 'ravi.kumar@example.com', amount: '5999', paidAt: '2026-10-19T06:59:00.000Z', source: 'Gpay', paymentId: '317230179130', product: 'Masterclass',
    } });
    expect(rec.statusCode, rec.body).toBe(201);
    expect(rec.json()).toMatchObject({ submissionId: '6231234567890', url: 'https://www.jotform.com/submission/6231234567890', fields: { name: 'Customer Name', phone: 'Mobile Number', paidAt: 'Payment Date', product: 'Program Name' } });
    const post = calls.find((c) => c.url === `${FORM}/submissions`)!;
    expect(post.headers['content-type']).toBe('application/x-www-form-urlencoded');
    const sent = Object.fromEntries(new URLSearchParams(post.body));
    // Name split for the full-name field, phone in [full], the date in India time with a 12-hour clock, the source exactly as typed.
    expect(sent).toEqual({
      'submission[3][first]': 'Ravi', 'submission[3][last]': 'Kumar', 'submission[4][full]': '9480703736', 'submission[5]': 'ravi.kumar@example.com', 'submission[6]': '5999',
      'submission[7][month]': '10', 'submission[7][day]': '19', 'submission[7][year]': '2026', 'submission[7][hour]': '12', 'submission[7][min]': '29', 'submission[7][ampm]': 'PM',
      'submission[8]': 'Gpay', 'submission[9]': '317230179130', 'submission[12]': 'Masterclass',
    });
    expect((await q<{ n: string }>(ctx.app, `select count(*)::text as n from audit_log where action = 'jotform.payment'`))[0]!.n).toBe('1');
    // Agents may not record payments.
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/jotform/payments', headers: bearer(agent), payload: { name: 'x', phone: '9480703736', amount: '1', paidAt: '2026-10-19T06:59:00.000Z', source: 'Gpay', paymentId: 'a' } })).statusCode).toBe(403);
  });

  it('reports JotForm\'s refusal on screen: a wrong key is a 409 with the reason, nothing is written', async () => {
    await ctx.app.inject({ method: 'PUT', url: '/v1/jotform/settings', headers: bearer(admin), payload: { apiKey: 'wrong-key-0123456789abcdef', mapping: { name: '3', phone: '4' } } });
    fakeFetch(() => json(401, { responseCode: 401, message: 'Invalid API key' }));
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/jotform/payments', headers: bearer(admin), payload: { name: 'Ravi Kumar', phone: '9480703736', amount: '5999', paidAt: '2026-10-19T06:59:00.000Z', source: 'Gpay', paymentId: '317230179130' } });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ title: 'jotform_key', detail: expect.stringContaining('Invalid API key') });
    expect((await q<{ n: string }>(ctx.app, `select count(*)::text as n from audit_log where action = 'jotform.payment'`))[0]!.n).toBe('0');
  });
});
