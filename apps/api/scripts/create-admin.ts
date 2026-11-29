/** Usage: pnpm --filter @aoe/api tsx scripts/create-admin.ts <email> <password> [firstName] */
import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { createDb, createPool, users } from '@aoe/db';
import { hashPassword } from '../src/lib/crypto.js';
import { newId } from '../src/lib/ids.js';

const [email, password, firstName = 'Admin'] = process.argv.slice(2);
if (!email || !password) { console.error('usage: create-admin <email> <password> [firstName]'); process.exit(1); }
const pool = createPool(process.env.DATABASE_URL!, 2); const db = createDb(pool);
const e = email.toLowerCase().trim();
const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, e)).limit(1);
if (existing) { await db.update(users).set({ passwordHash: await hashPassword(password), role: 'admin', isActive: true }).where(eq(users.id, existing.id)); console.log(`updated admin ${e}`); }
else { await db.insert(users).values({ id: newId(), email: e, firstName, passwordHash: await hashPassword(password), role: 'admin' }); console.log(`created admin ${e}`); }
await pool.end();
