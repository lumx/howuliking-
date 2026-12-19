import assert from 'node:assert/strict';

jest.doMock('react-native-url-polyfill/auto', () => ({}));
jest.doMock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { authBaseUrl: 'https://auth.example.test' } } },
}));
jest.doMock('expo/fetch', () => ({ fetch: (...args) => fixture.fetch(...args) }));
jest.doMock('@/client-policy', () => ({ requestDeadlines: { authMs: 1_000, signOutStepMs: 1_000 } }));

jest.doMock('@/api', () => ({ signOutConfiguration: logoutToken => ({ logoutToken }) }));
jest.doMock('@/push', () => ({ unregisterPushDevice: jest.fn() }));
jest.doMock('@/diagnostic-events', () => ({ beginDiagnostic: () => undefined }));
jest.doMock('@/store-review', () => ({ isReviewAddress: () => false }));
jest.doMock('../src/pending-sign-out', () => ({ signOutMarker: () => ({ session: 'marker' }) }));

const { exchangeSessionToken, getFlow, providerError, registrationAvailable } = require('../src/auth-flow.ts');

function token(claims) {
  return `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
}

test('auth transport applies the shared request policy and keeps admission semantics', async () => {
  globalThis.fixture = {
    async fetch(url, init) {
      assert.equal(url, 'https://auth.example.test/admission');
      assert.equal(init.method, undefined);
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.headers.get('Accept'), 'application/json');
      assert.equal(init.headers.get('Cache-Control'), 'no-cache, no-store');
      return Response.json({ registrationOpen: true });
    },
  };

  assert.equal(await registrationAvailable(), true);
});

test('flow reads retain provider errors and forward the session token', async () => {
  globalThis.fixture = {
    async fetch(url, init) {
      assert.equal(url, 'https://auth.example.test/self-service/login/api');
      assert.equal(init.headers.get('X-Session-Token'), 'opaque');
      return Response.json({ id: 'flow-1', refresh: true });
    },
  };

  const flow = await getFlow('/self-service/login/api', 'opaque');
  assert.equal(flow.id, 'flow-1');
  assert.equal(flow.refresh, true);

  const error = providerError(new Response(null, { status: 429, headers: { 'Retry-After': '4' } }), {});
  assert.equal(error.status, 429);
  assert.match(error.message, /wait/);
  assert.ok(error.retryAt > Date.now());
});

test('session exchange validates the token claims before returning the API session', async () => {
  const accountId = 'account-1';
  const providerId = 'provider-1';
  const email = 'person@example.test';
  globalThis.fixture = {
    async fetch(url, init) {
      assert.equal(url, 'https://auth.example.test/sessions/whoami?tokenize_as=api');
      assert.equal(init.headers.get('X-Session-Token'), 'opaque');
      return Response.json({
        id: providerId,
        tokenized: token({
          sub: accountId,
          sid: providerId,
          exp: Math.floor(Date.now() / 1_000) + 60,
          session_end: new Date(Date.now() + 60_000).toISOString(),
        }),
        identity: {
          id: accountId,
          schema_id: 'email',
          traits: { email },
          verifiable_addresses: [{ value: email, verified: true }],
        },
      });
    },
  };

  const session = await exchangeSessionToken('opaque');
  assert.equal(session.opaqueToken, 'opaque');
  assert.equal(session.accountId, accountId);
  assert.equal(session.email, email);
  assert.equal(session.needsEmailVerification, false);
  assert.equal(session.providerId, providerId);
  assert.deepEqual(session.marker, { session: 'marker' });
  assert.ok(session.accessToken.startsWith('header.'));
  assert.ok(session.expiresAt > Date.now() / 1_000);
});
