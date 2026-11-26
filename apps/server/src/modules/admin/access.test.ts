import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { requester } from './test-support';

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

const ID = randomUUID();

/** Every route the admin module owns. */
const ROUTES: Array<[Method, string, unknown?]> = [
  ['GET', '/admin/stats'],
  ['GET', '/admin/users'],
  ['GET', `/admin/users/${ID}`],
  ['POST', '/admin/users', { email: 'new@example.com', password: 'long enough password' }],
  ['PATCH', `/admin/users/${ID}`, { displayName: 'X' }],
  ['DELETE', `/admin/users/${ID}`],
  ['GET', '/admin/titles'],
  ['GET', `/admin/titles/${ID}`],
  ['PATCH', `/admin/titles/${ID}`, { title: 'X' }],
  ['PATCH', `/admin/episodes/${ID}`, { name: 'X' }],
  ['GET', '/admin/collections'],
  ['GET', `/admin/collections/${ID}`],
  ['POST', '/admin/collections', { name: 'X' }],
  ['PATCH', `/admin/collections/${ID}`, { name: 'Y' }],
  ['DELETE', `/admin/collections/${ID}`],
  ['GET', '/admin/settings'],
  ['PATCH', '/admin/settings', { 'server.name': 'Hacked' }],
  ['GET', '/admin/sessions'],
  ['DELETE', `/admin/sessions/${ID}`],
  ['GET', '/admin/audit'],
  ['GET', '/admin/jobs'],
];

describe('admin access control', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  let owner: TestUser;
  let admin: TestUser;
  let user: TestUser;

  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    owner = await t.createUser({ role: 'owner', plan: null });
    admin = await t.createUser({ role: 'admin', plan: null });
    user = await t.createUser({ role: 'user' });
  });

  it('requires a token on every route (401)', async () => {
    for (const [method, url, body] of ROUTES) {
      const res = await req(method, url, undefined, body);
      expect(res.statusCode, `${method} ${url}`).toBe(401);
      expect(res.json().error.code).toBe('unauthorized');
    }
  });

  it('refuses regular users on every route (403) and changes nothing', async () => {
    for (const [method, url, body] of ROUTES) {
      const res = await req(method, url, user.token, body);
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json().error.code).toBe('forbidden');
    }
    expect(await t.app.services.settings.get('server.name')).toBe('ViauCloudy');
    const users = await req('GET', '/admin/users', owner.token);
    expect(users.json().items.map((u: { email: string }) => u.email)).not.toContain('new@example.com');
  });

  it('documents every admin route in the OpenAPI spec', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/docs/json' });
    expect(res.statusCode).toBe(200);
    const paths = res.json<{ paths: Record<string, Record<string, unknown>> }>().paths;
    for (const [method, url] of ROUTES) {
      const templated = `/api/v1${url.replace(ID, '{id}')}`;
      expect(paths[templated]?.[method.toLowerCase()], `${method} ${templated}`).toBeDefined();
    }
  });

  it('lets admins and the owner in', async () => {
    for (const token of [admin.token, owner.token]) {
      for (const url of ['/admin/stats', '/admin/users', '/admin/titles', '/admin/collections', '/admin/settings', '/admin/sessions', '/admin/audit', '/admin/jobs']) {
        const res = await req('GET', url, token);
        expect(res.statusCode, url).toBe(200);
      }
    }
  });

  it('owner-only actions: creating admins, granting/revoking admin, editing other admins, secrets', async () => {
    const otherAdmin = await t.createUser({ role: 'admin', plan: null });

    // Admin → refused.
    expect((await req('POST', '/admin/users', admin.token, { email: 'a2@example.com', password: 'long enough password', role: 'admin' })).statusCode).toBe(403);
    expect((await req('PATCH', `/admin/users/${user.user.id}`, admin.token, { role: 'admin' })).statusCode).toBe(403);
    expect((await req('PATCH', `/admin/users/${otherAdmin.user.id}`, admin.token, { displayName: 'Renamed' })).statusCode).toBe(403);
    expect((await req('PATCH', `/admin/users/${otherAdmin.user.id}`, admin.token, { role: 'user' })).statusCode).toBe(403);
    expect((await req('DELETE', `/admin/users/${otherAdmin.user.id}`, admin.token)).statusCode).toBe(403);
    expect((await req('PATCH', '/admin/settings', admin.token, { 'metadata.tmdbApiKey': 'abc' })).statusCode).toBe(403);
    // ... but regular users and non-secret settings are fine.
    expect((await req('PATCH', `/admin/users/${user.user.id}`, admin.token, { displayName: 'Viewer' })).statusCode).toBe(200);
    expect((await req('PATCH', '/admin/settings', admin.token, { 'server.name': 'Home Cinema' })).statusCode).toBe(200);

    // Owner → allowed.
    const created = await req('POST', '/admin/users', owner.token, { email: 'a2@example.com', password: 'long enough password', role: 'admin' });
    expect(created.statusCode).toBe(200);
    expect(created.json().role).toBe('admin');
    expect((await req('PATCH', `/admin/users/${otherAdmin.user.id}`, owner.token, { displayName: 'Renamed' })).statusCode).toBe(200);
    expect((await req('PATCH', `/admin/users/${user.user.id}`, owner.token, { role: 'admin' })).json().role).toBe('admin');
    expect((await req('PATCH', '/admin/settings', owner.token, { 'metadata.tmdbApiKey': 'abc' })).statusCode).toBe(200);
  });

  it('protects the owner account and the caller themselves', async () => {
    const ownerId = owner.user.id;
    // Nobody can change the owner's role, disable or delete the owner.
    for (const token of [owner.token, admin.token]) {
      expect((await req('PATCH', `/admin/users/${ownerId}`, token, { role: 'admin' })).statusCode).toBe(403);
      expect((await req('PATCH', `/admin/users/${ownerId}`, token, { disabled: true })).statusCode).toBe(403);
      expect((await req('DELETE', `/admin/users/${ownerId}`, token)).statusCode).toBe(403);
    }
    // Admins cannot touch the owner at all; the owner may rename themselves.
    expect((await req('PATCH', `/admin/users/${ownerId}`, admin.token, { displayName: 'Mallory' })).statusCode).toBe(403);
    expect((await req('PATCH', `/admin/users/${ownerId}`, owner.token, { displayName: 'The Boss' })).json().displayName).toBe('The Boss');
    // Ownership is not transferable through the API (validation error).
    expect((await req('PATCH', `/admin/users/${user.user.id}`, owner.token, { role: 'owner' })).statusCode).toBe(400);
    expect((await req('POST', '/admin/users', owner.token, { email: 'o2@example.com', password: 'long enough password', role: 'owner' })).statusCode).toBe(400);

    // Self-protection: no self-disable, no self-delete, no self-demotion for admins.
    expect((await req('PATCH', `/admin/users/${admin.user.id}`, admin.token, { disabled: true })).statusCode).toBe(403);
    expect((await req('DELETE', `/admin/users/${admin.user.id}`, admin.token)).statusCode).toBe(403);
    expect((await req('PATCH', `/admin/users/${admin.user.id}`, admin.token, { role: 'user' })).statusCode).toBe(403);
    expect((await req('PATCH', `/admin/users/${admin.user.id}`, admin.token, { displayName: 'Me' })).json().displayName).toBe('Me');
  });

  it('demoted staff lose admin access immediately (stale-role tokens are refused)', async () => {
    expect((await req('GET', '/admin/stats', admin.token)).statusCode).toBe(200);
    const res = await req('PATCH', `/admin/users/${admin.user.id}`, owner.token, { role: 'user' });
    expect(res.statusCode).toBe(200);
    expect(res.json().role).toBe('user');

    // The old token still claims `admin` — refused so the client refreshes and gets a `user` token.
    const stale = await req('GET', '/admin/stats', admin.token);
    expect(stale.statusCode).toBe(401);
    const fresh = await t.app.services.tokens.signAccess({
      sub: admin.user.id,
      role: 'user',
      sid: admin.sessionId,
      did: admin.deviceId,
      pid: admin.profileId,
    });
    expect((await req('GET', '/auth/me', fresh)).statusCode).toBe(200);
    expect((await req('GET', '/admin/stats', fresh)).statusCode).toBe(403);
  });
});
