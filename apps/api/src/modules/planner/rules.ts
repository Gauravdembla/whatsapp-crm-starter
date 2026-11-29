import type { FastifyInstance, FastifyRequest } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { plannerRules } from '@aoe/db';
import { leadSourceLabel } from '@aoe/shared';
import { audit } from '../../lib/audit.js';
import { notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { wabaNumber } from '../sheet-sync/senders.js';
import type { RuleBody } from './schemas.js';

export type Rule = typeof plannerRules.$inferSelect;

export const userId = (req: FastifyRequest) => (req.auth?.kind === 'user' ? req.auth.id : null);

export const ruleOut = (r: Rule) => ({
  id: r.id, kind: r.kind as 'data' | 'waba', target: r.target, label: r.kind === 'data' ? leadSourceLabel(r.target) : r.target,
  action: r.action as 'never' | 'always' | 'max' | 'batches', value: r.value, note: r.note, until: r.until, createdAt: r.createdAt,
});

/** The rules for a webinar on `date`: one with an end date stops applying on that date. */
export const activeOn = (rules: Rule[], date: string) => rules.filter((r) => !r.until || date < r.until);

/** the owner's standing feedback: the same kind, target and action replaces the earlier rule. */
export function plannerRulesService(app: FastifyInstance) {
  const list = () => app.db.select().from(plannerRules).orderBy(asc(plannerRules.kind), asc(plannerRules.createdAt));
  async function save(body: RuleBody, req: FastifyRequest) {
    const target = body.kind === 'waba' ? (wabaNumber(body.target) ?? body.target) : body.target;
    const values = { kind: body.kind, target, action: body.action, value: body.value ?? null, note: body.note ?? null, until: body.until ?? null };
    const [row] = await app.db.insert(plannerRules).values({ id: newId(), ...values, createdBy: userId(req) })
      .onConflictDoUpdate({ target: [plannerRules.kind, plannerRules.target, plannerRules.action], set: { value: values.value, note: values.note, until: values.until } }).returning();
    await audit(app.db, req, { action: 'planner.rule.save', entityType: 'planner_rule', entityId: row!.id, changes: { after: values } });
    return row!;
  }
  async function remove(id: string, req: FastifyRequest) {
    const [row] = await app.db.delete(plannerRules).where(eq(plannerRules.id, id)).returning();
    if (!row) throw notFound('Rule not found');
    await audit(app.db, req, { action: 'planner.rule.delete', entityType: 'planner_rule', entityId: id, changes: { before: { kind: row.kind, target: row.target, action: row.action, value: row.value } } });
  }
  return { list, save, remove };
}
