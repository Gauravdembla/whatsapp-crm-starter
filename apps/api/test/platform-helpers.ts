import type { FastifyInstance } from 'fastify';
import { users } from '@aoe/db';
import type { UserRole } from '@aoe/shared';
import { hashPassword } from '../src/lib/crypto.js';
import { newId } from '../src/lib/ids.js';
import { setFetch, type FetchLike } from '../src/lib/http.js';

/** Creates a user with the given role and returns a bearer token for it. */
export async function loginAs(app: FastifyInstance, role: UserRole, email = `${role}@aoe.test`): Promise<string> {
  await app.db.insert(users).values({ id: newId(), email, firstName: role, passwordHash: await hashPassword('secret123'), role });
  const r = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password: 'secret123' } });
  if (r.statusCode !== 200) throw new Error(`login failed: ${r.body}`);
  return (r.json() as { accessToken: string }).accessToken;
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export interface CapturedRequest { url: string; method: string; headers: Record<string, string>; body: string }

/** Installs a fake fetch; `respond` decides the response per request. Returns the captured requests. */
export function fakeFetch(respond: (req: CapturedRequest) => Response | Promise<Response>): CapturedRequest[] {
  const calls: CapturedRequest[] = [];
  const f: FetchLike = async (url, init) => {
    const req: CapturedRequest = { url, method: init?.method ?? 'GET', headers: { ...(init?.headers as Record<string, string> | undefined) }, body: typeof init?.body === 'string' ? init.body : '' };
    calls.push(req);
    return respond(req);
  };
  setFetch(f);
  return calls;
}
export const restoreFetch = () => setFetch(null);

export const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
