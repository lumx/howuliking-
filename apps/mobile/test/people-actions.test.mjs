import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const scopeFile = new URL('../src/use-focused-action-scope.ts', import.meta.url).href;
const bridges = {
  'expo-router': `import { useEffect } from ${JSON.stringify(import.meta.resolve('react'))};
    export const useFocusEffect = effect => useEffect(effect, [effect]);
    export const useNavigation = () => people.navigation;
    export const useRouter = () => people.router;
    export const useLocalSearchParams = () => people.params;
    export const Redirect = () => null;`,
  'react-native': `import { createElement, Fragment } from ${JSON.stringify(import.meta.resolve('react'))};
    const container = ({ children }) => children ?? null;
    export const AccessibilityInfo = { sendAccessibilityEvent() {} }, ActivityIndicator = () => null, Text = () => null, View = container,
      Pressable = container;
    export const SectionList = ({ sections, renderItem }) =>
      sections.flatMap(({ data }) => data.map(item => createElement(Fragment, { key: item.request?.id ?? item.person?.id }, renderItem({ item }))));
    export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
    export const Alert = { alert: (_title, _message, actions) => { people.confirmation = actions; } };
    export const Keyboard = { dismiss() { ++people.keyboardDismissed; } };
    export const BackHandler = { addEventListener: (_event, callback) => {
      people.back = callback;
      return { remove() { if (people.back === callback) people.back = undefined; } };
    } };
    export const Share = { share: ({ message }) => { people.shared.push(message); } };`,
  'expo-linking': 'export const createURL = path => path;',
  '@howuliking/api-client': 'export class ResponseError extends Error {}',
  '@/use-focused-action-scope': `export { useFocusedActionScope } from ${JSON.stringify(scopeFile)};`,
  '@/use-directory': `export const PageControls = () => null;
    export const useDirectory = (kind, _search, enabled) => ({
      items: kind === 'requests' && enabled && people.request ? [people.request] : [],
      refresh: async () => {},
      remove: () => { people.request = undefined; }
    });`,
  '@/api': `export const api = {
      createFriendLink: async () => { ++people.creates; if (people.shareFailure) throw people.shareFailure; return people.link; },
      getFriendLink: () => { ++people.reads; },
      lookupPerson: async () => { if (people.lookupFailure) throw people.lookupFailure; return people.lookup; },
      sendFriendRequest: async () => { if (people.relationshipFailure) throw people.relationshipFailure; return people.request; },
      decideFriendRequest: async (...args) => { people.decisions.push(args); return people.request; }
    };
    export const isApiSessionCurrent = session => session === people.currentSession;
    export const usernameHint = '', usernamePattern = /.+/;`,
  '@/api-errors': 'export const describeApiError = async (failure, fallback) => failure?.problem ?? { message: fallback }, writeOutcomeUncertain = () => false;',
  '@/state': 'export const useSession = () => people.session, useData = () => ({people: []});',
  '@/theme': `export const themedStyles = () => () => ({}), useColors = () => ({}), spacing = {}, typography = {};`,
  '@/components/ui': `const container = ({ children }) => children ?? null;
    export const Button = ({ label, onPress }) => { people.buttons.set(label, onPress); return null; };
    export const ErrorState = ({ message, action }) => { people.error = { message, action }; return null; };
    export const KeyboardLayout = container, Screen = container, ScrollScreen = container;
    export const Header = () => null, IconButton = () => null,
      Notice = props => { people.notices.push(props); return null; },
      SearchField = () => null, SectionHeading = () => null, Segments = () => null,
      TextField = props => { people.field = props; return null; };`,
  '@/components/account-screen': 'export const AccountScreen = ({ children }) => children;',
  '@/components/done-button': 'export const exitScreen = () => {};',
  '@/components/gallery-art': 'export const Bulletin = () => null, GalleryBack = () => null, IdentityPoster = () => null;',
  '@/components/profile-avatar': 'export const ProfileAvatar = () => null;',
  '@/components/dialog': 'export const Dialog = () => null;',
  '@/components/safety-report-dialog': 'export const SafetyReportDialog = () => null;',
  '@/push-open': 'export const isNotificationId = () => false;',
};
for (const filename of ['use-focused-action-scope.ts', 'friends.tsx', encodeURIComponent('[token].tsx')]) {
  registerProvider(filename, bridges);
}
const { default: Friends } = await import('../app/friends.tsx');
const { default: FriendLink } = await import('../app/friend/[token].tsx');

function screen() {
  const link = Promise.withResolvers();
  globalThis.people = {
    navigation: { isFocused: () => true },
    router: { setParams: params => Object.assign(people.params, params) },
    session: { sessionId: 'session', user: { id: 'account', username: 'milo' } },
    currentSession: 'session',
    params: { view: 'add' },
    buttons: new Map(),
    creates: 0,
    reads: 0,
    decisions: [],
    shared: [],
    notices: [],
    keyboardDismissed: 0,
    link: link.promise,
  };
  return link.resolve;
}

test('Back closes lookup and suppresses a friend link that arrives later', async () => {
  const finish = screen();
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => { people.buttons.get('Share invite link')(); });
    assert.equal(people.creates, 1);
    await act(async () => { assert.equal(people.back(), true); });
    assert.equal(people.params.view, 'friends');
    await act(async () => finish({ url: 'https://example.test/f/private' }));
    assert.deepEqual(people.shared, []);
  } finally {
    await app.close();
  }
});

test('a changed session suppresses a pending share even before the screen rerenders', async () => {
  const finish = screen();
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => { people.buttons.get('Share invite link')(); });
    people.currentSession = 'next-session';
    await act(async () => finish({ url: 'https://example.test/f/private' }));
    assert.deepEqual(people.shared, []);
  } finally {
    await app.close();
  }
});

test('repeated taps while a current invite link is pending open one share sheet', async () => {
  const finish = screen();
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => {
      const share = people.buttons.get('Share invite link');
      share();
      share();
    });
    assert.equal(people.creates, 1);
    assert.equal(people.field.editable, true);
    const url = 'https://example.test/f/private';
    await act(async () => finish({ url }));
    assert.deepEqual(people.shared, [url]);
  } finally {
    await app.close();
  }
});

test('lookup corrections stay with the username while share failures stay with sharing', async () => {
  screen();
  people.lookup = undefined;
  people.shareFailure = { problem: { message: 'Sharing is unavailable.' } };
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => people.field.onChangeText('missing'));
    await act(async () => people.buttons.get('Find account')());
    assert.equal(people.field.error, 'No match. Check the exact username and try again.');
    await act(async () => people.buttons.get('Share invite link')());
    assert.equal(people.field.error, 'No match. Check the exact username and try again.');
    assert.ok(people.notices.some(notice => notice.message === 'Sharing is unavailable.'));
    assert.equal(people.keyboardDismissed, 0);
  } finally {
    await app.close();
  }
});

test('relationship failures stay beside the matched account', async () => {
  screen();
  people.lookup = { id: 'target', username: 'river', displayName: 'River', relationship: 'NONE' };
  people.relationshipFailure = { problem: { message: 'Couldn’t send the friend request.', status: 500 } };
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => people.field.onChangeText('river'));
    await act(async () => people.buttons.get('Find account')());
    await act(async () => people.buttons.get('Send friend request')());
    assert.equal(people.field.error, '');
    assert.ok(people.notices.some(notice => notice.message === 'Couldn’t send the friend request.'));
  } finally {
    await app.close();
  }
});

test('request decisions use the active recipient and discard a confirmation from a prior session', async () => {
  screen();
  people.params = { view: 'requests' };
  const sender = { id: 'sender', username: 'river', displayName: 'River' };
  people.request = { id: 'pending', sender, recipient: people.session.user };
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => { people.buttons.get('Decline')(); });
    const block = people.confirmation.find(action => action.text === 'Decline and block');
    people.currentSession = 'other-session';
    await act(async () => block.onPress());
    assert.deepEqual(people.decisions, []);
    people.currentSession = 'session';
    await act(async () => { people.buttons.get('Accept')(); });
    assert.deepEqual(people.decisions, [['pending', 'ACCEPT', 'session']]);
    assert.equal(people.params.view, 'friends');
  } finally {
    await app.close();
  }
});

test('a friend link retries profile loading without opening the invitation under a failed profile', async () => {
  screen();
  people.params = { token: 'private' };
  let retried = 0;
  people.session.sessionError = 'Could not load your profile.';
  people.session.reloadProfile = async () => { ++retried; };
  const app = await mountProvider(FriendLink, () => {});
  try {
    assert.equal(people.reads, 0);
    assert.match(people.error.message, /load your account/);
    await act(async () => { people.error.action.onPress(); });
    assert.equal(retried, 1);
  } finally {
    await app.close();
  }
});
