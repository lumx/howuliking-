import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

globalThis.__DEV__ = false;
const noop = 'export const ignored = () => {}';
registerProvider('state.tsx', {
  './phone-templates': 'export const clearPhoneTemplates = async () => {}',
  'react-native-url-polyfill/auto': noop,
  'react-native': 'export const AppState = { addEventListener: () => ({ remove() {} }) }, Platform = { OS: "android" }',
  '@howuliking/api-client': 'export class ResponseError extends Error {}',
  '@react-native-async-storage/async-storage': 'export default { getAllKeys: async () => [], multiRemove: async () => {}, removeItem: async () => {} }',
  'expo-constants': 'export default { expoConfig: { extra: { authBaseUrl: "https://auth.example.test" } } }',
  'expo-secure-store': `export const getItemAsync = async () => fixture.opaqueToken,
    setItemAsync = async (_key, token) => { fixture.opaqueToken = token; },
    deleteItemAsync = async () => { fixture.opaqueToken = null; }`,
  'expo-crypto': 'export const randomUUID = () => crypto.randomUUID()',
  'expo/fetch': 'export const fetch = (...args) => fixture.fetch(...args)',
  '@/api': 'export const termsVersion = 1, newIdempotencyKey = () => "", setApiAuthAdapter = () => () => {}, api = { me: () => fixture.profile, deleteAccount: (...args) => fixture.deleteAccount(...args), revokeSession: async () => {} }',
  '@/media': 'export const clearAuthenticatedImageCache = () => {}',
  '@/push': 'export const clearDeletedPushDevices = async () => {}, unregisterPushDevice = async () => {}',
  '@/pending-invites': 'export const inviteStoragePrefix = () => ""',
  '@/round-celebration': `export * from ${JSON.stringify(import.meta.resolve('../src/round-celebration.ts'))}`,
  '@/pending-ballot': 'export const clearPendingBallots = async () => {}',
  '@/group-attempt': 'export const pendingGroupAttempts = { clear: async () => {} }',
  '@/report-submission': 'export const reportStoragePrefix = () => ""',
  '@/round-draft': 'export const cleanInterruptedPhotoUploads = async () => {}, clearPendingRoundUpload = async () => {}, roundReceiptStorageKey = id => "receipt:" + id, clearRoundDraft = async () => {}',
  '@/client-policy': 'export const requestDeadlines = { authMs: 1000, signOutStepMs: 1000 }',
  '@/session-storage': `export * from ${JSON.stringify(import.meta.resolve('../src/session-storage.ts'))}`,
  '@/crash-correlation': 'export const clearCrashCorrelation = () => {}',
  '@/diagnostic-events': 'export const beginDiagnostic = () => undefined, stopDiagnosticSharing = () => {}',
});
const { CodeVerificationError, SessionProvider, useSession } = await import('../src/state.tsx');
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
        case '/self-service/login/api': return Response.json({ id: 'login-flow' });
        case '/self-service/login':
          if (!body.code) return Response.json({ state: 'sent_email' }, { status: 400 });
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
  try {
    fixture.logoutFails = true;
    await act(async () => app.state.signOut());
    await act(() => new Promise(resolve => setTimeout(resolve, 0)));
    assert.equal(app.state.user, null);
    assert.equal(fixture.opaqueToken, null);
    assert.equal(app.state.signOutUnconfirmed, true);
    await act(() => app.state.dismissSignOutWarning());
    assert.equal(app.state.signOutUnconfirmed, false);
  } finally {
    await app.close();
  }
});

test('email change reconciles a lost settings response and a lost verification response', async () => {
  const app = await openAccount();
  try {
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
  } finally {
    await app.close();
  }
});

test('deletion retries the idempotent API operation with the accepted fresh credential', async () => {
  const app = await openAccount();
  try {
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
  } finally {
    await app.close();
  }
});
