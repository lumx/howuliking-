import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const scopeFile = new URL('../src/use-focused-action-scope.ts', import.meta.url).href;
const bridges = {
  '@/activity-read': 'export const useMarkActivityAfterLoad = () => {};',
  'expo-router/react-navigation': 'export const CommonActions = { setParams: params => ({ type: "SET_PARAMS", payload: { params } }) };',
  'expo-router': `import { useEffect } from ${JSON.stringify(import.meta.resolve('react'))};
    export const useFocusEffect = effect => useEffect(effect, [effect]);
    export const useNavigation = () => people.navigation;
    export const useRouter = () => people.router;
    export const useLocalSearchParams = () => people.params;
    export const Redirect = () => null;`,
  'react-native': `import { createElement, Fragment } from ${JSON.stringify(import.meta.resolve('react'))};
    const container = ({ children }) => children ?? null;
    export const AccessibilityInfo = { announceForAccessibilityWithOptions() {} }, ActivityIndicator = () => null,
      Platform = { OS: 'android' }, Text = ({ children }) => { if (typeof children === 'string') people.text.push(children); return null; },
      View = container,
      Pressable = container;
    export const SectionList = ({ sections, renderItem, ListHeaderComponent }) =>
      createElement(Fragment, null, ListHeaderComponent,
        sections.flatMap(({ data }) => data.map(item => createElement(Fragment, { key: item.request?.id ?? item.person?.id }, renderItem({ item })))));
    export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
    export const Keyboard = { dismiss() { ++people.keyboardDismissed; } };
    export const BackHandler = { addEventListener: (_event, callback) => {
      people.back = callback;
      return { remove() { if (people.back === callback) people.back = undefined; } };
    } };
    export const useWindowDimensions = () => ({ width: 400, fontScale: 1 });
    export const Share = { share: ({ message }) => { people.shared.push(message); } };`,
  'expo-linking': 'export const createURL = path => path;',
  '@/use-focused-action-scope': `export { useFocusedActionScope } from ${JSON.stringify(scopeFile)};`,
  '@/use-focused-reload': `export * from ${JSON.stringify(import.meta.resolve('../src/use-focused-reload.ts'))};`,
  '@/use-directory': `export const PageControls = () => null;
    export const useDirectory = (kind, search, enabled) => ({
      items: kind === 'requests' && enabled && people.request ? [people.request]
        : kind === 'friends' && enabled ? (people.friends ?? [])
        : kind === 'people' && enabled ? (people.matches?.[search] ?? []) : [],
      refresh: async () => { ++people.refreshes; if (kind === 'people' && people.afterRefresh) people.matches = people.afterRefresh; },
      remove: () => { people.request = undefined; }
    });`,
  '@/api': `export const api = {
      createFriendLink: async () => { ++people.creates; if (people.shareFailure) throw people.shareFailure; return people.link; },
      getFriendLink: () => { ++people.reads; },
      sendFriendRequest: async () => { if (people.relationshipFailure) throw people.relationshipFailure; return people.request; },
      decideFriendRequest: async (...args) => { people.decisions.push(args); return people.request; }
    };
    export const isApiSessionCurrent = session => session === people.currentSession;`,
  '@/api-errors': 'export const describeApiError = async (failure, fallback) => failure?.problem ?? { message: fallback }, writeOutcomeUncertain = status => !status || status === 408 || status >= 500;',
  '@/state': 'export const useSession = () => people.session, useData = () => ({people: []});',
  '@/theme': `export const themedStyles = () => () => ({}), useColors = () => ({}), spacing = {}, listRowInsets = {}, typography = {};`,
  '@/components/ui': `const container = ({ children }) => children ?? null;
    export const Button = ({ label, accessibilityLabel, onPress }) => {
      people.buttons.set(label, onPress);
      people.buttonLabels.set(label, accessibilityLabel);
      return null;
    };
    export const ErrorState = ({ message, action }) => { people.error = { message, action }; return null; };
    export const ButtonRow = container, KeyboardLayout = container, Screen = container, ScrollScreen = container;
    export const Divider = () => { ++people.dividers; return null; };
    export const Header = () => null, ScreenHeader = ({ actions }) => actions ?? null, SearchToggleButton = () => null,
      OptionsButton = ({ label, onPress, children }) => { people.buttons.set(label, onPress); return children; },
      Notice = props => { people.notices.push(props); return null; },
      FieldError = ({ message }) => { people.inline.push(message); return null; },
      SearchEmpty = ({ message, onClear }) => { people.text.push(message); people.buttons.set('Clear search', onClear); return null; },
      SearchField = props => { people.field = props; return null; }, SectionHeading = () => null, Segments = () => null;`,
  '@/components/account-screen': 'export const AccountScreen = ({ children }) => children;',
  '@/components/done-button': 'export const exitScreen = () => {};',
  '@/components/gallery-art': 'export const IconSticker = () => null, Bulletin = () => null, GalleryBack = () => null, IdentityPoster = () => null;',
  '@/components/profile-avatar': 'export const ProfileAvatar = () => null;',
  '@/components/dialog': 'export const Dialog = ({ children, ...props }) => { people.confirmation = props; return children; };',
  '@/components/safety-report-dialog': 'export const SafetyReportDialog = () => null;',
  '@/push-open': 'export const isNotificationId = () => false;',
  '@/auth-return': `export * from ${JSON.stringify(import.meta.resolve('../src/auth-return.ts'))};`,
};
for (const filename of ['use-focused-action-scope.ts', 'friends.tsx', encodeURIComponent('[token].tsx')]) {
  registerProvider(filename, bridges);
}
const { default: Friends } = await import('../app/friends.tsx');
const { default: FriendLink } = await import('../app/friend/[token].tsx');

function screen() {
  const link = Promise.withResolvers();
  globalThis.people = {
    navigation: { isFocused: () => true, dispatch: action => Object.assign(people.params, action.payload.params) },
    router: {},
    session: { sessionId: 'session', user: { id: 'account', username: 'milo' } },
    currentSession: 'session',
    params: { view: 'add' },
    buttons: new Map(),
    buttonLabels: new Map(),
    creates: 0,
    reads: 0,
    refreshes: 0,
    decisions: [],
    shared: [],
    notices: [],
    inline: [],
    text: [],
    keyboardDismissed: 0,
    dividers: 0,
    link: link.promise,
  };
  return link.resolve;
}

test('the friend row opens its actions from the shared options control', async () => {
  screen();
  people.params.view = 'friends';
  people.friends = [{ id: 'friend', displayName: 'Sam', username: 'sam' }];
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => people.buttons.get('Options for Sam')());
    assert.equal(people.confirmation.title, 'Sam');
    assert.ok(people.buttons.get('Remove friend'));
    assert.ok(people.buttons.get('Block'));
    assert.ok(people.buttons.get('Report'));
  } finally { await app.close(); }
});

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

test('no search results and share failures are shown independently', async () => {
  screen();
  people.shareFailure = { problem: { message: 'Sharing is unavailable.' } };
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => people.field.onChangeText('missing'));
    assert.ok(people.text.includes('No matching accounts.'));
    await act(async () => people.buttons.get('Share invite link')());
    assert.equal(people.field.value, 'missing');
    assert.ok(people.notices.some(({ message }) => message === 'Sharing is unavailable.'));
    assert.equal(people.keyboardDismissed, 0);
  } finally {
    await app.close();
  }
});

test('lookup puts a rule only between matching accounts', async () => {
  screen();
  people.matches = { sam: [
    { id: 'one', username: 'sams', displayName: 'Sam S', relationship: 'FRIENDS' },
    { id: 'two', username: 'samw', displayName: 'Sam W', relationship: 'NONE' },
  ] };
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => people.field.onChangeText('sam'));
    assert.equal(people.dividers, 1);
    assert.ok(people.buttons.has('Share invite link'));
  } finally { await app.close(); }
});

test('an uncertain friend request reports the failure and refreshes its status', async () => {
  screen();
  people.matches = { riv: [{ id: 'target', username: 'river', displayName: 'River', relationship: 'NONE' }] };
  people.relationshipFailure = { problem: { message: 'Couldn’t send the friend request.', status: 500 } };
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => people.field.onChangeText('@riv'));
    assert.ok(people.text.includes('River'));
    await act(async () => people.buttons.get('Send request')());
    assert.equal(people.field.value, '@riv');
    assert.ok(people.notices.some(({ message }) => /couldn’t confirm the request/i.test(message)));
    assert.equal(people.refreshes, 1);
  } finally {
    await app.close();
  }
});

test('a refreshed lookup that confirms a sent request clears the uncertain message', async () => {
  screen();
  const match = { id: 'target', username: 'river', displayName: 'River', relationship: 'NONE' };
  people.matches = { riv: [match] };
  people.afterRefresh = { riv: [{ ...match, relationship: 'OUTGOING', pendingRequestId: 'pending' }] };
  people.relationshipFailure = { problem: { message: 'Offline.', status: 500 } };
  const app = await mountProvider(Friends, () => {});
  try {
    await act(async () => people.field.onChangeText('riv'));
    await act(async () => people.buttons.get('Send request')());
    assert.equal(people.refreshes, 1);
    assert.ok(people.buttons.has('Request sent'));
    assert.equal(people.notices.some(({ message }) => /couldn’t confirm the request/i.test(message)), false);
  } finally { await app.close(); }
});

test('request decisions use the active recipient and discard a confirmation from a prior session', async () => {
  screen();
  people.params = { view: 'requests' };
  const sender = { id: 'sender', username: 'river', displayName: 'River' };
  people.request = { id: 'pending', sender, recipient: people.session.user };
  const app = await mountProvider(Friends, () => {});
  try {
    assert.equal(people.buttonLabels.get('Accept'), 'Accept friend request from River');
    assert.equal(people.buttonLabels.get('Decline'), 'Decline friend request from River');
    await act(async () => { people.buttons.get('Decline')(); });
    assert.equal(people.confirmation.title, 'Decline friend request?');
    await act(async () => people.confirmation.onClose());
    assert.deepEqual(people.decisions, []);
    await act(async () => { people.buttons.get('Decline')(); });
    const block = people.buttons.get('Decline and block');
    people.currentSession = 'other-session';
    await act(async () => block());
    assert.deepEqual(people.decisions, []);
    people.currentSession = 'session';
    await act(async () => { people.buttons.get('Accept')(); });
    assert.deepEqual(people.decisions, [['pending', 'ACCEPT', 'session']]);
    assert.ok(people.text.includes('Added River to your friends.'));
    assert.ok(people.text.includes('River'));
    assert.equal(people.buttons.has('View friend'), false);
    assert.equal(people.params.view, 'friends');
  } finally {
    await app.close();
  }
});

test('a cancel request control names its recipient', async () => {
  screen();
  people.params = { view: 'requests' };
  people.request = { id: 'pending', sender: people.session.user, recipient: { id: 'river', displayName: 'River', username: 'river' } };
  const app = await mountProvider(Friends, () => {});
  try {
    assert.equal(people.buttonLabels.get('Cancel request'), 'Cancel friend request to River');
  } finally { await app.close(); }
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
