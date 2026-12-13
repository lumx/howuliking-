import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { runReview, newReviewSet } from './store-review.mjs';

test('review sets have separate addresses, groups and independent credentials', () => {
  const members = newReviewSet();
  assert.equal(new Set(members.map(item => item.password)).size, 4);
  const group = members[0].email.split('-')[1];
  assert.ok(members.every(item => item.email === item.role + '-' + group && /^[a-zA-Z0-9_-]{32}$/.test(item.password)));
  assert.notEqual(newReviewSet()[0].email.split('-')[1], group);
});

test('owner workflow uses private admin, normal sessions, scoped fixtures and explicit revocation', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'store-review-'));
  const file = join(folder, 'credentials');
  t.after(() => rm(folder, { recursive: true, force: true }));
  const identities = new Map();
  const calls = { login: 0, logout: 0, blocked: 0, disabled: 0, revoked: 0, rounds: 0 };
  const ok = data => Response.json(data);
  const empty = status => new Response(null, { status });
  const denied = () => { calls.blocked++; return empty(404); };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { origin, pathname } = new URL(url);
    const body = init.body && JSON.parse(init.body);
    assert.equal(init.redirect, 'error');
    if (origin === 'http://127.0.0.1:' + (process.env.KRATOS_ADMIN_PORT || 4434)) {
      if (pathname === '/admin/identities') {
        assert.equal(body.schema_id, 'store-review');
        const user = { id: randomUUID(), schema_id: body.schema_id, traits: body.traits };
        identities.set(user.id, { user, password: body.credentials.password.config.password });
        return Response.json(user, { status: 201 });
      }
      const account = identities.get(pathname.split('/')[3]);
      if (init.method === 'PATCH') {
        assert.equal(body[0].value, 'inactive');
        calls.disabled++;
      }
      if (init.method === 'DELETE' && pathname.endsWith('/sessions')) { calls.revoked++; return empty(204); }
      return ok(account.user);
    }
    if (origin === 'https://howuliking-auth.zhaveli.com') {
      if (pathname === '/self-service/login/api') return ok({ id: randomUUID(), ui: { nodes: [{ group: 'password' }] } });
      if (pathname === '/self-service/login') {
        const match = [...identities.values()].find(x => x.user.traits.email === body.identifier && x.password === body.password);
        assert.equal(body.method, 'password');
        calls.login++;
        return ok({ session_token: match.user.id });
      }
      if (pathname === '/sessions/whoami') {
        const { user } = identities.get(init.headers['X-Session-Token']);
        return ok({ identity: user, tokenized: user.id });
      }
      if (pathname === '/self-service/logout/api') { calls.logout++; return empty(204); }
      assert.fail('Unexpected identity operation');
    }
    assert.equal(origin, 'https://howuliking-api.zhaveli.com');
    assert.ok(!body?.password);
    const account = identities.get(init.headers.authorization.slice(7));
    if (pathname === '/v1/me/terms') return empty(204);
    if (pathname === '/v1/me') {
      if (init.method === 'PATCH') account.ready = true;
      return account.ready ? ok({ id: account.user.id }) : empty(404);
    }
    if (pathname.startsWith('/v1/friend-requests')) return ok({ id: randomUUID() });
    if (pathname === '/v1/media/uploads') {
      calls.rounds++;
      return Response.json({ id: randomUUID(), status: 'SUCCEEDED', roundId: randomUUID(), assetId: randomUUID() }, { status: 202 });
    }
    if (account.user.traits.email.startsWith('outsider-')) return denied();
    if (pathname.startsWith('/v1/rounds/')) return ok({ questions: [{ id: randomUUID() }] });
    assert.fail('Unexpected API operation');
  });
  await runReview('create', file);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await readFile(file, 'utf8')).trim().split('\n').length, 5);
  await assert.rejects(runReview('create', file));
  await runReview('check', file);
  await runReview('disable', file);
  assert.deepEqual(calls, { login: 8, logout: 8, blocked: 6, disabled: 4, revoked: 4, rounds: 2 });
  const badFile = join(folder, 'ordinary');
  const first = [...identities.values()][0].user;
  first.schema_id = 'email';
  await writeFile(badFile, JSON.stringify({ id: first.id, role: 'host', email: first.traits.email }), { mode: 0o600 });
  await assert.rejects(runReview('disable', badFile));
  assert.equal(calls.disabled, 4);
});
