import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {
    getItem: async key => fixture.storage.get(key) ?? null,
    setItem: async () => { throw new Error('Storage unavailable'); },
    removeItem: async key => fixture.storage.delete(key),
  } }));
jest.doMock("@howuliking/api-client", () => {
  class ResponseError extends Error {}
  return { ResponseError };
});
jest.doMock("expo-network", () => ({ getNetworkStateAsync: async () => ({isConnected: fixture.online}), addNetworkStateListener: () => ({remove() {}}) }));
jest.doMock("react-native", () => ({ AppState: {currentState: "active", addEventListener: () => ({remove() {}})} }));
jest.doMock("@/api", () => ({ isApiSessionCurrent: session => fixture.session === session, diagnosticsApi: session => ({
      getDiagnosticsConsent: () => fixture.getConsent(session),
      setDiagnosticsConsent: ({diagnosticsConsent}) => fixture.setConsent(session, diagnosticsConsent.enabled),
    }) }));
jest.doMock("@/diagnostic-events", () => ({ nextDiagnosticBatch: () => undefined, startDiagnosticSharing: () => { fixture.starts.push(fixture.session); return {}; }, stopDiagnosticSharing: () => {} }));
jest.doMock("@/state", () => ({ useSession: () => ({user: {id: fixture.account}, sessionId: fixture.session}) }));

const { DiagnosticsProvider, useDiagnosticSettings } = require('../src/diagnostics-settings.tsx');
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
  assert.equal(replacement.state.enabled, false);
  assert.deepEqual(fixture.requests.at(-1), ['replacement-session', false]);
  await act(async () => releaseWithdrawal());
  assert.equal(replacement.state.ready, true);
  assert.equal(replacement.state.enabled, false);
  assert.equal(fixture.granted.account, false);
  assert.deepEqual(fixture.starts, ['first-session', 'another-session']);
});
