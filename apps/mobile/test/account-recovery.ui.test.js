import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

globalThis.__DEV__ = false;

jest.doMock("../src/phone-templates", () => ({ clearPhoneTemplates: async () => {} }));
jest.doMock("react-native-url-polyfill/auto", () => ({ ignored: () => {} }));
jest.doMock("react-native", () => ({ AppState: { addEventListener: () => ({ remove() {} }) }, Platform: { OS: "android" } }));
jest.doMock("@howuliking/api-client", () => {
  class ResponseError extends Error {
    constructor(response) { super('Unexpected response'); this.response = response; }
  }
  return { ResponseError };
});
jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: { getAllKeys: async () => [], multiRemove: async () => {}, removeItem: async () => {} } }));
jest.doMock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: { authBaseUrl: "https://auth.example.test" } } } }));
jest.doMock("expo-secure-store", () => ({ getItemAsync: async () => fixture.opaqueToken, setItemAsync: async (_key, token) => { fixture.opaqueToken = token; }, deleteItemAsync: async () => { fixture.opaqueToken = null; } }));
jest.doMock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
jest.doMock("expo/fetch", () => ({ fetch: (...args) => fixture.fetch(...args) }));
jest.doMock("@/api", () => ({ termsVersion: 1, newIdempotencyKey: () => "", setApiAuthAdapter: () => () => {}, api: { me: () => fixture.profile, deleteAccount: (...args) => fixture.deleteAccount(...args), requestDataExport: (...args) => fixture.requestDataExport(...args), revokeSession: async () => {} } }));
jest.doMock("@/media", () => ({ clearAuthenticatedImageCache: () => {} }));
jest.doMock("@/push", () => ({ clearDeletedPushDevices: async () => {}, unregisterPushDevice: async () => {} }));
jest.doMock("@/pending-invites", () => ({ inviteStoragePrefix: () => "" }));
jest.doMock("@/pending-ballot", () => ({ clearPendingBallots: async () => {} }));
jest.doMock("@/group-attempt", () => ({ pendingGroupAttempts: { clear: async () => {} } }));
jest.doMock("@/report-submission", () => ({ reportStoragePrefix: () => "" }));
jest.doMock("@/round-draft", () => ({ cleanInterruptedPhotoUploads: async () => {}, clearPendingRoundUpload: async () => {}, roundReceiptStorageKey: id => "receipt:" + id, clearRoundDraft: async () => {} }));
jest.doMock("@/client-policy", () => ({ requestDeadlines: { authMs: 1000, signOutStepMs: 1000 } }));
jest.doMock("@/crash-correlation", () => ({ clearCrashCorrelation: () => {} }));
jest.doMock("@/diagnostic-events", () => ({ beginDiagnostic: () => undefined, stopDiagnosticSharing: () => {} }));
const { CodeVerificationError, SessionProvider, useSession } = require('../src/state.tsx');
const oldEmail = 'old@example.test';
const newEmail = 'new@example.test';
const code = '123456';
const freshToken = 'fresh-session';

async function openAccount() {
  globalThis.fixture = {
    opaqueToken: 'stored-session',
    email: oldEmail,
    verified: true,
    profile: { id: 'account', username: 'sample', displayName: 'Sample' },
    currentChecks: 0,
    settingsWrites: 0,
    verificationWrites: 0,
    failTokenExchange: false,
    loseSettingsResponse: false,
    loseVerificationResponse: false,
    async fetch(url, init) {
      const route = new URL(url);
      const token = init.headers.get('X-Session-Token');
      const body = init.body ? JSON.parse(init.body) : {};
      switch (route.pathname) {
        case '/sessions/whoami': {
          if (this.failTokenExchange && token === freshToken) {
            this.failTokenExchange = false;
            throw new TypeError('Offline');
          }
          const claims = { sub: this.profile.id, sid: token, exp: Math.floor(Date.now() / 1000) + 60 };
          return Response.json({
            id: token,
            tokenized: `test.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`,
            identity: { id: this.profile.id, traits: { email: this.email }, verifiable_addresses: [{ value: this.email, verified: this.verified }] },
          });
        }
        case '/self-service/login/api':
          this.loginPurpose = route.searchParams.get('purpose');
          await this.pauseLoginFlow;
          return Response.json({ id: 'login-flow', refresh: route.searchParams.get('refresh') === 'true' });
        case '/self-service/login':
          if (!body.code) {
            this.codeSent = true;
            return Response.json({ state: 'sent_email' }, { status: 400 });
          }
          if (body.code !== code || this.currentChecks++) return Response.json({}, { status: 400 });
          return Response.json({ session_token: freshToken });
        case '/self-service/settings/api': return Response.json({ id: 'settings-flow' });
        case '/self-service/settings':
          this.settingsWrites++;
          this.email = body.traits.email;
          this.verified = false;
          if (this.loseSettingsResponse) throw new TypeError('Response lost');
          return Response.json({ continue_with: [{
            action: 'show_verification_ui', flow: { id: 'verification-flow', verifiable_address: this.email },
          }] });
        case '/self-service/verification/api': return Response.json({ id: 'verification-flow' });
        case '/self-service/verification':
          if (!body.code) return Response.json({ state: 'sent_email' }, { status: 400 });
          if (this.verificationWrites++) return Response.json({}, { status: 400 });
          this.verified = true;
          if (this.loseVerificationResponse) throw new TypeError('Response lost');
          return Response.json({ state: 'passed_challenge' });
        case '/self-service/logout/api': return new Response(null, { status: this.logoutFails ? 503 : 204 });
        default: assert.fail(`Unexpected auth route ${route.pathname}`);
      }
    },
  };
  const app = await mountProvider(SessionProvider, useSession);
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(app.state.user?.id, 'account');
  return app;
}

const accepted = error => error instanceof CodeVerificationError && error.codeVerified;

test('a failed server sign-out still clears the local session and exposes a dismissible warning', async () => {
  const app = await openAccount();
  fixture.logoutFails = true;
  await act(async () => app.state.signOut());
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(app.state.user, null);
  assert.equal(fixture.opaqueToken, null);
  assert.equal(app.state.signOutUnconfirmed, true);
  await act(() => app.state.dismissSignOutWarning());
  assert.equal(app.state.signOutUnconfirmed, false);
});

test('email change reconciles a lost settings response and a lost verification response', async () => {
  const app = await openAccount();
  fixture.failTokenExchange = true;
  fixture.loseSettingsResponse = true;
  fixture.loseVerificationResponse = true;
  await act(() => app.state.requestEmailChange(newEmail));
  const checkCurrent = () => app.state.verifyEmailChange(oldEmail, code, 'current');
  await act(() => assert.rejects(checkCurrent, accepted));
  await act(() => assert.rejects(checkCurrent, accepted));
  await act(async () => assert.equal(await checkCurrent(), 'request-new-code'));
  assert.equal(fixture.settingsWrites, 1);
  assert.equal(fixture.currentChecks, 1);
  assert.equal(app.state.email, newEmail);
  assert.equal(app.state.needsEmailVerification, true);

  await act(() => app.state.resendEmailVerification(newEmail));
  const checkNew = () => app.state.verifyEmailChange(newEmail, code, 'verification');
  await act(() => assert.rejects(checkNew, /Response lost/));
  await act(async () => assert.equal(await checkNew(), 'verified'));
  assert.equal(fixture.verificationWrites, 1);
  assert.equal(app.state.needsEmailVerification, false);
});

test('deletion retries the idempotent API operation with the accepted fresh credential', async () => {
  const app = await openAccount();
  fixture.failTokenExchange = true;
  const attempts = [];
  fixture.deleteAccount = async (_sessionId, token) => {
    attempts.push(token);
    if (attempts.length === 1) throw new TypeError('Response lost');
  };
  await act(() => app.state.requestDeletionCode());
  await act(() => assert.rejects(() => app.state.verifyAndDelete('111111'), error => error.invalidCode));
  const remove = () => app.state.verifyAndDelete(code);
  await act(() => assert.rejects(remove, accepted));
  await act(() => assert.rejects(remove, accepted));
  await act(remove);
  assert.equal(fixture.currentChecks, 1);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0], attempts[1]);
  assert.equal(fixture.opaqueToken, null);
  assert.equal(app.state.user, null);
});

test('a lost data export response reuses the verified code and preserves sign-in', async () => {
  const app = await openAccount();
  try {
    const attempts = [];
    fixture.requestDataExport = async (_sessionId, token) => {
      attempts.push(token);
      if (attempts.length === 1) throw new TypeError('Response lost');
      return { id: 'request', state: 'PREPARING' };
    };
    await act(() => app.state.requestExportCode());
    assert.equal(fixture.loginPurpose, 'gdpr-data-download');
    const request = () => app.state.verifyAndRequestExport(code);
    await act(() => assert.rejects(request, accepted));
    await act(async () => assert.equal((await request()).state, 'PREPARING'));
    assert.equal(fixture.currentChecks, 1);
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0], attempts[1]);
    assert.equal(app.state.user?.id, 'account');
  } finally {
    await app.close();
  }
});

test('a data export limit is shown as a server rejection and clears the request code', async () => {
  const app = await openAccount();
  try {
    const limited = new (require('@howuliking/api-client').ResponseError)(new Response(null, { status: 429 }));
    fixture.requestDataExport = async () => { throw limited; };
    await act(() => app.state.requestExportCode());
    await act(() => assert.rejects(() => app.state.verifyAndRequestExport(code), error => error === limited));
    await act(() => assert.rejects(() => app.state.verifyAndRequestExport(code), /Request a new email code/));
    assert.equal(fixture.currentChecks, 1);
    assert.equal(app.state.user?.id, 'account');
  } finally {
    await app.close();
  }
});

test('signing out while opening a data export challenge prevents sending a code', async () => {
  const app = await openAccount();
  try {
    const flow = Promise.withResolvers();
    fixture.pauseLoginFlow = flow.promise;
    let request;
    await act(async () => { request = app.state.requestExportCode(); });
    await act(() => app.state.signOut());
    await act(async () => {
      flow.resolve();
      await assert.rejects(request, /Your session changed/);
    });
    assert.equal(fixture.codeSent, undefined);
  } finally {
    await app.close();
  }
});
