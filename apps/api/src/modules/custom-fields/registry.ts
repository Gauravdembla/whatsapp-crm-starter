import { getTableColumns, isNull, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { FastifyInstance } from 'fastify';
import { contacts, customFieldDefinitions, type Db, type DbTx } from '@aoe/db';
import type { CustomFieldStorage, CustomFieldType } from '@aoe/shared';

export interface FieldDef {
  id: string; key: string; label: string; type: CustomFieldType; storage: CustomFieldStorage;
  columnName: string | null; isSensitive: boolean; isSystem: boolean; showInTable: boolean; position: number;
  options: string[] | null; description: string | null;
}

/** Read-only view used by the filter compiler and DTO mappers; stubbable in unit tests. */
export interface FieldResolver {
  byKey(key: string): FieldDef | undefined;
  resolve(keyOrLabel: string): FieldDef | undefined;
  all(): FieldDef[];
}

export interface CustomFieldRegistry extends FieldResolver {
  load(): Promise<FieldResolver>;
  invalidate(): void;
}

export interface ContactColumn { prop: keyof typeof contacts.$inferSelect; column: PgColumn }
const contactColumnsByName = new Map<string, ContactColumn>(
  Object.entries(getTableColumns(contacts)).map(([prop, column]) => [column.name, { prop: prop as ContactColumn['prop'], column }]),
);
/** Resolves a promoted definition's `column_name` to the Drizzle column (and row property). */
export function contactColumn(columnName: string): ContactColumn | undefined { return contactColumnsByName.get(columnName); }

export function makeResolver(defs: FieldDef[]): FieldResolver {
  const byKey = new Map(defs.map(d => [d.key, d]));
  const byLabel = new Map(defs.map(d => [d.label.toLowerCase(), d]));
  return {
    byKey: (k) => byKey.get(k),
    resolve: (s) => byKey.get(s) ?? byLabel.get(s.toLowerCase()),
    all: () => defs,
  };
}

export const toFieldDef = (r: typeof customFieldDefinitions.$inferSelect): FieldDef => ({
  id: r.id, key: r.key, label: r.label, type: r.type, storage: r.storage, columnName: r.columnName, isSensitive: r.isSensitive,
  isSystem: r.isSystem, showInTable: r.showInTable, position: r.position, options: r.options, description: r.description,
});

const TTL_MS = 10_000;
const registries = new WeakMap<object, CustomFieldRegistry>();

/** In-process cache of active definitions, keyed by app.db so every module (and encapsulated plugin) shares one instance. */
export function customFieldRegistry(app: FastifyInstance): CustomFieldRegistry {
  const cached = registries.get(app.db);
  if (cached) return cached;
  const reg = createRegistry(app.db);
  registries.set(app.db, reg);
  return reg;
}

function createRegistry(db: Db): CustomFieldRegistry {
  let current: FieldResolver = makeResolver([]);
  let loadedAt = 0;
  let inflight: Promise<FieldResolver> | null = null;

  const load = async (): Promise<FieldResolver> => {
    if (Date.now() - loadedAt < TTL_MS) return current;
    if (!inflight) {
      inflight = loadDefinitions(db).then((defs) => { current = makeResolver(defs); loadedAt = Date.now(); return current; })
        .finally(() => { inflight = null; });
    }
    return inflight;
  };
  return {
    load,
    invalidate: () => { loadedAt = 0; },
    byKey: (k) => current.byKey(k),
    resolve: (s) => current.resolve(s),
    all: () => current.all(),
  };
}

export async function loadDefinitions(db: Db | DbTx, where: SQL | undefined = isNull(customFieldDefinitions.archivedAt)): Promise<FieldDef[]> {
  const rows = await db.select().from(customFieldDefinitions).where(where).orderBy(customFieldDefinitions.position, customFieldDefinitions.createdAt);
  return rows.map(toFieldDef);
}
