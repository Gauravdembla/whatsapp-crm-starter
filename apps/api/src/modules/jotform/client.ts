import type { FastifyInstance } from 'fastify';
import { badRequest, conflict } from '../../lib/errors.js';
import { getFetch, truncate } from '../../lib/http.js';
import { loadJotformKey, loadJotformSettings, PAYMENT_FIELDS, type JotformSettings, type Mapping, type PaymentField } from './settings.js';

const TIMEOUT_MS = 30_000;

export interface JotformQuestion { qid: string; type: string; text: string; name: string; order: number; options: string[] | null; required: boolean }

export interface PaymentEntry {
  name: string; phone: string; email: string | null; amount: string; paidAt: Date; source: string; paymentId: string; product: string | null; notes: string | null;
}

interface ApiReply { responseCode?: number; message?: string; content?: unknown }

async function call(s: JotformSettings, key: string, path: string, init: RequestInit = {}): Promise<ApiReply> {
  let res: Response;
  try { res = await getFetch()(`${s.apiBase}${path}`, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), apikey: key }, signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch (err) { throw conflict('jotform_unreachable', `Could not reach JotForm: ${(err as Error).message.slice(0, 200)}`); }
  const text = await res.text().catch(() => '');
  let body: ApiReply = {};
  try { body = JSON.parse(text) as ApiReply; } catch { /* not JSON: reported below */ }
  if (!res.ok || (body.responseCode && body.responseCode >= 400)) {
    const why = body.message ?? truncate(text, 200);
    if (res.status === 401 || body.responseCode === 401) throw conflict('jotform_key', `JotForm refused the API key: ${why}`);
    throw conflict('jotform_failed', `JotForm answered HTTP ${body.responseCode ?? res.status}: ${why}`);
  }
  return body;
}

async function keyOrFail(app: FastifyInstance): Promise<string> {
  const key = await loadJotformKey(app);
  if (!key) throw badRequest('No JotForm API key is saved. Paste it in Settings → Integrations → JotForm first.');
  return key;
}

/** The form's questions, in form order, so the mapping can be chosen from real fields rather than guessed. */
export async function listQuestions(app: FastifyInstance): Promise<JotformQuestion[]> {
  const s = await loadJotformSettings(app);
  const body = await call(s, await keyOrFail(app), `/form/${encodeURIComponent(s.formId)}/questions`);
  const content = (body.content ?? {}) as Record<string, { qid?: string; type?: string; text?: string; name?: string; order?: string | number; options?: string; required?: string }>;
  return Object.values(content)
    .filter((q) => q.qid && q.type && !/^control_(head|button|divider|pagebreak|text|image|captcha)$/.test(q.type))
    .map((q) => ({ qid: String(q.qid), type: q.type!, text: q.text ?? '', name: q.name ?? '', order: Number(q.order ?? 0), options: q.options ? q.options.split('|') : null, required: q.required === 'Yes' }))
    .sort((a, b) => a.order - b.order);
}

const HINTS: Record<PaymentField, RegExp> = {
  name: /name/i, phone: /mobile|phone|whatsapp|contact no/i, email: /e-?mail/i, amount: /amount|fee|price|paid/i,
  paidAt: /date|time|when/i, source: /source|mode|method|gateway|via/i, paymentId: /transaction|reference|utr|payment id|txn|ref/i,
  product: /product|course|program|workshop|masterclass|item|plan/i, notes: /note|remark|comment/i,
};
/** 22 Oct 2026: the form's "Masterclass" dropdown is a part-payment picker; the product is "Program Name", the choice that lists the programs. */
const PRODUCT_PICK = /program|product|course|item/i;

/** A first mapping from the questions' labels; the owner corrects it on the card. Each question is used once. */
export function suggestMapping(questions: JotformQuestion[]): Mapping {
  const out: Mapping = {};
  const taken = new Set<string>();
  for (const f of PAYMENT_FIELDS) {
    const fits = (x: JotformQuestion) => !taken.has(x.qid) && HINTS[f].test(`${x.text} ${x.name}`) && (f !== 'name' || x.type === 'control_fullname' || !/user|file|program/i.test(x.text));
    const q = (f === 'product' ? questions.find((x) => fits(x) && PRODUCT_PICK.test(`${x.text} ${x.name}`) && !!x.options) : undefined) ?? questions.find(fits);
    if (q) { out[f] = q.qid; taken.add(q.qid); }
  }
  return out;
}

const two = (n: number) => String(n).padStart(2, '0');

/** One question's answer in the shape JotForm's submissions API expects for that question type. */
function answer(q: JotformQuestion, field: PaymentField, e: PaymentEntry, body: URLSearchParams): void {
  const k = `submission[${q.qid}]`;
  if (field === 'paidAt') {
    const d = new Date(e.paidAt.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
    if (q.type === 'control_datetime') {
      body.set(`${k}[month]`, two(d.getMonth() + 1)); body.set(`${k}[day]`, two(d.getDate())); body.set(`${k}[year]`, String(d.getFullYear()));
      body.set(`${k}[hour]`, two(d.getHours() % 12 || 12)); body.set(`${k}[min]`, two(d.getMinutes())); body.set(`${k}[ampm]`, d.getHours() < 12 ? 'AM' : 'PM');
    } else body.set(k, `${two(d.getDate())}-${two(d.getMonth() + 1)}-${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`);
    return;
  }
  const value = field === 'name' ? e.name : field === 'phone' ? e.phone : field === 'email' ? e.email ?? '' : field === 'amount' ? e.amount
    : field === 'source' ? e.source : field === 'paymentId' ? e.paymentId : field === 'product' ? e.product ?? '' : e.notes ?? '';
  if (!value) return;
  if (q.type === 'control_fullname') {
    const parts = value.trim().split(/\s+/);
    body.set(`${k}[first]`, parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0]!);
    body.set(`${k}[last]`, parts.length > 1 ? parts[parts.length - 1]! : '');
  } else if (q.type === 'control_phone') body.set(`${k}[full]`, value);
  else body.set(k, value);
}

/** The submission body for a payment, built from the saved mapping. A mapped question that no longer exists is reported, not skipped silently. */
export function submissionBody(questions: JotformQuestion[], mapping: Mapping, e: PaymentEntry): { body: URLSearchParams; fields: Record<string, string> } {
  const body = new URLSearchParams();
  const fields: Record<string, string> = {};
  const byQid = new Map(questions.map((q) => [q.qid, q]));
  for (const f of PAYMENT_FIELDS) {
    const qid = mapping[f];
    if (!qid) continue;
    const q = byQid.get(qid);
    if (!q) throw badRequest(`The form no longer has the question mapped for "${f}" (id ${qid}). Open Settings → Integrations → JotForm and map it again.`);
    answer(q, f, e, body);
    fields[f] = q.text || q.name;
  }
  if (!mapping.name && !mapping.phone) throw badRequest('Map at least the name and mobile questions in Settings → Integrations → JotForm before recording a payment.');
  return { body, fields };
}

/** Posts one payment to the form. JotForm then files it where every payment goes: the payments sheet's Sheet1. */
export async function submitPayment(app: FastifyInstance, e: PaymentEntry): Promise<{ submissionId: string; url: string | null; fields: Record<string, string> }> {
  const s = await loadJotformSettings(app);
  const key = await keyOrFail(app);
  const { body, fields } = submissionBody(await listQuestions(app), s.mapping, e);
  const reply = await call(s, key, `/form/${encodeURIComponent(s.formId)}/submissions`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  const content = (reply.content ?? {}) as { submissionID?: string | number; URL?: string };
  if (!content.submissionID) throw conflict('jotform_failed', `JotForm accepted the call but returned no submission id: ${truncate(JSON.stringify(reply), 200)}`);
  return { submissionId: String(content.submissionID), url: content.URL ?? null, fields };
}
