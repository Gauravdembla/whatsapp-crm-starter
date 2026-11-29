import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { contacts, customFieldDefinitions } from '@aoe/db';
import { slugKey } from '@aoe/normaliser';
import { newId } from '../../lib/ids.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { customFieldRegistry, contactColumn, toFieldDef, type FieldDef } from './registry.js';
import type { CreateCustomFieldInput, CustomFieldDto, PatchCustomFieldInput } from './schemas.js';

type Row = typeof customFieldDefinitions.$inferSelect;

export const toCustomFieldDto = (r: Row): CustomFieldDto => ({ ...toFieldDef(r), createdAt: r.createdAt, updatedAt: r.updatedAt, archivedAt: r.archivedAt });

export function customFieldsService(app: FastifyInstance) {
  const db = app.db;
  const registry = customFieldRegistry(app);

  async function getRow(id: string): Promise<Row> {
    const [r] = await db.select().from(customFieldDefinitions).where(eq(customFieldDefinitions.id, id)).limit(1);
    if (!r) throw notFound('Custom field');
    return r;
  }

  /** True when any contact carries a value for this definition (blocks type changes). */
  async function hasValues(def: FieldDef): Promise<boolean> {
    const col = def.storage === 'column' && def.columnName ? contactColumn(def.columnName)?.column : undefined;
    const predicate = col ? isNotNull(col) : sql`${contacts.attributes} ? ${def.key}`;
    const [r] = await db.select({ id: contacts.id }).from(contacts).where(predicate).limit(1);
    return !!r;
  }

  /** Creates a jsonb-storage definition; with `reuseExisting` returns an active duplicate instead of conflicting. */
  async function create(input: CreateCustomFieldInput, req: FastifyRequest | null, opts: { reuseExisting?: boolean } = {}): Promise<Row> {
    const key = slugKey(input.label);
    const [existing] = await db.select().from(customFieldDefinitions)
      .where(sql`${customFieldDefinitions.key} = ${key} or (lower(${customFieldDefinitions.label}) = ${input.label.toLowerCase()} and ${customFieldDefinitions.archivedAt} is null)`).limit(1);
    if (existing) {
      if (opts.reuseExisting && !existing.archivedAt) return existing;
      throw conflict('custom_field_exists', `A custom field with key "${key}" already exists`, { existingId: existing.id, key, archived: !!existing.archivedAt });
    }
    const [agg] = await db.select({ max: sql<number>`coalesce(max(${customFieldDefinitions.position}), -1)::int` }).from(customFieldDefinitions);
    const [row] = await db.insert(customFieldDefinitions).values({
      id: newId(), key, label: input.label, description: input.description ?? null, type: input.type, storage: 'jsonb', columnName: null,
      showInTable: input.showInTable, isSensitive: input.isSensitive, options: input.options ?? null, position: input.position ?? (agg?.max ?? -1) + 1,
    }).returning();
    registry.invalidate();
    await audit(db, req, { action: 'custom_field.create', entityType: 'custom_field', entityId: row!.id, changes: { after: { key, label: input.label, type: input.type } } });
    return row!;
  }

  return {
    registry,
    create,
    toDto: toCustomFieldDto,

    async list(includeArchived: boolean) {
      const rows = await db.select().from(customFieldDefinitions).where(includeArchived ? undefined : isNull(customFieldDefinitions.archivedAt))
        .orderBy(customFieldDefinitions.position, customFieldDefinitions.createdAt);
      return rows.map(toCustomFieldDto);
    },
    get: async (id: string) => toCustomFieldDto(await getRow(id)),

    async patch(id: string, input: PatchCustomFieldInput, req: FastifyRequest) {
      const cur = await getRow(id);
      if (cur.archivedAt) throw badRequest('Cannot edit an archived custom field');
      if (input.type !== undefined && input.type !== cur.type) {
        if (cur.storage === 'column') throw badRequest('Promoted (column) fields cannot change type');
        if (await hasValues(toFieldDef(cur))) throw conflict('custom_field_has_values', 'Type cannot change while contacts hold values for this field');
      }
      if (input.label !== undefined && input.label.toLowerCase() !== cur.label.toLowerCase()) {
        const [dupe] = await db.select({ id: customFieldDefinitions.id }).from(customFieldDefinitions)
          .where(and(sql`lower(${customFieldDefinitions.label}) = ${input.label.toLowerCase()}`, isNull(customFieldDefinitions.archivedAt))).limit(1);
        if (dupe) throw conflict('custom_field_exists', 'Another custom field uses this label', { existingId: dupe.id });
      }
      const [row] = await db.update(customFieldDefinitions).set({
        ...(input.label !== undefined ? { label: input.label } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.showInTable !== undefined ? { showInTable: input.showInTable } : {}),
        ...(input.isSensitive !== undefined ? { isSensitive: input.isSensitive } : {}),
        ...(input.options !== undefined ? { options: input.options } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
      }).where(eq(customFieldDefinitions.id, id)).returning();
      registry.invalidate();
      await audit(db, req, { action: 'custom_field.update', entityType: 'custom_field', entityId: id, changes: { before: { label: cur.label, type: cur.type }, after: input } });
      return toCustomFieldDto(row!);
    },

    async archive(id: string, req: FastifyRequest) {
      const cur = await getRow(id);
      if (cur.isSystem || cur.storage === 'column') throw badRequest('System (promoted) fields cannot be archived');
      if (!cur.archivedAt) await db.update(customFieldDefinitions).set({ archivedAt: new Date() }).where(eq(customFieldDefinitions.id, id));
      registry.invalidate();
      await audit(db, req, { action: 'custom_field.archive', entityType: 'custom_field', entityId: id });
    },

    /** CREATE INDEX CONCURRENTLY cannot run inside a transaction, so it goes through the raw pool (autocommit). */
    async createIndex(id: string, req: FastifyRequest) {
      const cur = await getRow(id);
      if (cur.storage !== 'jsonb') throw badRequest('Promoted fields are indexed by migration, not on demand');
      const indexName = `contacts_attr_${cur.key}_ix`.slice(0, 63);
      const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
      const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;
      await app.pool.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${ident(indexName)} ON contacts ((attributes->>${literal(cur.key)}))`);
      await audit(db, req, { action: 'custom_field.index', entityType: 'custom_field', entityId: id, changes: { after: { indexName } } });
      return indexName;
    },
  };
}
