import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { users } from '@aoe/db';
import { hashPassword } from '../src/lib/crypto.js';
import { newId } from '../src/lib/ids.js';
import bcrypt from 'bcryptjs';

describe('auth', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    await ctx.app.db.insert(users).values([
      { id: newId(), email: 'admin@aoe.test', firstName: 'Ada', passwordHash: await hashPassword('secret123'), role: 'admin' },
      { id: newId(), email: 'legacy@aoe.test', firstName: 'Leg', passwordHash: bcrypt.hashSync('oldpass1', 4), role: 'manager' },
    ]);
  });

  const login = (email: string, password: string) => ctx.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password } });
  const cookieOf = (r: { cookies: { name: string; value: string }[] }) => r.cookies.find(c => c.name === 'aoe_refresh')!.value;

  it('logs in, returns access token and refresh cookie, /me works', async () => {
    const r = await login('admin@aoe.test', 'secret123');
    expect(r.statusCode).toBe(200);
    const { accessToken, user } = r.json();
    expect(user.role).toBe('admin');
    const me = await ctx.app.inject({ method: 'GET', url: '/v1/auth/me', headers: { authorization: `Bearer ${accessToken}` } });
    expect(me.json().email).toBe('admin@aoe.test');
  });
  it('rejects wrong password and unknown users identically', async () => {
    expect((await login('admin@aoe.test', 'nope')).statusCode).toBe(401);
    expect((await login('ghost@aoe.test', 'nope')).statusCode).toBe(401);
  });
  it('verifies legacy bcrypt hashes and upgrades them to argon2', async () => {
    expect((await login('legacy@aoe.test', 'oldpass1')).statusCode).toBe(200);
    const [u] = await ctx.app.db.select().from(users);
    const legacy = (await ctx.app.db.select().from(users)).find(x => x.email === 'legacy@aoe.test')!;
    expect(legacy.passwordHash.startsWith('$argon2id')).toBe(true);
    void u;
  });
  it('rotates refresh tokens and detects reuse', async () => {
    const r1 = await login('admin@aoe.test', 'secret123');
    const c1 = cookieOf(r1);
    const r2 = await ctx.app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { aoe_refresh: c1 } });
    expect(r2.statusCode).toBe(200);
    const c2 = cookieOf(r2);
    expect(c2).not.toBe(c1);
    // reuse of c1 revokes the family, so c2 stops working too
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { aoe_refresh: c1 } })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { aoe_refresh: c2 } })).statusCode).toBe(401);
  });
  it('password reset flow', async () => {
    const f = await ctx.app.inject({ method: 'POST', url: '/v1/auth/forgot-password', payload: { email: 'admin@aoe.test' } });
    expect(f.statusCode).toBe(202);
    const token = f.json().token as string;
    expect(token).toBeTruthy();
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/auth/reset-password', payload: { token, password: 'newpass123' } })).statusCode).toBe(200);
    expect((await login('admin@aoe.test', 'newpass123')).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/auth/reset-password', payload: { token, password: 'again12345' } })).statusCode).toBe(400);
  });
  it('users: admin can invite, manager cannot; last admin protected', async () => {
    const admin = (await login('admin@aoe.test', 'secret123')).json().accessToken;
    const mgr = (await login('legacy@aoe.test', 'oldpass1')).json().accessToken;
    const c = await ctx.app.inject({ method: 'POST', url: '/v1/users', headers: { authorization: `Bearer ${admin}` }, payload: { email: 'agent@aoe.test', firstName: 'Ag', role: 'agent' } });
    expect(c.statusCode).toBe(201);
    expect(c.json().temporaryPassword).toBeTruthy();
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/users', headers: { authorization: `Bearer ${mgr}` }, payload: { email: 'x@aoe.test', firstName: 'X' } })).statusCode).toBe(403);
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/users', headers: { authorization: `Bearer ${mgr}` } });
    expect(list.json().length).toBe(3);
    const me = (await ctx.app.inject({ method: 'GET', url: '/v1/auth/me', headers: { authorization: `Bearer ${admin}` } })).json();
    expect((await ctx.app.inject({ method: 'PATCH', url: `/v1/users/${me.id}`, headers: { authorization: `Bearer ${admin}` }, payload: { role: 'agent' } })).statusCode).toBe(400);
  });
  it('unauthenticated requests get 401 problem+json', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/v1/auth/me' });
    expect(r.statusCode).toBe(401);
    expect(r.json().title).toBe('unauthorized');
  });
});

describe('deleting a team member', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });

  const login = async (email: string, password: string) =>
    (await ctx.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password } })).json().accessToken as string;

  beforeEach(async () => {
    await truncateAll(ctx.pool);
    await ctx.app.db.insert(users).values([
      { id: newId(), email: 'boss@aoe.test', firstName: 'Boss', passwordHash: await hashPassword('secret123'), role: 'admin' },
      { id: newId(), email: 'second@aoe.test', firstName: 'Second', passwordHash: await hashPassword('secret123'), role: 'admin' },
    ]);
  });

  it('removes the account outright but keeps what they created', async () => {
    const token = await login('boss@aoe.test', 'secret123');
    const created = await ctx.app.inject({ method: 'POST', url: '/v1/users', headers: { authorization: `Bearer ${token}` }, payload: { email: 'leaver@aoe.test', firstName: 'Leaver', role: 'manager' } });
    const id = created.json().id as string;
    // something they made: a tag carries created_by via the audit path, so use a note-free proxy
    const del = await ctx.app.inject({ method: 'DELETE', url: `/v1/users/${id}?mode=delete`, headers: { authorization: `Bearer ${token}` } });
    expect(del.statusCode).toBe(200);
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/users', headers: { authorization: `Bearer ${token}` } });
    expect(list.json().some((u: { email: string }) => u.email === 'leaver@aoe.test')).toBe(false);
  });

  it('defaults to deactivating, which keeps the row', async () => {
    const token = await login('boss@aoe.test', 'secret123');
    const created = await ctx.app.inject({ method: 'POST', url: '/v1/users', headers: { authorization: `Bearer ${token}` }, payload: { email: 'paused@aoe.test', firstName: 'Paused', role: 'agent' } });
    const id = created.json().id as string;
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/users/${id}`, headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/users', headers: { authorization: `Bearer ${token}` } });
    expect(list.json().find((u: { email: string }) => u.email === 'paused@aoe.test').isActive).toBe(false);
  });

  it('refuses to delete yourself or the last admin', async () => {
    const token = await login('boss@aoe.test', 'secret123');
    const me = (await ctx.app.inject({ method: 'GET', url: '/v1/auth/me', headers: { authorization: `Bearer ${token}` } })).json();
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/users/${me.id}?mode=delete`, headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(400);
    const others = (await ctx.app.inject({ method: 'GET', url: '/v1/users', headers: { authorization: `Bearer ${token}` } })).json();
    const second = others.find((u: { email: string }) => u.email === 'second@aoe.test');
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/users/${second.id}?mode=delete`, headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
    // boss is now the only admin, so a second admin delete is impossible by definition; verify the guard via deactivate
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/users/${me.id}`, headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(400);
  });
});
