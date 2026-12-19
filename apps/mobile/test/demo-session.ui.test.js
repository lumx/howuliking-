import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

globalThis.__DEV__ = true;
process.env.EXPO_PUBLIC_DEMO_MODE = 'true';
const profile = { id: 'me', username: 'test', displayName: 'Existing demo profile' };
const storage = new Map([['hul-user', JSON.stringify(profile)]]);

jest.doMock("../src/features/templates/phone-templates", () => ({ clearPhoneTemplates: async () => {} }));
jest.doMock("react-native-url-polyfill/auto", () => ({  }));
let foreground;
jest.doMock("react-native", () => ({ AppState: {
  addEventListener(_, listener) {
    foreground = listener;
    return { remove() { foreground = undefined; } };
  },
}, Platform: { OS: "android" } }));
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
jest.doMock("@/client-policy", () => ({ ...jest.requireActual("@/client-policy"), requestDeadlines: {} }));
jest.doMock("@/crash-correlation", () => ({ clearCrashCorrelation: () => {} }));
jest.doMock("@/diagnostic-events", () => ({ beginDiagnostic: () => undefined, stopDiagnosticSharing: () => {} }));

const { SessionProvider, useSession, useDemoData, useDemoRounds, saveDemoGroup, saveDemoPreference } = require('../src/state.tsx');

test('a demo sign-out and sign-in preserve the existing profile and added data', async () => {
  const app = await mountProvider(SessionProvider, () => ({ session: useSession(), data: useDemoData() }));

  assert.equal(app.state.session.demoMode, true);
  assert.equal(app.state.session.loading, false);
  assert.deepEqual(app.state.session.user, profile);

  let groupId;
  await act(async () => { groupId = await saveDemoGroup(undefined, 'New group', ['p-2'], []); });
  await act(() => saveDemoGroup(groupId, 'Updated group', ['p-3'], ['p-2']));
  await act(() => saveDemoPreference('roundUpdates', false));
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

test('round screens close demo votes on the deadline and on return from the background', async () => {
  const { demoStore } = require('../src/demo-runtime.ts');
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  const start = Date.now();
  const original = await demoStore.load();
  const app = await mountProvider(SessionProvider, useDemoRounds);
  try {
    assert.equal(foreground, undefined);
    await act(() => demoStore.update(data => ({
      ...data,
      rounds: data.rounds.slice(0, 2).map((entry, index) => ({
        ...entry, round: { ...entry.round, closesAt: new Date(start + (index + 1) * 1000) },
      })),
    })));
    const statuses = () => app.state.map(entry => entry.round.status);
    assert.deepEqual(statuses(), ['OPEN', 'OPEN']);
    await act(async () => jest.advanceTimersByTime(1000));
    assert.deepEqual(statuses(), ['CLOSED', 'OPEN']);
    jest.setSystemTime(start + 3000);
    await act(async () => foreground('active'));
    assert.deepEqual(statuses(), ['CLOSED', 'CLOSED']);
  } finally {
    await app.close();
    jest.useRealTimers();
    await demoStore.update(() => original);
  }
  assert.equal(foreground, undefined);
});
