import { eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { contactTags, tags, type Db, type DbTx } from '@aoe/db';
import { newId } from '../../lib/ids.js';
import { conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import type { TagDto, TagRef } from './schemas.js';

type Row = typeof tags.$inferSelect;
const normalise = (name: string) => name.trim().toLowerCase();

/** Resolves tag names to rows, creating any that do not exist (case-insensitive). Safe under concurrency via ON CONFLICT. */
export async function ensureTags(db: Db | DbTx, names: string[]): Promise<TagRef[]> {
  const byKey = new Map<string, string>();
  for (const n of names) if (!byKey.has(normalise(n))) byKey.set(normalise(n), n.trim());
  const wanted = [...byKey.entries()].filter(([k]) => k.length > 0);
  if (!wanted.length) return [];
  const keys = wanted.map(([k]) => k);
  const found = await db.select({ id: tags.id, name: tags.name, color: tags.color, key: tags.nameNormalized }).from(tags).where(inArray(tags.nameNormalized, keys));
  const have = new Set(found.map(r => r.key));
  const missing = wanted.filter(([k]) => !have.has(k)).map(([, name]) => ({ id: newId(), name }));
  if (missing.length) {
    await db.insert(tags).values(missing).onConflictDoNothing();
    const again = await db.select({ id: tags.id, name: tags.name, color: tags.color, key: tags.nameNormalized }).from(tags).where(inArray(tags.nameNormalized, keys));
    return again.map(({ id, name, color }) => ({ id, name, color }));
  }
  return found.map(({ id, name, color }) => ({ id, name, color }));
}

export function tagsService(app: FastifyInstance) {
  const db = app.db;
  const usageOf = async (id: string) => {
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(contactTags).where(eq(contactTags.tagId, id));
    return r?.n ?? 0;
  };
  const toDto = (r: Row, contactCount: number): TagDto => ({ id: r.id, name: r.name, color: r.color, contactCount, createdAt: r.createdAt, updatedAt: r.updatedAt });
  async function getRow(id: string): Promise<Row> {
    const [r] = await db.select().from(tags).where(eq(tags.id, id)).limit(1);
    if (!r) throw notFound('Tag');
    return r;
  }

  return {
    async list(): Promise<TagDto[]> {
      const rows = await db.select({ tag: tags, n: sql<number>`(select count(*) from ${contactTags} where ${contactTags.tagId} = ${tags.id})::int` })
        .from(tags).orderBy(tags.name);
      return rows.map(r => toDto(r.tag, r.n));
    },
    async get(id: string): Promise<TagDto> { return toDto(await getRow(id), await usageOf(id)); },

    async create(input: { name: string; color?: string | null }, req: FastifyRequest): Promise<TagDto> {
      const [dupe] = await db.select({ id: tags.id }).from(tags).where(eq(tags.nameNormalized, normalise(input.name))).limit(1);
      if (dupe) throw conflict('tag_exists', 'A tag with this name already exists', { existingId: dupe.id });
      const [row] = await db.insert(tags).values({ id: newId(), name: input.name.trim(), color: input.color ?? null }).returning();
      await audit(db, req, { action: 'tag.create', entityType: 'tag', entityId: row!.id, changes: { after: { name: row!.name } } });
      return toDto(row!, 0);
    },

    async patch(id: string, input: { name?: string; color?: string | null }, req: FastifyRequest): Promise<TagDto> {
      const cur = await getRow(id);
      if (input.name !== undefined && normalise(input.name) !== cur.nameNormalized) {
        const [dupe] = await db.select({ id: tags.id }).from(tags).where(eq(tags.nameNormalized, normalise(input.name))).limit(1);
        if (dupe) throw conflict('tag_exists', 'A tag with this name already exists', { existingId: dupe.id });
      }
      const [row] = await db.update(tags).set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
      }).where(eq(tags.id, id)).returning();
      await audit(db, req, { action: 'tag.update', entityType: 'tag', entityId: id, changes: { before: { name: cur.name, color: cur.color }, after: input } });
      return toDto(row!, await usageOf(id));
    },

    /** Deleting a tag that is applied to contacts requires `force`; the usage count is always reported. */
    async remove(id: string, force: boolean, req: FastifyRequest): Promise<number> {
      await getRow(id);
      const usage = await usageOf(id);
      if (usage > 0 && !force) throw conflict('tag_in_use', `Tag is applied to ${usage} contacts; pass force=true to remove it`, { usage });
      await db.delete(tags).where(eq(tags.id, id));
      await audit(db, req, { action: 'tag.delete', entityType: 'tag', entityId: id, changes: { before: { usage } } });
      return usage;
    },
  };
}
