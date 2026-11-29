import 'dotenv/config';
import { runMigrations } from './migrate.js';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is required'); process.exit(1); }
const applied = await runMigrations(url, (m) => console.log(m));
console.log(applied.length ? `applied ${applied.length} migration(s)` : 'schema up to date');
