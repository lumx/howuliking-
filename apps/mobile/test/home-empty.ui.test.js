/* global home */

import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("react-native", () => ({ Text: ({ children }) => { home.text.push(children); return null; }, View: ({ children }) => children }));
jest.doMock("expo-router/react-navigation", () => ({ CommonActions: { setParams: params => ({ type: "SET_PARAMS", payload: { params } }) } }));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  return { useFocusEffect: effect => useEffect(effect, [effect]), useLocalSearchParams: () => home.params, useNavigation: () => home.navigation, useRouter: () => home.router };
});
jest.doMock("@/features/feed/feed-cards", () => {
  const { createElement, Fragment } = require("react");
  return { FeedList: props => { home.panes.set(props.view, props); if (props.suspended) return null; home.list = props; if (props.searchVisible && props.searchFilter) home.actions.set(props.searchFilter.label, props.searchFilter.onPress); return createElement(Fragment, null, props.header, props.afterSearch, props.emptyContent); } };
});
jest.doMock("@/features/feed/feed-filters", () => ({ FeedFilters: props => { home.filters = props; return null; } }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ Bulletin: ({title}) => { home.text.push(title); return null; }, IconSticker: () => null, Wordmark: () => null }));
jest.doMock("@/design-system/ui", () => {
  const container = ({children}) => children;
  const Button = ({ label, onPress }) => { home.actions.set(label, onPress); return null; };
  return {
    ActionRow: ({ label, onPress }) => { home.actions.set(label, onPress); return null; },
    GalleryIcon: () => null,
    Card: container, Screen: container, KeyboardLayout: container, Notice: props => { if (props.action) home.actions.set(props.action.label, props.action.onPress); return null; }, Segments: props => { home.segments = props; return null; }, Button, IconButton: Button, SearchToggleButton: ({ label, open, onPress }) => Button({ label: open ? 'Close search' : label, onPress }) };
});
jest.doMock("@/activity-read", () => ({ useActivityUnreadCount: () => home.unreadCount, useActivityRead: () => ({ beginInboxVisit: () => 'bell-visit' }) }));
jest.doMock("@/product-analytics", () => ({ useProductAnalytics: () => { home.actions.clear(); return { record() {} }; } }));
jest.doMock("@/round-upload", () => ({ useRoundUpload: () => home.upload, roundPhotoProgress: value => value }));
jest.doMock("@/features/photos/photo-progress-bar", () => ({ PhotoProgressBar: props => { home.progress = props; return null; } }));
jest.doMock("@/features/rounds/round-draft", () => ({ readRoundDraft: async () => home.draft }));
jest.doMock('@/api', () => ({ termsVersion: 2 }));
jest.doMock("@/state", () => {
  const { useState } = require("react");
  function useSession() {
      const [, setRevision] = useState(0);
      home.rerenderSession = () => setRevision(value => value + 1);
      return { user: { id: home.accountId, acceptedTermsVersion: home.terms }, sessionId: home.sessionId };
    }
  return { useSession };
});
jest.doMock("@/use-home-feed", () => {
  const { useState } = require("react");
  function useHomeFeed() {
      const [feed, setFeed] = useState(home.feed);
      home.updateFeed = setFeed;
      return feed;
    }
  return { useHomeFeed };
});
jest.doMock("@/use-directory", () => ({ useDirectory: (_kind, _search, enabled) => { home.readFriends = enabled; return home.friends; } }));
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens/semantic"), themedStyles: () => () => ({}), useColors: () => ({}), spacing: {}, typography: {}, radius: {} }));
jest.doMock("@/test-ids", () => ({ testIds: {home: {}} }));

const { default: Home } = require('../app/(tabs)/index.tsx');

async function screen({ view = 'active', terms = 2, feed, friends, draft, upload = {}, unreadCount = 0 } = {}) {
  globalThis.home = {
    params: { view }, terms,
    accountId: 'account',
    sessionId: 'session',
    unreadCount,
    draft,
    upload,
    feed: { ready: true, sections: [], search: '', ...feed },
    friends: { items: [], ...friends },
    actions: new Map(),
    panes: new Map(),
    text: [],
    links: [],
    navigation: { dispatch: action => Object.assign(home.params, action.payload.params) },
    router: { push: link => home.links.push(link) },
  };
  return mountProvider(Home, () => undefined);
}

test('the notification bell shows an accessible unread count and opens the inbox', async () => {
  await screen({ unreadCount: 123 });
  assert.ok(globalThis.home.text.includes('99+'));
  globalThis.home.actions.get('Notifications, 123 unread')();
  assert.deepEqual(globalThis.home.links, [{ pathname: '/activity', params: { inboxVisit: 'bell-visit' } }]);
});

test('empty voting shows how to get started once the friends list is confirmed empty', async () => {
  await screen();
  assert.equal(home.readFriends, true);
  assert.ok(home.text.includes('Add your first friend'));
  assert.ok(home.text.some(text => text.includes('Add a friend to exchange rounds.')));
  home.actions.get('Add friends')();
  assert.deepEqual(home.links, [{ pathname: '/friends', params: { view: 'add' } }]);
});

test('connections and unavailable friend data use neutral voting copy', async () => {
  for (const friends of [{ items: [{ id: 'friend' }] }, { loading: true }, { error: 'Offline' }]) {
    const app = await screen({ friends });
    try {
      assert.ok(home.text.includes('No open invitations'));
      assert.equal(home.actions.has('Add friends'), true);
    } finally { await app.close(); }
  }
});

test('empty My rounds can start a draft and still offers access to hidden rounds', async () => {
  await screen({ view: 'rounds' });
  assert.ok(home.text.includes('Start a round'));
  assert.equal(home.list.searchVisible, false);
  home.actions.get('Start a draft')();
  assert.deepEqual(home.links, ['/new-round']);
  await act(async () => home.actions.get('Include hidden rounds')());
  assert.equal(home.readFriends, false);
  assert.equal(home.list.emptyContent, undefined);
  assert.equal(home.list.searchVisible, true);
  assert.equal(home.list.emptyTitle, 'No hidden rounds');
  assert.equal(home.list.emptyAction.label, 'New round');
  await act(async () => home.actions.get('Filters applied')());
  await act(async () => home.filters.onApply({ ...home.filters.filters, status: 'OPEN' }));
  assert.equal(home.list.emptyTitle, 'No matching rounds');
  assert.equal(home.list.emptyAction.label, 'Clear filters');
});

test('My rounds hides the toolbar only when the default feed finishes empty', async () => {
  await screen({ view: 'rounds', feed: { ready: false } });
  function assertToolbar() {
    assert.equal(home.list.searchVisible, true);
    assert.equal(home.list.searchFilter.label, 'Filters');
    assert.equal(home.segments.value, 'rounds');
  }
  assertToolbar();
  await act(async () => home.updateFeed({ ready: true, sections: [{ data: [{ id: 'round' }] }], search: '' }));
  assertToolbar();
  await act(async () => home.updateFeed({ ready: true, sections: [], search: '' }));
  assert.equal(home.list.searchVisible, false);
});

test('To vote exposes search and filters while loading and can clear an empty filtered list', async () => {
  await screen({ feed: { ready: false } });
  assert.equal(home.list.searchVisible, true);
  await act(async () => home.actions.get('Filters')());
  assert.equal(home.filters.filters.status, 'OPEN');
  await act(async () => home.filters.onApply({ ...home.filters.filters, status: 'CLOSED', sort: 'OLDEST' }));
  await act(async () => home.updateFeed({ ready: true, sections: [], search: '' }));
  assert.equal(home.list.emptyTitle, 'No closed invitations');
  assert.equal(home.list.searchFilter.summary, 'Closed only · Oldest first');
  await act(async () => home.list.emptyAction.onPress());
  assert.equal(home.list.searchFilter.label, 'Filters');
});

test('switching Home sections preserves the selected filters for each list', async () => {
  await screen();
  assert.equal(home.list.searchVisible, false);
  await act(async () => home.actions.get('View closed invitations')());
  await act(async () => {
    home.segments.onChange('rounds');
    home.updateFeed({ ...home.feed });
  });
  assert.equal(home.params.view, 'rounds');
  assert.equal(home.list.view, 'rounds');
  assert.equal(home.list.searchFilter.summary, '');
  assert.equal(home.panes.get('active').suspended, true);
  await act(async () => {
    home.segments.onChange('active');
    home.updateFeed({ ...home.feed });
  });
  assert.equal(home.params.view, 'active');
  assert.equal(home.list.view, 'active');
  assert.equal(home.list.searchVisible, true);
  assert.equal(home.list.searchFilter.summary, 'Closed only');
  assert.equal(home.panes.get('rounds').suspended, true);
});

test('switching accounts resets local Home filters', async () => {
  await screen();
  assert.equal(home.list.searchVisible, false);
  await act(async () => home.actions.get('View closed invitations')());
  assert.equal(home.list.searchFilter.label, 'Filters applied');
  await act(async () => {
    home.accountId = 'other-account';
    home.sessionId = 'other-session';
    home.rerenderSession();
  });
  assert.equal(home.list.searchFilter.label, 'Filters');
});

test('populated, searching, and failed feeds skip onboarding', async () => {
  for (const feed of [{ sections: [{ data: [{ id: 'round' }] }] }, { search: 'outfit' }, { error: 'Offline' }, { ready: false }]) {
    const app = await screen({ view: 'rounds', feed });
    try {
      assert.equal(home.readFriends, false);
      assert.equal(home.list.emptyContent, undefined);
    } finally { await app.close(); }
  }
});

test('My rounds skips a blank draft checkpoint reserved for picker recovery', async () => {
  await screen({ view: 'rounds',
    draft: { title: '', questions: [], friendIds: [], groupIds: [], idempotencyKey: 'picker-recovery' } });
  assert.equal(home.actions.has('Continue draft'), false);
  assert.equal(home.actions.has('Start a draft'), true);
});

test('a cancelled photo picker with only the default question does not create a Home draft', async () => {
  await screen({ view: 'rounds', draft: { title: '', questions: [{ prompt: 'Overall' }],
    untouchedStarter: true, friendIds: [], groupIds: [] } });
  assert.equal(home.actions.has('Continue draft'), false);
  assert.equal(home.actions.has('Start a draft'), true);
});

test('My rounds lets a host resume a saved draft and check an uncertain send', async () => {
  for (const publishPending of [false, true]) {
    for (const populated of [false, true]) {
      const feed = { sections: populated ? [{ data: [{ id: 'round' }] }] : [] };
      const app = await screen({ view: 'rounds', feed, draft: { title: 'Pizza night', publishPending } });
      try {
        const label = publishPending ? 'Check delivery' : 'Continue draft';
        assert.equal(home.list.afterSearch?.props.label, populated ? label : undefined);
        assert.equal(home.actions.has('Start a draft'), false);
        assert.equal(home.actions.has('New round'), false);
        home.actions.get(label)();
        assert.deepEqual(home.links, ['/new-round']);
      } finally { await app.close(); }
    }
  }
});

test('My rounds shows measured transfer progress while a send is pending', async () => {
  await screen({ view: 'rounds', upload: { pending: true, progress: { percent: 42, message: 'Uploading photo…' } } });
  assert.equal(home.progress.percent, 42);
  assert.equal(home.actions.has('Start a draft'), false);
  home.actions.get('Open send status')();
  assert.deepEqual(home.links, ['/new-round']);
});

test('My rounds opens the confirmed round and clears its receipt', async () => {
  let cleared = 0;
  const app = await screen({ view: 'rounds', upload: { roundId: 'published', clearResult: () => { cleared++; } } });
  try {
    assert.equal(home.list.sentRoundId, 'published');
    assert.equal(cleared, 0);
    home.actions.get('View round')();
    assert.deepEqual(home.links, [{ pathname: '/round/[id]', params: { id: 'published' } }]);
    assert.equal(cleared, 1);
  } finally { await app.close(); }
});

test('empty home waits for current terms before checking for friends', async () => {
  const app = await screen({ terms: 1 });
  try {
    assert.equal(home.readFriends, false);
    assert.ok(!home.text.includes('Add your first friend'));
    home.terms = 2;
    await act(async () => home.rerenderSession());
    assert.equal(home.readFriends, true);
  } finally { await app.close(); }
});
