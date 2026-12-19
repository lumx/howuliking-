import assert from 'node:assert/strict';

import { ApiSessionError, ApiTimeoutError, createApiTransport } from '../src/api-transport.ts';

const origin = 'https://api.example.test';
const session = { sessionId: 'first-session' };
const path = origin + '/v1/me';

jest.doMock("../src/crash-correlation", () => ({ noteCrashCorrelation: () => {} }));
jest.doMock("../src/diagnostic-events", () => ({ beginDiagnostic: () => undefined }));
jest.doMock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: { apiBaseUrl: "https://api.example.test" } } } }));
jest.doMock("expo/fetch", () => ({ fetch: async (url, init) => {
    if (url.includes('/v1/media/')) return new Response(new Uint8Array([3, 5]), { status:
      url.endsWith('/v1/media/photo?variant=THUMBNAIL') && init.headers.get('Authorization') === 'Bearer replacement' ? 200 : 403 });
    return Response.json({ authenticated: init.headers.get('Authorization') === 'Bearer replacement' });
  } }));

test('a replaced session provider cannot unregister the active provider', async () => {
  const { createApiConfiguration, isApiSessionCurrent, setApiAuthAdapter } = require('../src/api.ts');
  const adapter = (id, token) => ({
    isCurrent: candidate => candidate === id,
    getAccessToken: async () => token,
  });
  const removePrevious = setApiAuthAdapter(adapter('previous', 'old'));
  const removeCurrent = setApiAuthAdapter(adapter('current', 'replacement'));
  const previous = createApiConfiguration({ sessionId: 'previous' });
  const current = createApiConfiguration({ sessionId: 'current' });

  removePrevious();
  assert.equal(isApiSessionCurrent('current'), true);
  expect(await (await current.fetchApi(path)).json()).toEqual({ authenticated: true });
  await assert.rejects(previous.fetchApi(path), ApiSessionError);

  removeCurrent();
  assert.equal(isApiSessionCurrent('current'), false);
  await assert.rejects(current.fetchApi(path), ApiSessionError);
});

function fixture(handle, timeout, observe) {
  let currentSession = session.sessionId;
  let token = 'initial';
  let refreshCount = 0;
  const requests = [];
  const auth = {
    isCurrent: (id) => id === currentSession,
    getAccessToken: async (_id, rejectedToken) => {
      if (rejectedToken === token) {
        refreshCount += 1;
        token = 'refreshed';
      }
      return token;
    },
  };
  const fetchApi = createApiTransport(origin, (url, init) => {
    requests.push({ url, ...init });
    return handle(init);
  }, () => auth, timeout, observe);
  return {
    fetchApi,
    requests,
    switchAccount: () => { currentSession = 'second-session'; token = 'other-account'; },
    refreshCount: () => refreshCount,
  };
}

test('concurrent unauthorized reads share refresh and preserve request options', async () => {
  const { fetchApi, requests, refreshCount } = fixture(async ({ headers }) =>
    new Response(null, { status: headers.get('authorization') === 'Bearer initial' ? 401 : 204 }));
  const controller = new AbortController();
  const init = { signal: controller.signal, headers: { 'If-None-Match': '"fixture"' } };
  const results = await Promise.all([fetchApi(path, init, session), fetchApi(path, init, session)]);
  assert.deepEqual(results.map((result) => result.status), [204, 204]);
  assert.equal(refreshCount(), 1);
  assert.equal(requests.length, 4);
  for (const request of requests) {
    assert.equal(request.headers.get('if-none-match'), '"fixture"');
    assert.equal(request.signal.aborted, false);
    assert.equal(request.redirect, 'error');
    assert.equal(request.credentials, 'omit');
  }
});

test('a failed upload is returned to the caller without replay', async () => {
  const { fetchApi, requests, refreshCount } = fixture(async () => new Response(null, { status: 401 }));
  const init = { method: 'POST', body: 'synthetic image', headers: { 'Idempotency-Key': 'fixture-key' } };
  assert.equal((await fetchApi(path, init, session)).status, 401);
  assert.equal(refreshCount(), 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers.get('idempotency-key'), 'fixture-key');
});

test('a second 401, a fresh deletion token and non-auth status codes are not retried', async () => {
  for (const status of [401, 403, 429, 503]) {
    const { fetchApi, requests, refreshCount } = fixture(async () => new Response(null, { status }));
    assert.equal((await fetchApi(path, {}, session)).status, status);
    assert.equal(requests.length, status === 401 ? 2 : 1);
    assert.equal(refreshCount(), status === 401 ? 1 : 0);
  }
  const { fetchApi, requests, refreshCount } = fixture(async () => new Response(null, { status: 401 }));
  await fetchApi(path, { method: 'DELETE' }, { ...session, freshToken: 'fresh-otp' });
  assert.equal(requests[0].headers.get('authorization'), 'Bearer fresh-otp');
  assert.equal(requests.length, 1);
  assert.equal(refreshCount(), 0);
});

test('an old request cannot retry with a different account or deliver a stale response body', async () => {
  const pending = Promise.withResolvers();
  const f = fixture(() => pending.promise);
  const request = f.fetchApi(path, {}, session);
  await Promise.resolve();
  f.switchAccount();
  pending.resolve(new Response(null, { status: 401 }));
  await assert.rejects(request, ApiSessionError);
  assert.equal(f.requests.length, 1);
  assert.equal(f.refreshCount(), 0);

  const body = fixture(async () => Response.json({ value: 'private' }));
  const response = await body.fetchApi(path, {}, session);
  body.switchAccount();
  await assert.rejects(response.json(), ApiSessionError);
});

test('abort prevents recovery, while anonymous and untrusted URLs never receive a bearer', async () => {
  const pending = Promise.withResolvers();
  const f = fixture(() => pending.promise);
  const controller = new AbortController();
  const request = f.fetchApi(path, { signal: controller.signal }, session);
  await Promise.resolve();
  controller.abort();
  pending.resolve(new Response(null, { status: 401 }));
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(f.requests[0].signal.aborted, true);
  assert.equal(f.refreshCount(), 0);
  await assert.rejects(f.fetchApi('https://other.example.test/', {}, session), /origin/);
  await assert.rejects(f.fetchApi('https://user@api.example.test/', {}, session), /origin/);
  await f.fetchApi(path, { headers: { Authorization: 'Bearer fixture' } }, { anonymous: true });
  assert.equal(f.requests.at(-1).headers.has('authorization'), false);
});

test('the deadline cancels a stalled write without replaying it', async () => {
  const { fetchApi, requests } = fixture(() => new Promise(() => {}), 10);
  await assert.rejects(fetchApi(path, { method: 'POST', body: 'fixture' }, session), ApiTimeoutError);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, true);
});

test('stalled response bodies retain request correlation and produce one diagnostic per attempt', async () => {
  for (const status of [200, 503]) {
    const events = [];
    const { fetchApi, requests } = fixture(async () => {
      const response = new Response(null, { status, headers: { 'X-Request-ID': 'fixture' } });
      response.json = () => new Promise(() => {});
      return response;
    }, 10, () => ({ attemptId: 'attempt', finish: (event) => events.push(event) }));
    const response = await fetchApi(path, {}, session);
    await assert.rejects(response.json(), ApiTimeoutError);
    assert.equal(requests[0].signal.aborted, true);
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, status === 200 ? 'TIMEOUT' : 'HTTP_ERROR');
    assert.equal(events[0].status, status);
    assert.equal(events[0].headers.get('X-Request-ID'), 'fixture');
  }
});

test('generated private photo requests keep the variant, authorization and session-bound body', async () => {
  const { fetchMedia, setApiAuthAdapter } = require('../src/api.ts');
  const remove = setApiAuthAdapter({ isCurrent: id => id === 'active', getAccessToken: async () => 'replacement' });
  const { signal } = new AbortController();
  try {
    const fetchPhoto = () => fetchMedia('photo', 'active', signal, 'THUMBNAIL');
    assert.deepEqual(new Uint8Array(await (await fetchPhoto()).arrayBuffer()), new Uint8Array([3, 5]));
    await assert.rejects(fetchMedia('photo', 'active', signal), error => error.response?.status === 403);
    const stale = await fetchPhoto();
    remove();
    await assert.rejects(stale.arrayBuffer(), ApiSessionError);
  } finally { remove(); }
});
