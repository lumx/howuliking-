/* global jest, test, expect, fixture, Buffer */
import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

globalThis.__DEV__ = false;

jest.doMock("../src/features/templates/phone-templates", () => ({ clearPhoneTemplates: async () => {} }));
jest.doMock("react-native-url-polyfill/auto", () => ({ ignored: () => {} }));
jest.doMock("react-native", () => ({
  AppState: {
    addEventListener: (_, listener) => {
      fixture.onState = listener;
      return { remove() { fixture.onState = undefined; } };
    },
  },
  Platform: { OS: "android" },
}));
jest.doMock("@howuliking/api-client", () => {
  class ResponseError extends Error {
    constructor(response) { super('Unexpected response'); this.response = response; }
  }
  class AccountsApi {
    constructor(config) { this.config = config; }
    getMe() { return fixture.profile; }
    acceptTerms({ termsAcceptance }) { return fixture.acceptTerms(termsAcceptance); }
    deleteAccount() { return fixture.deleteAccount(this.config.sessionId, this.config.freshToken); }
    async revokeCurrentSession() { fixture.revoked = true; }
    revokePreviousSession({ previousSession }) { return fixture.recover(this.config.sessionId, previousSession.sessionId); }
  }
  class DataExportsApi {
    constructor(config) { this.config = config; }
    requestDataExport() { return fixture.requestDataExport(this.config.sessionId, this.config.freshToken); }
  }
  return { ResponseError, AccountsApi, DataExportsApi };
});
jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: { getAllKeys: async () => [], multiRemove: async () => {}, removeItem: async () => {} } }));
jest.doMock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: { authBaseUrl: "https://auth.example.test" } } } }));
jest.doMock("expo-secure-store", () => ({
  getItemAsync: async key => key === 'howuliking.kratos.session' ? fixture.opaqueToken : fixture.secure.get(key) ?? null,
  setItemAsync: async (key, value) => {
    if (fixture.rejectMarker?.(key)) throw new Error('Storage full');
    if (key === 'howuliking.kratos.session') fixture.opaqueToken = value;
    else fixture.secure.set(key, value);
  },
  deleteItemAsync: async key => {
    if (key === 'howuliking.kratos.session' && fixture.clearFails) throw new Error('Storage unavailable');
    if (key === 'howuliking.kratos.session') fixture.opaqueToken = null;
    else fixture.secure.delete(key);
  },
}));
jest.doMock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
jest.doMock("expo/fetch", () => ({ fetch: (...args) => fixture.fetch(...args) }));
jest.doMock("@/api", () => ({
  termsVersion: 2, newIdempotencyKey: () => "", createApiConfiguration: config => config,
  signOutConfiguration: logoutToken => ({ logoutToken }),
  setApiAuthAdapter: adapter => { fixture.auth = adapter; return () => {}; },
}));
jest.doMock("@/media", () => ({ clearAuthenticatedImageCache: () => {} }));
jest.doMock("@/push", () => ({ clearDeletedPushDevices: async () => {}, unregisterPushDevice: async () => fixture.pushCleanup }));
jest.doMock("@/features/rounds/pending-invites", () => ({ inviteStoragePrefix: () => "" }));
jest.doMock("@/features/voting/pending-ballot", () => ({ clearPendingBallots: async () => {} }));
jest.doMock("@/group-attempt", () => ({ pendingGroupAttempts: { clear: async () => {} } }));
jest.doMock("@/report-submission", () => ({ reportStoragePrefix: () => "" }));
jest.doMock("@/features/rounds/round-draft", () => ({ cleanInterruptedPhotoUploads: async () => {}, clearPendingRoundUpload: async () => {}, roundReceiptStorageKey: id => "receipt:" + id, clearRoundDraft: async () => {} }));
jest.doMock("@/client-policy", () => ({ ...jest.requireActual("@/client-policy"), requestDeadlines: { authMs: 1000, signOutStepMs: 1000 } }));
jest.doMock("@/crash-correlation", () => ({ clearCrashCorrelation: () => {} }));
jest.doMock("@/diagnostic-events", () => ({ beginDiagnostic: () => undefined, stopDiagnosticSharing: () => {} }));
const { CodeVerificationError, SessionProvider, useSession } = require('../src/state.tsx');
const oldEmail = 'old@example.test';
const newEmail = 'new@example.test';
const code = '123456';
const freshToken = 'fresh-session';
const account = crypto.randomUUID();
const originalId = crypto.randomUUID();
const nextId = crypto.randomUUID();

async function openAccount() {
  globalThis.fixture = {
    opaqueToken: 'stored-session',
    secure: new Map(),
    recover: jest.fn(),
    email: oldEmail,
    verified: true,
    profile: { id: account, username: 'sample', displayName: 'Sample', acceptedTermsVersion: 1 },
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
          if (this.offline) throw new TypeError('Offline');
          if (this.failTokenExchange && token === freshToken) {
            this.failTokenExchange = false;
            throw new TypeError('Offline');
          }
          const id = token === freshToken ? nextId : originalId;
          const claims = { sub: this.profile.id, sid: id, session_end: new Date(Date.now() + 3600000).toISOString(), exp: Math.floor(Date.now() / 1000) + 60 };
          if (this.review && !this.omitReviewClaim) {
            claims.store_review = this.email;
            claims.review_password_at = [new Date().toISOString()];
          }
          return Response.json({
            id,
            tokenized: `test.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`,
            identity: { id: this.profile.id, schema_id: this.review ? 'store-review' : 'email', traits: { email: this.email }, verifiable_addresses: [{ value: this.email, verified: this.verified }] },
          });
        }
        case '/self-service/login/api':
          this.loginPurpose = route.searchParams.get('purpose');
          await this.pauseLoginFlow;
          return Response.json({ id: 'login-flow', refresh: route.searchParams.get('refresh') === 'true' });
        case '/self-service/login':
          if (body.method === 'password') {
            assert.equal(body.identifier, this.email);
            assert.ok(!body.code);
            this.passwordAttempts = (this.passwordAttempts ?? 0) + 1;
            return this.review && body.password === 'x'.repeat(32)
              ? Response.json({ session_token: freshToken }) : Response.json({}, { status: 400 });
          }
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
  assert.equal(app.state.user?.id, account);
  return app;
}

const accepted = error => error instanceof CodeVerificationError && error.codeVerified;

test('the session only records version 2 after the account accepts the updated terms on the server', async () => {
  const app = await openAccount();
  fixture.acceptTerms = jest.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(undefined);
  await act(() => assert.rejects(() => app.state.acceptTerms(), /Offline/));
  assert.equal(app.state.user.acceptedTermsVersion, 1);
  await act(() => app.state.acceptTerms());
  assert.equal(app.state.user.acceptedTermsVersion, 2);
});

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
    assert.equal(app.state.user?.id, account);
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
    assert.equal(app.state.user?.id, account);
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

async function signOutOffline() {
  const app = await openAccount();
  fixture.logoutFails = true;
  await act(() => app.state.signOut());
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  await app.close();
  assert.equal(fixture.opaqueToken, null);
  const stored = [...fixture.secure.values()].join('');
  assert.ok(stored.includes(originalId));
  assert.ok(!stored.includes('stored-session') && !stored.includes('signature') && !stored.includes(oldEmail));
}

test('relaunch remembers an incomplete sign-out and a new code completes only the old session', async () => {
  await signOutOffline();
  const app = await mountProvider(SessionProvider, useSession);
  assert.equal(app.state.signOutUnconfirmed, true);
  await act(() => app.state.requestCode(oldEmail));
  await act(() => app.state.verifyCode(oldEmail, code));
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  expect(fixture.recover).toHaveBeenCalledTimes(1);
  expect(fixture.recover).toHaveBeenCalledWith(app.state.sessionId, originalId);
  assert.equal(fixture.opaqueToken, freshToken);
  assert.equal(app.state.signOutUnconfirmed, false);
  assert.ok(!fixture.secure.has('howuliking.auth.pending-sign-out'));
});

test('another account cannot retry or clear the previous account sign-out', async () => {
  await signOutOffline();
  fixture.profile.id = crypto.randomUUID();
  const app = await mountProvider(SessionProvider, useSession);
  await act(() => app.state.requestCode(oldEmail));
  await act(() => app.state.verifyCode(oldEmail, code));
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(fixture.recover.mock.calls.length, 0);
  assert.equal(app.state.signOutUnconfirmed, false);
  assert.ok(fixture.secure.has('howuliking.auth.pending-sign-out'));
});

test('lost recovery response preserves the marker and the next session', async () => {
  await signOutOffline();
  fixture.recover.mockRejectedValueOnce(new Error('offline'));
  const app = await mountProvider(SessionProvider, useSession);
  await act(() => app.state.requestCode(oldEmail));
  await act(() => app.state.verifyCode(oldEmail, code));
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(app.state.signOutUnconfirmed, true);
  assert.equal(fixture.opaqueToken, freshToken);
  assert.ok(fixture.secure.has('howuliking.auth.pending-sign-out'));

  await act(async () => {
    fixture.onState('active');
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(fixture.recover).toHaveBeenCalledTimes(2);
  expect(fixture.recover).toHaveBeenLastCalledWith(app.state.sessionId, originalId);
  assert.equal(app.state.signOutUnconfirmed, false);
  assert.equal(fixture.opaqueToken, freshToken);
  assert.ok(!fixture.secure.has('howuliking.auth.pending-sign-out'));
});

test('a stalled push cleanup does not delay revocation or leave a pending marker', async () => {
  const app = await openAccount();
  fixture.pushCleanup = new Promise(() => {});
  await act(() => app.state.signOut());
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(fixture.revoked, true);
  assert.equal(fixture.opaqueToken, null);
  assert.equal(fixture.secure.size, 0);
});

test('cold offline sign-out remembers the previous session without its credential', async () => {
  const prior = await openAccount();
  await prior.close();
  fixture.offline = fixture.logoutFails = true;
  const app = await mountProvider(SessionProvider, useSession);
  assert.ok(app.state.sessionError);
  await act(() => app.state.signOut());
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(fixture.opaqueToken, null);
  assert.equal(app.state.signOutUnconfirmed, true);
  const entries = JSON.parse(fixture.secure.get('howuliking.auth.pending-sign-out'));
  assert.equal(entries[0].providerId, originalId);
  assert.ok(!fixture.secure.has('howuliking.auth.last-session'));
});

test('expired records disappear on relaunch without contacting the provider', async () => {
  await signOutOffline();
  const key = 'howuliking.auth.pending-sign-out';
  const entries = JSON.parse(fixture.secure.get(key));
  entries[0].until = Date.now() - 1;
  fixture.secure.set(key, JSON.stringify(entries));
  const app = await mountProvider(SessionProvider, useSession);
  assert.equal(app.state.signOutUnconfirmed, false);
  assert.ok(!fixture.secure.has(key));
  expect(fixture.recover).not.toHaveBeenCalled();
});

test('a failed local clear keeps the session and cancels its pending sign-out', async () => {
  const app = await openAccount();
  fixture.clearFails = true;
  await act(() => assert.rejects(app.state.signOut(), /Could not clear/));
  assert.equal(fixture.opaqueToken, 'stored-session');
  assert.equal(app.state.user.id, account);
  assert.ok(!fixture.secure.has('howuliking.auth.pending-sign-out'));
  assert.ok(!fixture.revoked);
});

test('a failed pending-list write leaves a credential-free retry after restarting', async () => {
  const app = await openAccount();
  fixture.rejectMarker = key => key === 'howuliking.auth.pending-sign-out';
  fixture.logoutFails = true;
  await act(() => app.state.signOut());
  await app.close();
  assert.equal(fixture.opaqueToken, null);
  const backup = fixture.secure.get('howuliking.auth.pending-sign-out.reserve');
  assert.ok(backup.includes(originalId) && !backup.includes('stored-session'));
  const reopened = await mountProvider(SessionProvider, useSession);
  assert.equal(reopened.state.signOutUnconfirmed, true);
  assert.equal(reopened.state.signOutRetryInMemory, false);
  await act(() => reopened.state.requestCode(oldEmail));
  await act(() => reopened.state.verifyCode(oldEmail, code));
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  expect(fixture.recover).toHaveBeenCalledWith(reopened.state.sessionId, originalId);
  assert.ok(!fixture.secure.has('howuliking.auth.pending-sign-out.reserve'));
  await reopened.close();
});

test('when both marker writes fail, sign-out clears credentials and warns about the in-memory retry', async () => {
  const app = await openAccount();
  fixture.rejectMarker = key => key.startsWith('howuliking.auth.pending-sign-out');
  fixture.logoutFails = true;
  await act(() => app.state.signOut());
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(fixture.opaqueToken, null);
  assert.equal(fixture.secure.size, 0);
  assert.equal(app.state.signOutUnconfirmed, true);
  assert.equal(app.state.signOutRetryInMemory, true);
  await act(() => app.state.requestCode(oldEmail));
  await act(() => app.state.verifyCode(oldEmail, code));
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  expect(fixture.recover).toHaveBeenCalledWith(app.state.sessionId, originalId);
  assert.equal(app.state.signOutUnconfirmed, false);
  await app.close();
});

test('a later session restore persists an in-memory marker when secure storage recovers', async () => {
  const app = await openAccount();
  fixture.rejectMarker = key => key.startsWith('howuliking.auth.pending-sign-out');
  fixture.logoutFails = true;
  await act(() => app.state.signOut());
  await app.close();
  fixture.rejectMarker = undefined;
  const restored = await mountProvider(SessionProvider, useSession);
  assert.equal(restored.state.signOutUnconfirmed, true);
  assert.equal(restored.state.signOutRetryInMemory, false);
  assert.equal(JSON.parse(fixture.secure.get('howuliking.auth.pending-sign-out'))[0].providerId, originalId);
  await restored.close();
});

test('review password works again after logout, restores normally and confirms deletion without email', async () => {
  const app = await openAccount();
  await act(() => app.state.signOut());
  fixture.email = 'voter-012345abcdef@review.howuliking.test';
  fixture.review = true;
  const password = 'x'.repeat(32);
  await act(() => assert.rejects(app.state.requestCode(fixture.email, 'sign-up'), /Sign in/));
  await act(() => app.state.requestCode(fixture.email));
  await act(() => assert.rejects(app.state.verifyCode(fixture.email, code), /password/));
  await act(() => assert.rejects(app.state.verifyCode(fixture.email, 'z'.repeat(32)), error => error.invalidCode));
  assert.equal(app.state.user, null);
  await act(() => app.state.verifyCode(fixture.email, password));
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(app.state.user.id, account);
  assert.equal(fixture.opaqueToken, freshToken);
  assert.ok(!JSON.stringify([...fixture.secure.values()]).includes(password));
  await act(() => app.state.signOut());
  await act(() => app.state.requestCode(fixture.email));
  await act(() => app.state.verifyCode(fixture.email, password));
  await app.close();
  const restored = await mountProvider(SessionProvider, useSession);
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(restored.state.email, fixture.email);
  await act(() => assert.rejects(restored.state.requestEmailChange(oldEmail), /cannot be changed/));
  await act(() => restored.state.requestDeletionCode());
  fixture.deleteAccount = jest.fn();
  await act(() => assert.rejects(restored.state.verifyAndDelete(code), /password/));
  expect(fixture.deleteAccount).not.toHaveBeenCalled();
  await act(() => restored.state.verifyAndDelete(password));
  expect(fixture.deleteAccount).toHaveBeenCalledTimes(1);
  assert.equal(fixture.passwordAttempts, 4);
  assert.ok(!fixture.codeSent);
  await restored.close();
});

test('review sign-in fails closed without the signed claim and ordinary email accepts only a code', async () => {
  const app = await openAccount();
  await act(() => app.state.signOut());
  await act(() => app.state.requestCode(oldEmail));
  await act(() => assert.rejects(app.state.verifyCode(oldEmail, 'x'.repeat(32)), /six-digit/));
  assert.ok(!fixture.passwordAttempts);
  fixture.email = 'host-012345abcdef@review.howuliking.test';
  fixture.review = true;
  fixture.omitReviewClaim = true;
  await act(() => app.state.requestCode(fixture.email));
  await act(() => assert.rejects(app.state.verifyCode(fixture.email, 'x'.repeat(32)), /Restart/));
  assert.equal(fixture.opaqueToken, null);
  await app.close();
});

test('concurrent token refreshes share one exchange and cannot restore a signed-out session', async () => {
  const app = await openAccount();
  const { sessionId } = app.state;
  const { auth } = fixture;
  const fetch = fixture.fetch.bind(fixture);
  const response = Promise.withResolvers();
  let reads = 0;
  fixture.fetch = async (url, init) => {
    if (new URL(url).pathname === '/sessions/whoami') {
      reads++;
      await response.promise;
    }
    return fetch(url, init);
  };
  const rejected = await auth.getAccessToken(sessionId);
  const first = auth.getAccessToken(sessionId, rejected);
  const second = auth.getAccessToken(sessionId, rejected);
  await act(async () => app.state.signOut());
  response.resolve();
  assert.deepEqual(await Promise.all([first, second]), [undefined, undefined]);
  assert.equal(reads, 1);
  assert.equal(app.state.user, null);
  assert.equal(auth.isCurrent(sessionId), false);
});

test('requesting another deletion code invalidates a verification still exchanging its token', async () => {
  const app = await openAccount();
  fixture.deleteAccount = jest.fn();
  await act(() => app.state.requestDeletionCode());
  const waiting = Promise.withResolvers();
  const response = Promise.withResolvers();
  const fetch = fixture.fetch.bind(fixture);
  fixture.fetch = async (url, init) => {
    if (new URL(url).pathname === '/sessions/whoami' && init.headers.get('X-Session-Token') === freshToken) {
      waiting.resolve();
      await response.promise;
    }
    return fetch(url, init);
  };
  await act(async () => {
    const deletion = app.state.verifyAndDelete(code);
    await waiting.promise;
    await app.state.requestDeletionCode();
    response.resolve();
    await assert.rejects(deletion, /deletion request changed/);
  });
  expect(fixture.deleteAccount).not.toHaveBeenCalled();
  assert.equal(app.state.user.id, account);
});

test('two 401s and a late rejection of the old token cause only one provider exchange', async () => {
  const { createApiTransport } = require('../src/api-transport.ts');
  const app = await openAccount();
  const { sessionId } = app.state;
  const { auth } = fixture;
  const original = await auth.getAccessToken(sessionId);
  const exchange = fixture.fetch.bind(fixture);
  let renewals = 0;
  fixture.fetch = async (url, init) => {
    const response = await exchange(url, init);
    if (new URL(url).pathname !== '/sessions/whoami') return response;
    const body = await response.json();
    renewals++;
    return Response.json({ ...body, tokenized: body.tokenized.replace(/signature$/, 'renewed') });
  };
  const late = Promise.withResolvers();
  let rejected = 0;
  const send = createApiTransport('https://api.example.test', async (_url, init) => {
    if (init.headers.get('authorization') !== 'Bearer ' + original) return new Response(null, { status: 204 });
    if (++rejected === 3) await late.promise;
    return new Response(null, { status: 401 });
  }, () => auth, 1000);
  const requests = Array.from({ length: 3 }, () => send('/v1/me', {}, { sessionId }));
  await act(async () => {
    const first = await Promise.all(requests.slice(0, 2));
    late.resolve();
    assert.deepEqual([...first, await requests[2]].map(r => r.status), [204, 204, 204]);
  });
  assert.equal(rejected, 3);
  assert.equal(renewals, 1);
});
