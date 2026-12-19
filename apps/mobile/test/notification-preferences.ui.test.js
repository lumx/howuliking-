import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  return { useFocusEffect: fn => useEffect(() => {
      let cleanup = fn();
      fixture.blur = () => { cleanup?.(); cleanup = undefined; };
      fixture.focus = () => { cleanup ??= fn(); };
      return fixture.blur;
    }, [fn]), useRouter: () => ({}) };
});
jest.doMock("react-native", () => ({ AppState: { addEventListener: (_, listener) => {
      fixture.appState = listener;
      return { remove() { if (fixture.appState === listener) delete fixture.appState; } };
    }}, Text: ({children}) => { fixture.text?.push(children); return null; }, View: ({children}) => children, StyleSheet: { hairlineWidth: 1 } }));
jest.doMock("@/features/account/account-screen", () => ({ AccountScreen: ({children}) => children }));
jest.doMock("@/features/navigation/done-button", () => ({ exitScreen: () => {} }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ GalleryBack: () => null }));
jest.doMock("@/design-system/ui", () => {
  const { useEffect } = require("react");
  function useCaptured(key, props) {
      useEffect(() => {
        const current = fixture;
        current[key] = props;
        return () => { if (current[key] === props) delete current[key]; };
      }, [key, props]);
    }
  function Button(props) { fixture.buttons?.set(props.label, props); return null; }
  const ScreenHeader = () => null, ScrollScreen = ({children}) => children, RowGroup = ScrollScreen;
  function Notice(props) { useCaptured('banner', props); return null; }
  function FieldError(props) { useCaptured('inline', props); return null; }
  function ToggleRow(props) {
      useCaptured(props.label === 'Round invites' ? 'toggle' : props.label === 'Phone alerts' ? 'phone' : props.label, props);
      return null;
    }
  return { Button, Divider: () => null, ScreenHeader, ScrollScreen, RowGroup, Notice, FieldError, ToggleRow };
});
jest.doMock("@/api-errors", () => ({ describeApiError: async cause => cause, accessDenialStatus: cause => [401, 403, 404].includes(cause?.status) ? cause.status : undefined, writeOutcomeUncertain: status => !status || status === 408 || status >= 500 }));
jest.doMock("@/api", () => ({ createApiConfiguration: options => options }));
jest.doMock("@howuliking/api-client", () => ({ ActivityApi: class {
  getNotificationPreferences({ signal }) { return fixture.read(signal); }
  updateNotificationPreference({ notificationPreferenceChange: { category, enabled } }) {
    return fixture.patch(category, enabled);
  }
} }));
jest.doMock("@/push-platform", () => ({ openPushSettings: () => {}, pushEnabled: false }));
jest.doMock("@/push-settings", () => ({ usePushSettings: () => ({state: fixture.phoneState ?? 'unavailable', sync: fixture.sync}) }));
jest.doMock("@/state", () => ({ useSession: () => ({sessionId: 'session'}), useDemoData: () => ({}) }));
jest.doMock("@/design-system/tokens", () => ({ themedStyles: () => () => ({}), spacing: {}, listRowInsets: {}, typography: {} }));
const { default: Notifications } = require('../app/notifications.tsx');
const defaults = { friendActivity: true, roundInvites: true, roundUpdates: true };

test('lost preference response reconciles with GET and an offline retry never repeats the write', async () => {
  let online = true;
  const saved = { ...defaults };
  let writes = 0, reads = 0;
  globalThis.fixture = {
    read: async () => { reads++; if (!online) throw new TypeError(); return { ...saved }; },
    patch: async (key, value) => { writes++; saved[key] = value; online = false; throw new TypeError(); },
  };
  await mountProvider(Notifications, () => null);
  assert.equal(fixture.toggle.value, true);
  await act(async () => fixture.toggle.onChange(false));
  assert.match(fixture.banner.message, /couldn’t confirm/i);
  assert.equal(fixture.banner.action.label, 'Check saved settings');
  assert.equal(fixture.toggle.value, true);
  assert.equal(fixture.toggle.disabled, true);
  assert.match(fixture.toggle.detail, /Last confirmed: on/);
  assert.equal(fixture['Friend activity'].value, true);
  assert.equal(fixture['Friend activity'].disabled, false);
  assert.equal(reads, 2);
  online = true;
  await act(async () => fixture.banner.action.onPress());
  assert.equal(reads, 3);
  assert.equal(writes, 1);
  assert.equal(fixture.toggle.value, false);
  assert.equal(fixture.banner, undefined);
  assert.equal(fixture.inline, undefined);
});

test('an unrelated switch can save while another change still needs confirmation', async () => {
  const saved = { ...defaults };
  const patches = [];
  let online = true;
  globalThis.fixture = {
    read: async () => { if (!online) throw new TypeError(); return { ...saved }; },
    patch: async (key, value) => {
      patches.push(key);
      if (key === 'roundInvites') { online = false; throw new TypeError(); }
      saved[key] = value;
      return { ...saved };
    },
  };
  const mounted = await mountProvider(Notifications, () => null);
  try {
    await act(async () => fixture.toggle.onChange(false));
    assert.equal(fixture.toggle.disabled, true);
    assert.equal(fixture['Friend activity'].disabled, false);
    await act(async () => fixture['Friend activity'].onChange(false));
    assert.equal(fixture['Friend activity'].value, false);
    assert.equal(fixture.toggle.value, true);
    assert.deepEqual(patches, ['roundInvites', 'friendActivity']);
  } finally {
    await mounted.close();
  }
});

test('a rejected write keeps its saved value and shows a notice', async () => {
  let rejectWrite;
  let reads = 0;
  let writes = 0;
  globalThis.fixture = {
    read: async () => { reads++; return { ...defaults }; },
    patch: () => { writes++; return new Promise((resolve, reject) => { rejectWrite = reject; }); },
  };
  await mountProvider(Notifications, () => null);
  await act(async () => fixture.toggle.onChange(false));
  assert.equal(fixture.toggle.detail, 'Invitations and voting reminders from hosts');
  assert.equal(fixture.toggle.busy, true);
  assert.equal(fixture.toggle.value, false);
  await act(async () => rejectWrite({ status: 422, message: 'Couldn’t save that preference. Try the switch again.' }));
  assert.equal(fixture.toggle.value, true);
  assert.equal(fixture.toggle.disabled, false);
  assert.match(fixture.banner.message, /couldn’t save/i);
  assert.equal(reads, 1);
  assert.equal(writes, 1);
});

test('a successful status check shows when an uncertain change is still unset', async () => {
  let writes = 0;
  globalThis.fixture = {
    read: async () => ({ ...defaults }),
    patch: async () => { writes++; throw new TypeError(); },
  };
  await mountProvider(Notifications, () => null);
  await act(async () => fixture.toggle.onChange(false));
  assert.equal(writes, 1);
  assert.equal(fixture.toggle.value, true);
  assert.equal(fixture.toggle.disabled, false);
  assert.match(fixture.banner.message, /still on/);
});

test('a failed initial load offers a screen-level retry', async () => {
  let online = false;
  globalThis.fixture = {
    read: async () => { if (!online) throw new TypeError(); return { ...defaults }; },
  };
  await mountProvider(Notifications, () => null);
  assert.match(fixture.banner.message, /couldn’t load/i);
  assert.equal(fixture.toggle, undefined);
  online = true;
  await act(async () => fixture.banner.action.onPress());
  assert.equal(fixture.toggle.value, true);
  assert.equal(fixture.banner, undefined);
});

test('a phone-alert error shows a notice and restores the switch state', async () => {
  globalThis.fixture = {
    phoneState: 'off',
    read: async () => ({ ...defaults }),
    sync: async () => { throw new Error('test'); },
  };
  await mountProvider(Notifications, () => null);
  await act(async () => fixture.phone.onChange(true));
  assert.equal(fixture.phone.value, false);
  assert.equal(fixture.phone.disabled, false);
  assert.match(fixture.banner.message, /couldn’t check phone alerts/i);
});

test('the beta switch explains the Home bell and permission denial offers phone settings', async () => {
  for (const [phoneState, copy, settingsAvailable] of [
    ['unavailable', /This build can’t send phone alerts/, false],
    ['blocked', /Phone settings control notification permission/, true],
  ]) {
    globalThis.fixture = { phoneState, buttons: new Map(), text: [], read: async () => ({}) };
    const mounted = await mountProvider(Notifications, () => null);
    try {
      if (phoneState === 'unavailable') {
        assert.equal(fixture.phone, undefined);
        assert.ok(fixture.text.some(text => copy.test(text)));
      } else {
        assert.equal(fixture.phone.disabled, true);
        assert.match(fixture.phone.detail, copy);
      }
      assert.ok(fixture.text.some(text => typeof text === 'string' && /bell on Home.*alerts are off/.test(text)));
      assert.equal(fixture.buttons.has('Open phone settings'), settingsAvailable);
    } finally { await mounted.close(); }
  }
});

test('overlapping taps move only their own switches and out-of-order replies keep both changes', async () => {
  const requests = [];
  let finishPhone;
  globalThis.fixture = {
    phoneState: 'off',
    read: async () => ({ ...defaults }),
    patch: (key, value) => new Promise(resolve => requests.push({ key, value, resolve })),
    sync: () => new Promise(resolve => { finishPhone = resolve; }),
  };
  await mountProvider(Notifications, () => null);
  await act(async () => {
    fixture.toggle.onChange(false);
    fixture.toggle.onChange(false);
  });
  assert.equal(fixture.toggle.value, false);
  for (const row of [fixture.phone, fixture['Friend activity'], fixture['Round and moderation updates']]) {
    assert.equal(row.busy, false);
    assert.equal(row.disabled, false);
  }
  await act(async () => fixture.phone.onChange(true));
  assert.equal(fixture.phone.value, true);
  assert.equal(fixture.phone.busy, true);
  assert.equal(fixture['Friend activity'].disabled, false);
  await act(async () => fixture['Friend activity'].onChange(false));
  assert.deepEqual(requests.map(({ key, value }) => [key, value]), [['roundInvites', false], ['friendActivity', false]]);
  await act(async () => requests[1].resolve({ ...defaults, roundInvites: false, friendActivity: false }));
  await act(async () => requests[0].resolve({ ...defaults, roundInvites: false }));
  assert.equal(fixture['Friend activity'].value, false);
  assert.equal(fixture.toggle.value, false);
  assert.equal(fixture['Round and moderation updates'].value, true);
  await act(async () => { fixture.phoneState = 'on'; finishPhone(); });
  assert.equal(fixture.phone.value, true);
  assert.equal(fixture.phone.busy, false);
});

test('returning to the app refreshes account-wide choices and waits for a pending choice save', async () => {
  const saved = { ...defaults };
  let finishWrite;
  let reads = 0;
  globalThis.fixture = {
    read: async () => { reads++; return { ...saved }; },
    patch: (key, value) => new Promise(resolve => {
      const response = { ...saved, [key]: value };
      finishWrite = () => { saved[key] = value; resolve(response); };
    }),
  };
  await mountProvider(Notifications, () => null);
  assert.equal(fixture['Friend activity'].value, true);
  await act(async () => {
    fixture.appState('background');
    saved.friendActivity = false;
    fixture.appState('active');
  });
  assert.equal(fixture['Friend activity'].value, false);
  assert.equal(reads, 2);

  await act(async () => fixture.toggle.onChange(false));
  await act(async () => {
    fixture.blur();
    assert.equal(fixture.appState, undefined);
    fixture.focus();
    fixture.appState('background');
    saved.roundUpdates = false;
    fixture.appState('active');
  });
  assert.equal(reads, 2);
  await act(async () => finishWrite());
  assert.equal(reads, 3);
  assert.equal(fixture.toggle.value, false);
  assert.equal(fixture['Round and moderation updates'].value, false);
});

test('denial invalidates every pending preference reply even after another load', async () => {
  const slow = Promise.withResolvers();
  globalThis.fixture = {
    read: async () => ({ ...defaults }),
    patch: async key => {
      if (key === 'friendActivity') return slow.promise;
      throw { status: 403 };
    },
  };
  await mountProvider(Notifications, () => null);
  await act(async () => fixture['Friend activity'].onChange(false));
  await act(async () => fixture.toggle.onChange(false));
  assert.equal(fixture['Friend activity'], undefined);
  await act(async () => fixture.banner.action.onPress());
  assert.equal(fixture['Friend activity'].value, true);
  await act(async () => slow.resolve({ ...defaults, friendActivity: false }));
  assert.equal(fixture['Friend activity'].value, true);
});
