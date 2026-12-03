import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('/src/diagnostics-settings.tsx', {
  '@react-native-async-storage/async-storage': `export default {
    getItem: async key => fixture.storage.get(key) ?? null,
    setItem: async () => { throw new Error('Storage unavailable'); },
    removeItem: async key => fixture.storage.delete(key),
  };`,
  '@howuliking/api-client': 'export class ResponseError extends Error {}',
  'expo-network': `export const getNetworkStateAsync = async () => ({isConnected: fixture.online}),
    addNetworkStateListener = () => ({remove() {}});`,
  'react-native': 'export const AppState = {currentState: "active", addEventListener: () => ({remove() {}})};',
  '@/api': `export const isApiSessionCurrent = session => fixture.session === session,
    diagnosticsApi = session => ({
      getDiagnosticsConsent: () => fixture.getConsent(session),
      setDiagnosticsConsent: ({diagnosticsConsent}) => fixture.setConsent(session, diagnosticsConsent.enabled),
    });`,
  '@/diagnostic-events': `export const nextDiagnosticBatch = () => undefined,
    startDiagnosticSharing = () => { fixture.starts.push(fixture.session); return {}; }, stopDiagnosticSharing = () => {};`,
  '@/state': 'export const useSession = () => ({user: {id: fixture.account}, sessionId: fixture.session});',
});

const { DiagnosticsProvider, useDiagnosticSettings } = await import('../src/diagnostics-settings.tsx');
const openSettings = () => mountProvider(DiagnosticsProvider, useDiagnosticSettings);

test('a failed storage write cannot restart diagnostic sharing when the account obtains a new session', async () => {
  let releaseWithdrawal;
  globalThis.fixture = {
    account: 'account',
    session: 'first-session',
    online: true,
    storage: new Map(),
    granted: { account: true, another: true },
    starts: [],
    requests: [],
    async getConsent(session) {
      this.requests.push([session, 'get']);
      return { enabled: this.granted[this.account], noticeVersion: 1 };
    },
    async setConsent(session, enabled) {
      this.requests.push([session, enabled]);
      if (!this.online) throw new TypeError('Offline');
      const { account } = this;
      await new Promise(resolve => { releaseWithdrawal = resolve; });
      this.granted[account] = enabled;
    },
  };
  const first = await openSettings();
  try {
    assert.equal(first.state.enabled, true);
    fixture.online = false;
    await act(async () => assert.rejects(() => first.state.setEnabled(false), /Offline/));
    assert.equal(first.state.enabled, false);
    assert.equal(fixture.storage.size, 0);
    assert.equal(fixture.granted.account, true);
  } finally { await first.close(); }

  Object.assign(fixture, { account: 'another', session: 'another-session', online: true });
  const another = await openSettings();
  try { assert.equal(another.state.enabled, true); } finally { await another.close(); }

  Object.assign(fixture, { account: 'account', session: 'replacement-session' });
  const replacement = await openSettings();
  try {
    assert.equal(replacement.state.enabled, false);
    assert.deepEqual(fixture.requests.at(-1), ['replacement-session', false]);
    await act(async () => releaseWithdrawal());
    assert.equal(replacement.state.ready, true);
    assert.equal(replacement.state.enabled, false);
    assert.equal(fixture.granted.account, false);
    assert.deepEqual(fixture.starts, ['first-session', 'another-session']);
  } finally { await replacement.close(); }
});
