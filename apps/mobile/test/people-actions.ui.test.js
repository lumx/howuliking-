import assert from 'node:assert/strict';

import { act, createElement } from 'react';
import { render } from '@testing-library/react-native';
import { mountProvider } from './mount-provider';

jest.doMock("@/activity-read", () => ({ useMarkActivityAfterLoad: () => {} }));
jest.doMock("expo-router/react-navigation", () => ({ CommonActions: { setParams: params => ({ type: "SET_PARAMS", payload: { params } }) } }));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  return { useFocusEffect: effect => useEffect(effect, [effect]), useNavigation: () => people.navigation, useRouter: () => people.router, useLocalSearchParams: () => people.params, Redirect: () => null };
});
jest.doMock("react-native", () => {
  const { createElement, Fragment } = require("react");
  const container = ({ children }) => children ?? null;
  return { AccessibilityInfo: { announceForAccessibilityWithOptions() {} }, ActivityIndicator: () => null, Platform: { OS: 'android' }, Text: ({ children }) => { if (typeof children === 'string') people.text.push(children); return null; }, View: container, Pressable: container, SectionList: ({ sections, renderItem, ListHeaderComponent, ListFooterComponent }) =>
      createElement(Fragment, null, ListHeaderComponent,
        sections.flatMap(({ data }) => data.map(item => createElement(Fragment, { key: item.request?.id ?? item.person?.id }, renderItem({ item })))),
        ListFooterComponent), AppState: { get currentState() { return people.appState; }, addEventListener: (_event, callback) => {
      people.appStateListeners.add(callback);
      return { remove() { people.appStateListeners.delete(callback); } };
    } }, Keyboard: { dismiss() { ++people.keyboardDismissed; } }, BackHandler: { addEventListener: (_event, callback) => {
      people.back = callback;
      return { remove() { if (people.back === callback) people.back = undefined; } };
    } }, useWindowDimensions: () => ({ width: 400, fontScale: 1 }), Share: { share: ({ message }) => { people.shared.push(message); } } };
});
jest.doMock("expo-linking", () => ({ createURL: path => path }));
jest.doMock("@/use-directory", () => ({ PageControls: () => null, useDirectory: (kind, search, enabled) => ({
      items: kind === 'requests' && enabled && people.request ? [people.request]
        : kind === 'friends' && enabled ? (people.friends ?? [])
        : kind === 'people' && enabled ? (people.matches?.[search] ?? []) : [],
      refresh: async () => { ++people.refreshes; if (kind === 'people' && people.afterRefresh) people.matches = people.afterRefresh; },
      remove: () => { people.request = undefined; }
    }) }));
jest.doMock("@howuliking/api-client", () => ({ PeopleApi: class {
  constructor({ sessionId }) { this.sessionId = sessionId; }
  async createFriendLink() { ++people.creates; if (people.shareFailure) throw people.shareFailure; return people.link; }
  async getFriendLink() { ++people.reads; return people.linkPreview(); }
  async acceptFriendLink() { ++people.acceptances; return people.acceptLink(); }
  async sendFriendRequest() { if (people.relationshipFailure) throw people.relationshipFailure; return people.request; }
  async decideFriendRequest(input) { people.decisions.push([input, this.sessionId]); return people.request; }
} }));
jest.doMock("@/api", () => ({ createApiConfiguration: options => options, isApiSessionCurrent: session => session === people.currentSession }));
jest.doMock("@/api-errors", () => ({ describeApiError: async (failure, fallback) => failure?.problem ?? { message: fallback }, writeOutcomeUncertain: status => !status || status === 408 || status >= 500 }));
jest.doMock("@/state", () => ({ useSession: () => people.session, useDemoData: () => ({people: []}) }));
jest.doMock("@/design-system/tokens", () => ({ themedStyles: () => () => ({}), useColors: () => ({}), spacing: {}, listRowInsets: {}, typography: {} }));
jest.doMock("@/design-system/ui", () => {
  const container = ({ children }) => children ?? null;
  return {
    Dialog: ({ children, ...props }) => { people.confirmation = props; return children; },
    ActionFooter: container, Button: ({ label, accessibilityLabel, onPress }) => {
      people.buttons.set(label, onPress);
      people.buttonLabels.set(label, accessibilityLabel);
      return null;
    }, LoadingState: () => null, ErrorState: ({ message, action }) => { people.error = { message, action }; return null; }, ButtonRow: container, KeyboardLayout: container, Screen: container, ScrollScreen: container, Divider: () => { ++people.dividers; return null; }, Header: () => null, ScreenHeader: ({ actions }) => actions ?? null, SearchToggleButton: () => null, OptionsButton: ({ label, onPress, children }) => { people.buttons.set(label, onPress); return children; }, Notice: props => { people.notices.push(props); return null; }, FieldError: ({ message }) => { people.inline.push(message); return null; }, SearchEmpty: ({ message, onClear }) => { people.text.push(message); people.buttons.set('Clear search', onClear); return null; }, SearchField: props => { people.field = props; return null; }, SectionHeading: () => null, Segments: () => null };
});
jest.doMock("@/features/account/account-screen", () => ({ AccountScreen: ({ children }) => children }));
jest.doMock("@/features/navigation/done-button", () => ({ exitScreen: () => {} }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ IconSticker: () => null, Bulletin: () => null, GalleryBack: () => null, IdentityPoster: () => null }));
jest.doMock("@/features/profile/profile-avatar", () => ({ ProfileAvatar: () => null }));
jest.doMock("@/features/moderation/safety-report-dialog", () => ({ SafetyReportDialog: () => null }));
jest.doMock("@/push-open", () => ({ isNotificationId: id => id === 'pending' }));
const { default: Friends } = require('../app/friends.tsx');
const { default: FriendLink } = require('../app/friend/[token].tsx');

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
    acceptances: 0,
    appState: 'active',
    appStateListeners: new Set(),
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
  await mountProvider(Friends, () => {});
  await act(async () => people.buttons.get('Options for Sam, @sam')());
  assert.equal(people.confirmation.title, 'Sam');
  assert.ok(people.buttons.get('Remove friend'));
  assert.ok(people.buttons.get('Block'));
  assert.ok(people.buttons.get('Report'));
});

test('Back closes lookup and suppresses a friend link that arrives later', async () => {
  const finish = screen();
  await mountProvider(Friends, () => {});
  await act(async () => { people.buttons.get('Share invite link')(); });
  assert.equal(people.creates, 1);
  await act(async () => { assert.equal(people.back(), true); });
  assert.equal(people.params.view, 'friends');
  await act(async () => finish({ url: 'https://example.test/f/private' }));
  assert.deepEqual(people.shared, []);
});

test('a changed session suppresses a pending share even before the screen rerenders', async () => {
  const finish = screen();
  await mountProvider(Friends, () => {});
  await act(async () => { people.buttons.get('Share invite link')(); });
  people.currentSession = 'next-session';
  await act(async () => finish({ url: 'https://example.test/f/private' }));
  assert.deepEqual(people.shared, []);
});

test('repeated taps while a current invite link is pending open one share sheet', async () => {
  const finish = screen();
  await mountProvider(Friends, () => {});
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
});

test('no search results and share failures are shown independently', async () => {
  screen();
  people.shareFailure = { problem: { message: 'Sharing is unavailable.' } };
  await mountProvider(Friends, () => {});
  await act(async () => people.field.onChangeText('missing'));
  assert.ok(people.text.includes('No matching accounts.'));
  await act(async () => people.buttons.get('Share invite link')());
  assert.equal(people.field.value, 'missing');
  assert.ok(people.notices.some(({ message }) => message === 'Sharing is unavailable.'));
  assert.equal(people.keyboardDismissed, 0);
});

test('lookup puts a rule only between matching accounts', async () => {
  screen();
  people.matches = { sam: [
    { id: 'one', username: 'sams', displayName: 'Sam S', relationship: 'FRIENDS' },
    { id: 'two', username: 'samw', displayName: 'Sam W', relationship: 'NONE' },
  ] };
  await mountProvider(Friends, () => {});
  await act(async () => people.field.onChangeText('sam'));
  assert.equal(people.dividers, 2);
  assert.ok(people.buttons.has('Share invite link'));
});

test('an uncertain friend request reports the failure and refreshes its status', async () => {
  screen();
  people.matches = { riv: [{ id: 'target', username: 'river', displayName: 'River', relationship: 'NONE' }] };
  people.relationshipFailure = { problem: { message: 'Couldn’t send the friend request.', status: 500 } };
  await mountProvider(Friends, () => {});
  await act(async () => people.field.onChangeText('@riv'));
  assert.ok(people.text.includes('River'));
  await act(async () => people.buttons.get('Send request')());
  assert.equal(people.field.value, '@riv');
  assert.ok(people.notices.some(({ message }) => /couldn’t confirm the request/i.test(message)));
  assert.equal(people.refreshes, 1);
});

test('a refreshed lookup that confirms a sent request clears the uncertain message', async () => {
  screen();
  const match = { id: 'target', username: 'river', displayName: 'River', relationship: 'NONE' };
  people.matches = { riv: [match] };
  people.afterRefresh = { riv: [{ ...match, relationship: 'OUTGOING', pendingRequestId: 'pending' }] };
  people.relationshipFailure = { problem: { message: 'Offline.', status: 500 } };
  await mountProvider(Friends, () => {});
  await act(async () => people.field.onChangeText('riv'));
  await act(async () => people.buttons.get('Send request')());
  assert.equal(people.refreshes, 1);
  assert.ok(people.buttons.has('Request sent'));
  assert.equal(people.notices.some(({ message }) => /couldn’t confirm the request/i.test(message)), false);
});

test('request decisions use the active recipient and discard a confirmation from a prior session', async () => {
  screen();
  people.params = { view: 'requests' };
  const sender = { id: 'sender', username: 'river', displayName: 'River' };
  people.request = { id: 'pending', sender, recipient: people.session.user };
  await mountProvider(Friends, () => {});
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
  people.friends = [sender];
  await act(async () => { people.buttons.get('Accept')(); });
  assert.deepEqual(people.decisions, [[{ id: 'pending', friendDecision: { decision: 'ACCEPT' } }, 'session']]);
  assert.ok(people.text.includes('Added River to your friends.'));
  assert.ok(people.text.includes('River'));
  assert.equal(people.buttons.has('View friend'), false);
  assert.equal(people.params.view, 'friends');
});

test('a recently accepted friend disappears when the current directory drops that relationship', async () => {
  screen();
  people.params = { view: 'requests' };
  const sender = { id: 'sender', username: 'river', displayName: 'River' };
  people.request = { id: 'pending', sender, recipient: people.session.user };
  people.friends = [sender];
  const app = await render(createElement(Friends));
  try {
    await act(async () => people.buttons.get('Accept')());
    await app.rerender(createElement(Friends));
    assert.ok(people.buttons.has('Options for River, @river'));
    people.friends = [];
    people.buttons.clear();
    await app.rerender(createElement(Friends));
    assert.equal(people.buttons.has('Options for River, @river'), false);
  } finally { await app.unmount(); }
});

test('a targeted outgoing request stops showing the sent notice once it is no longer pending', async () => {
  screen();
  const recipient = { id: 'river', displayName: 'River', username: 'river', relationship: 'NONE' };
  people.matches = { riv: [recipient] };
  people.request = { id: 'pending', sender: people.session.user, recipient };
  const app = await render(createElement(Friends));
  try {
    await act(async () => people.field.onChangeText('riv'));
    await act(async () => people.buttons.get('Send request')());
    await app.rerender(createElement(Friends));
    assert.ok(people.text.includes('Friend request sent.'));
    people.request = undefined;
    people.text = [];
    await app.rerender(createElement(Friends));
    assert.equal(people.text.includes('Friend request sent.'), false);
    assert.ok(people.notices.some(({ message }) => message === 'This friend request is no longer pending.'));
  } finally { await app.unmount(); }
});

test('a cancel request control names its recipient', async () => {
  screen();
  people.params = { view: 'requests' };
  people.request = { id: 'pending', sender: people.session.user, recipient: { id: 'river', displayName: 'River', username: 'river' } };
  await mountProvider(Friends, () => {});
  assert.equal(people.buttonLabels.get('Cancel request'), 'Cancel friend request to River');
});

test('a friend link retries profile loading without opening the invitation under a failed profile', async () => {
  screen();
  people.params = { token: 'private' };
  let retried = 0;
  people.session.sessionError = 'Could not load your profile.';
  people.session.reloadProfile = async () => { ++retried; };
  await mountProvider(FriendLink, () => {});
  assert.equal(people.reads, 0);
  assert.match(people.error.message, /load your account/);
  await act(async () => { people.error.action.onPress(); });
  assert.equal(retried, 1);
});

const linkSender = { id: 'river', displayName: 'River', username: 'river' };

function setAppState(state) {
  people.appState = state;
  for (const listener of people.appStateListeners) listener(state);
}

test('reopening an accepted friend link shows the friendship and has no accept action', async () => {
  screen();
  people.params = { token: 'private' };
  people.linkPreview = () => ({ ...linkSender, accepted: true });
  await mountProvider(FriendLink, () => {});
  assert.ok(people.text.includes('Added River to your friends.'));
  assert.ok(people.buttons.has('View friends'));
  assert.equal(people.buttons.has('Accept friend request'), false);
});

test.each(['current', 'older'])('foreground refresh waits for acceptance with a %s server', async server => {
  screen();
  people.params = { token: 'private' };
  const acceptance = Promise.withResolvers();
  let accepted = false;
  people.linkPreview = () => server === 'current' ? { ...linkSender, accepted } : linkSender;
  people.acceptLink = () => acceptance.promise;
  await mountProvider(FriendLink, () => {});
  await act(async () => { void people.buttons.get('Accept friend request')(); });
  people.buttons.clear();
  await act(async () => setAppState('background'));
  await act(async () => setAppState('active'));
  assert.equal(people.buttons.has('Accept friend request'), false);
  accepted = true;
  await act(async () => acceptance.resolve(linkSender));
  assert.equal(people.reads, 2);
  assert.equal(people.acceptances, 1);
  assert.ok(people.text.includes('Added River to your friends.'));
  assert.ok(people.buttons.has('View friends'));
});

test('revocation on foreground refresh clears an accepted friend link', async () => {
  screen();
  people.params = { token: 'private' };
  people.linkPreview = () => ({ ...linkSender, accepted: true });
  await mountProvider(FriendLink, () => {});
  assert.ok(people.buttons.has('View friends'));
  people.buttons.clear();
  people.text = [];
  people.linkPreview = () => { throw { problem: { status: 404 } }; };
  await act(async () => setAppState('background'));
  await act(async () => setAppState('active'));
  assert.equal(people.error.message, 'This friend link is no longer available.');
  assert.equal(people.buttons.has('View friends'), false);
  assert.equal(people.text.includes(linkSender.displayName), false);
});
