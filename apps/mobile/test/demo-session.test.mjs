import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

globalThis.__DEV__ = true;
process.env.EXPO_PUBLIC_DEMO_MODE = 'true';
const profile = { id: 'me', username: 'test', displayName: 'Existing demo profile' };
const storage = globalThis.demoSessionFiles = new Map([['hul-user', JSON.stringify(profile)]]);
const source = path => JSON.stringify(import.meta.resolve(path));
const noop = 'export {}';
registerProvider('state.tsx', {
  './phone-templates': 'export const clearPhoneTemplates = async () => {}',
  'react-native-url-polyfill/auto': noop,
  'react-native': 'export const AppState = {}, Platform = { OS: "android" };',
  '@howuliking/api-client': 'export class ResponseError extends Error {}',
  '@react-native-async-storage/async-storage': `export default {
    getItem: async key => demoSessionFiles.get(key) ?? null,
    setItem: async (key, value) => { demoSessionFiles.set(key, value); },
    removeItem: async key => { demoSessionFiles.delete(key); },
  };`,
  'expo-constants': 'export default { expoConfig: { extra: { profile: "local" } } };',
  'expo-secure-store': noop,
  'expo-crypto': 'export { randomUUID } from "node:crypto";',
  'expo/fetch': 'export const fetch = () => { throw new Error("Demo touched the auth service"); };',
  '@/api': 'export const termsVersion = 1, newIdempotencyKey = () => "", setApiAuthAdapter = () => {}, api = {};',
  '@/media': 'export const clearAuthenticatedImageCache = () => {};',
  '@/push': 'export const clearDeletedPushDevices = async () => {}, unregisterPushDevice = async () => {};',
  '@/pending-invites': 'export const inviteStoragePrefix = () => "";',
  '@/round-celebration': 'export const roundCelebrationStoragePrefix = () => "";',
  '@/pending-ballot': 'export const clearPendingBallots = async () => {};',
  '@/group-attempt': 'export const pendingGroupAttempts = {};',
  '@/report-submission': 'export const reportStoragePrefix = () => "";',
  '@/round-draft': 'export const cleanInterruptedPhotoUploads = async () => {}, clearPendingRoundUpload = async () => {}, roundReceiptStorageKey = () => "", clearRoundDraft = async () => {};',
  '@/client-policy': 'export const requestDeadlines = {};',
  '@/session-storage': `export * from ${source('../src/session-storage.ts')};`,
  '@/crash-correlation': 'export const clearCrashCorrelation = () => {};',
  '@/diagnostic-events': 'export const beginDiagnostic = () => undefined, stopDiagnosticSharing = () => {};',
});

const { SessionProvider, DataProvider, useSession, useData } = await import('../src/state.tsx');

function DemoData({ children }) {
  return createElement(DataProvider, { key: useSession().accountBoundary }, children);
}

function DemoApp({ children }) {
  return createElement(SessionProvider, null, createElement(DemoData, null, children));
}

test('a demo sign-out and sign-in preserve the existing profile and added data', async t => {
  const app = await mountProvider(DemoApp, () => ({ session: useSession(), data: useData() }));
  t.after(() => app.close());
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
