import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { FastifyRequest } from 'fastify';
import { replyIgnoreRules } from '@aoe/db';
import { eq } from 'drizzle-orm';
import { newId } from '../../lib/ids.js';
import { notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import type { CreateIgnoreRuleInput, PatchIgnoreRuleInput } from './types.js';

interface RuleRow {
  id: string; pattern: string | null; match: string; type: string | null; note: string | null;
  is_enabled: boolean; matched: number; created_at: string; updated_at: string;
}

const toDto = (r: RuleRow) => ({
  id: r.id, pattern: r.pattern, match: r.match as 'exact' | 'contains' | 'starts_with', type: r.type, note: r.note,
  isEnabled: r.is_enabled, matched: Number(r.matched), createdAt: new Date(r.created_at), updatedAt: new Date(r.updated_at),
});

/**
 * Re-decides `is_ignored` for every stored reply. Enabled rules are applied in creation order and
 * the first match wins, so removing or disabling one releases the replies it was hiding.
 */
async function reapply(app: FastifyInstance): Promise<number> {
  const res = await app.db.execute(sql`
    with decided as (
      select im.id,
             (select r.id from reply_ignore_rules r
               where r.is_enabled and reply_matches_rule(im.text_body, im.type, r.pattern, r.match, r.type)
               order by r.created_at, r.id limit 1) as rule_id
      from inbound_messages im
    )
    update inbound_messages im
       set is_ignored = (d.rule_id is not null), ignored_rule_id = d.rule_id
      from decided d
     where im.id = d.id and (im.is_ignored <> (d.rule_id is not null) or im.ignored_rule_id is distinct from d.rule_id)
    returning im.id`);
  return res.rows.length;
}

export function ignoreRulesService(app: FastifyInstance) {
  const listRows = async (id?: string) => {
    const res = await app.db.execute(sql`
      select r.id, r.pattern, r.match, r.type, r.note, r.is_enabled, r.created_at, r.updated_at,
             (select count(*) from inbound_messages im where im.ignored_rule_id = r.id)::int as matched
      from reply_ignore_rules r
      ${id ? sql`where r.id = ${id}` : sql``}
      order by r.created_at`);
    return (res.rows as unknown as RuleRow[]).map(toDto);
  };

  const getOne = async (id: string) => {
    const [row] = await listRows(id);
    if (!row) throw notFound('Ignore rule');
    return row;
  };

  return {
    list: () => listRows(),

    async create(body: CreateIgnoreRuleInput, req: FastifyRequest) {
      const id = newId();
      await app.db.insert(replyIgnoreRules).values({
        id, pattern: body.pattern?.trim() ?? null, match: body.match, type: body.type ?? null,
        note: body.note ?? null, isEnabled: body.isEnabled,
        createdBy: req.auth?.kind === 'user' ? req.auth.id : null,
      });
      const hidden = await reapply(app);
      await audit(app.db, req, { action: 'reply_ignore_rule.create', entityType: 'reply_ignore_rule', entityId: id, changes: { after: { pattern: body.pattern, match: body.match, type: body.type } } });
      return { rule: await getOne(id), hidden };
    },

    async patch(id: string, body: PatchIgnoreRuleInput, req: FastifyRequest) {
      const before = await getOne(id);
      await app.db.update(replyIgnoreRules).set({
        ...(body.pattern !== undefined ? { pattern: body.pattern } : {}),
        ...(body.match !== undefined ? { match: body.match } : {}),
        ...(body.type !== undefined ? { type: body.type } : {}),
        ...(body.note !== undefined ? { note: body.note } : {}),
        ...(body.isEnabled !== undefined ? { isEnabled: body.isEnabled } : {}),
        updatedAt: new Date(),
      }).where(eq(replyIgnoreRules.id, id));
      const hidden = await reapply(app);
      await audit(app.db, req, { action: 'reply_ignore_rule.update', entityType: 'reply_ignore_rule', entityId: id, changes: { before: { pattern: before.pattern, isEnabled: before.isEnabled }, after: body } });
      return { rule: await getOne(id), hidden };
    },

    async remove(id: string, req: FastifyRequest) {
      const before = await getOne(id);
      await app.db.delete(replyIgnoreRules).where(eq(replyIgnoreRules.id, id));
      const released = await reapply(app);
      await audit(app.db, req, { action: 'reply_ignore_rule.delete', entityType: 'reply_ignore_rule', entityId: id, changes: { before: { pattern: before.pattern, match: before.match } } });
      return { released };
    },
  };
}

/** Applies the rules to one freshly stored reply. */
export async function markIfIgnored(app: FastifyInstance, inboundId: number): Promise<boolean> {
  const res = await app.db.execute(sql`
    update inbound_messages im
       set is_ignored = true, ignored_rule_id = r.id
      from reply_ignore_rules r
     where im.id = ${inboundId} and r.is_enabled
       and reply_matches_rule(im.text_body, im.type, r.pattern, r.match, r.type)
    returning im.id`);
  return res.rows.length > 0;
}
