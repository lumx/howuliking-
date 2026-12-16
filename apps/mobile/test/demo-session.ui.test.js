import assert from 'node:assert/strict';

import { act, createElement } from 'react';
import { mountProvider } from './mount-provider';

globalThis.__DEV__ = true;
process.env.EXPO_PUBLIC_DEMO_MODE = 'true';
const profile = { id: 'me', username: 'test', displayName: 'Existing demo profile' };
const storage = new Map([['hul-user', JSON.stringify(profile)]]);

jest.doMock("../src/features/templates/phone-templates", () => ({ clearPhoneTemplates: async () => {} }));
jest.doMock("react-native-url-polyfill/auto", () => ({  }));
jest.doMock("react-native", () => ({ AppState: {}, Platform: { OS: "android" } }));
jest.doMock("@howuliking/api-client", () => {
  class ResponseError extends Error {}
  return { ResponseError };
});
jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {
    getItem: async key => storage.get(key) ?? null,
    setItem: async (key, value) => { storage.set(key, value); },
    removeItem: async key => { storage.delete(key); },
  } }));
jest.doMock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: { profile: "local" } } } }));
jest.doMock("expo-secure-store", () => ({  }));
jest.doMock("expo-crypto", () => ({ randomUUID: jest.requireActual("node:crypto").randomUUID }));
jest.doMock("expo/fetch", () => ({ fetch: () => { throw new Error("Demo touched the auth service"); } }));
jest.doMock("@/api", () => ({ termsVersion: 1, newIdempotencyKey: () => "", setApiAuthAdapter: () => {}, api: {} }));
jest.doMock("@/media", () => ({ clearAuthenticatedImageCache: () => {} }));
jest.doMock("@/push", () => ({ clearDeletedPushDevices: async () => {}, unregisterPushDevice: async () => {} }));
jest.doMock("@/features/rounds/pending-invites", () => ({ inviteStoragePrefix: () => "" }));
jest.doMock("@/features/voting/round-celebration", () => ({ roundCelebrationStoragePrefix: () => "" }));
jest.doMock("@/features/voting/pending-ballot", () => ({ clearPendingBallots: async () => {} }));
jest.doMock("@/group-attempt", () => ({ pendingGroupAttempts: {} }));
jest.doMock("@/report-submission", () => ({ reportStoragePrefix: () => "" }));
jest.doMock("@/features/rounds/round-draft", () => ({ cleanInterruptedPhotoUploads: async () => {}, clearPendingRoundUpload: async () => {}, roundReceiptStorageKey: () => "", clearRoundDraft: async () => {} }));
jest.doMock('expo-network', () => ({ addNetworkStateListener: jest.fn() }));
jest.doMock("@/client-policy", () => ({ requestDeadlines: {} }));
jest.doMock("@/crash-correlation", () => ({ clearCrashCorrelation: () => {} }));
jest.doMock("@/diagnostic-events", () => ({ beginDiagnostic: () => undefined, stopDiagnosticSharing: () => {} }));

const { SessionProvider, DataProvider, useSession, useData } = require('../src/state.tsx');

function DemoData({ children }) {
  return createElement(DataProvider, { key: useSession().accountBoundary }, children);
}

function DemoApp({ children }) {
  return createElement(SessionProvider, null, createElement(DemoData, null, children));
}

test('a demo sign-out and sign-in preserve the existing profile and added data', async () => {
  const app = await mountProvider(DemoApp, () => ({ session: useSession(), data: useData() }));

  assert.equal(app.state.session.demoMode, true);
  assert.equal(app.state.session.loading, false);
  assert.deepEqual(app.state.session.user, profile);

  let groupId;
  await act(async () => { groupId = await app.state.data.addGroup('New group', ['p-2']); });
  await act(() => app.state.data.editGroup(groupId, 'Updated group', ['p-3'], ['p-2']));
  await act(() => app.state.data.saveDemoPreference('roundUpdates', false));
  await act(() => app.state.session.signOut());
  assert.equal(storage.has('hul-user'), false);
  assert.equal(app.state.session.user, null);

  await act(() => app.state.session.verifyCode('demo@example.test', '123456'));
  assert.deepEqual(app.state.session.user, profile);
  const group = app.state.data.groups.find(item => item.id === groupId);
  assert.equal(group.name, 'Updated group');
  assert.deepEqual(group.memberIds, ['p-3']);
  assert.equal(app.state.data.demoPreferences.roundUpdates, false);
});

test('a delayed profile read cannot restore a signed-out demo account', async () => {
  storage.set('hul-user', JSON.stringify(profile));
  const app = await mountProvider(DemoApp, useSession);
  const store = require('@react-native-async-storage/async-storage').default;
  const read = store.getItem;
  const marker = Promise.withResolvers();
  const started = Promise.withResolvers();
  const spy = jest.spyOn(store, 'getItem').mockImplementation(key => {
    if (key !== 'hul-user') return read(key);
    started.resolve();
    return marker.promise;
  });
  try {
    let reload;
    await act(async () => {
      reload = app.state.reloadProfile();
      await started.promise;
    });
    await act(() => app.state.signOut());
    await act(async () => {
      marker.resolve(JSON.stringify(profile));
      await reload;
    });
    assert.equal(app.state.user, null);
    assert.equal(app.state.loading, false);
    assert.equal(storage.has('hul-user'), false);
  } finally {
    spy.mockRestore();
    await app.close();
  }
});
