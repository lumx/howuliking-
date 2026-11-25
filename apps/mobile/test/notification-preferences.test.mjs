import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { registerProvider, mountProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
registerProvider('notifications.tsx', {
  'expo-router': `import { useEffect } from ${react}; export const useFocusEffect = fn => useEffect(fn, [fn]), useRouter = () => ({});`,
  'react-native': 'export const Text = () => null, View = ({children}) => children;',
  '@/components/account-screen': 'export const AccountScreen = ({children}) => children;',
  '@/components/done-button': 'export const exitScreen = () => {};',
  '@/components/gallery-art': 'export const GalleryBack = () => null;',
  '@/components/ui': `export function Button(props) { fixture.buttons?.set(props.label, props); return null; }
    export const Header = () => null, Notice = () => null, ScrollScreen = ({children}) => children;
    export function ErrorState(props) { fixture.error = props; return null; }
    export function ToggleRow(props) { if (props.label === 'Round invites') fixture.toggle = props; if (props.label === 'Push on this phone') fixture.phone = props; return null; }`,
  '@/api-errors': 'export const describeApiError = async () => ({}), accessDenialStatus = () => undefined, writeOutcomeUncertain = () => true;',
  '@/api': 'export const api = {notificationPreferences: () => fixture.read(), updateNotificationPreference: (...args) => fixture.patch(...args)};',
  '@/push-platform': 'export const openPushSettings = () => {}, pushEnabled = false;',
  '@/push-settings': "export const usePushSettings = () => ({state: fixture.phoneState ?? 'unavailable'});",
  '@/state': "export const useSession = () => ({sessionId: 'session'});",
  '@/theme': 'export const themedStyles = () => () => ({}), spacing = {}, typography = {};',
});
const { default: Notifications } = await import('../app/notifications.tsx');

test('lost preference response reconciles with GET and an offline retry never repeats the write', async () => {
  let online = true;
  const saved = { friendActivity: true, roundInvites: true, roundUpdates: true };
  let writes = 0, reads = 0;
  globalThis.fixture = {
    read: async () => { reads++; if (!online) throw new TypeError(); return { ...saved }; },
    patch: async (key, value) => { writes++; saved[key] = value; online = false; throw new TypeError(); },
  };
  const mounted = await mountProvider(Notifications, () => null);
  try {
    assert.equal(fixture.toggle.value, true);
    await act(async () => fixture.toggle.onChange(false));
    assert.match(fixture.error.message, /couldn’t confirm/i);
    assert.equal(reads, 2);
    online = true;
    await act(async () => fixture.error.action.onPress());
    assert.equal(reads, 3);
    assert.equal(writes, 1);
    assert.equal(fixture.toggle.value, false);
  } finally { await mounted.close(); }
});

test('the beta switch explains the Home bell and permission denial offers phone settings', async () => {
  for (const [phoneState, copy, settingsAvailable] of [
    ['unavailable', /off in this version.*bell on Home/, false],
    ['blocked', /Phone settings control notification permission/, true],
  ]) {
    globalThis.fixture = { phoneState, buttons: new Map(), read: async () => ({}) };
    const mounted = await mountProvider(Notifications, () => null);
    try {
      assert.equal(fixture.phone.disabled, true);
      assert.match(fixture.phone.detail, copy);
      assert.equal(fixture.buttons.has('Open phone settings'), settingsAvailable);
    } finally { await mounted.close(); }
  }
});
