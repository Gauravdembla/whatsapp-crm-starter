import 'dotenv/config';
import { v7 as uuidv7 } from 'uuid';
import { sql } from 'drizzle-orm';
import { createPool, createDb } from '../client.js';
import { customFieldDefinitions, tags, webinarTagRules } from '../schema/index.js';
import { SEED_CUSTOM_FIELDS, SEED_TAGS } from './custom-fields.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL required');
const pool = createPool(url, 4);
const db = createDb(pool);

await db.insert(customFieldDefinitions).values(SEED_CUSTOM_FIELDS.map((f, i) => ({
  id: uuidv7(), key: f.key, label: f.label, type: f.type ?? 'string', storage: f.storage,
  columnName: f.columnName ?? null, showInTable: f.showInTable ?? false, isSystem: f.storage === 'column',
  isSensitive: f.isSensitive ?? false, position: i,
}))).onConflictDoNothing({ target: customFieldDefinitions.key });

await db.insert(tags).values(SEED_TAGS.map((name) => ({ id: uuidv7(), name }))).onConflictDoNothing();

await db.insert(webinarTagRules).values({ id: uuidv7(), name: 'Default', prefixFormat: 'ddmmmyyyy', content: '', suffix: '', isDefault: true })
  .onConflictDoNothing();

const cf = await db.execute(sql`select count(*)::int as n from custom_field_definitions`);
console.log(`seeded: ${(cf.rows[0] as { n: number }).n} custom field definitions, ${SEED_TAGS.length} tags`);
await pool.end();
