import { sql, type SQL } from 'drizzle-orm';

export type PgArrayType = 'uuid' | 'text' | 'numeric' | 'date' | 'timestamptz' | 'boolean' | 'bigint' | 'contact_lifecycle';

/**
 * Binds a JS array as ONE Postgres array parameter. A bare array inside a `sql` template is spliced
 * as a list of chunks, not bound, so always go through this. Pass `type` to add an explicit `::type[]` cast.
 */
export const pgArray = (values: readonly unknown[], type?: PgArrayType): SQL =>
  type ? sql`${sql.param(values)}::${sql.raw(type)}[]` : sql`${sql.param(values)}`;

/** Postgres cancelled the statement at `statement_timeout`. Drizzle 0.45 wraps the pg error, so its code is on `cause`. */
export function isStatementTimeout(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return (err?.cause?.code ?? err?.code) === '57014';
}
