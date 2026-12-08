/* global home */

import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
registerProvider('/(tabs)/index.tsx', {
  'react-native': 'export const Text = ({ children }) => { home.text.push(children); return null; }; export const View = ({ children }) => children;',
  'expo-router/react-navigation': 'export const CommonActions = { setParams: params => ({ type: "SET_PARAMS", payload: { params } }) };',
  'expo-router': `import { useEffect } from ${react};
    export const useFocusEffect = effect => useEffect(effect, [effect]);
    export const useLocalSearchParams = () => home.params, useNavigation = () => home.navigation, useRouter = () => home.router;`,
  '@/components/feed-cards': `import { createElement, Fragment } from ${react};
    export const FeedList = props => { home.panes.set(props.view, props); if (props.suspended) return null; home.list = props; if (props.searchVisible && props.searchFilter) home.actions.set(props.searchFilter.label, props.searchFilter.onPress); return createElement(Fragment, null, props.header, props.afterSearch, props.emptyContent); };`,
  '@/components/action-row': 'export const ActionRow = ({ label, onPress }) => { home.actions.set(label, onPress); return null; };',
  '@/components/feed-filters': `export const defaultRoundFilters = { includeHidden: false }, feedViews = { active: 'To vote', rounds: 'My rounds' };
    export const roundFilterSummary = filters => filters.includeHidden ? 'Includes hidden' : '';
    export const FeedFilters = props => { home.filters = props; return null; };`,
  '@/components/gallery-art': 'export const Bulletin = ({title}) => { home.text.push(title); return null; }, IconSticker = () => null, Wordmark = () => null;',
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/ui': `const container = ({children}) => children;
    export const Card = container, Screen = container, KeyboardLayout = container, Notice = props => { if (props.action) home.actions.set(props.action.label, props.action.onPress); return null; }, Segments = props => { home.segments = props; return null; };
    export const Button = ({ label, onPress }) => { home.actions.set(label, onPress); return null; };
    export const IconButton = Button;
    export const SearchToggleButton = ({ label, open, onPress }) => Button({ label: open ? 'Close search' : label, onPress });`,
  '@/activity-read': `export const useActivityUnreadCount = () => home.unreadCount;
    export const useActivityRead = () => ({ beginInboxVisit: () => 'bell-visit' });`,
  '@/product-analytics': 'export const useProductAnalytics = () => { home.actions.clear(); return { record() {} }; };',
  '@/round-upload': 'export const useRoundUpload = () => home.upload, roundPhotoProgress = value => value;',
  '@/components/photo-progress-bar': 'export const PhotoProgressBar = props => { home.progress = props; return null; };',
  '@/round-draft': 'export const readRoundDraft = async () => home.draft;',
  '@/state': `import { useState } from ${react};
    export function useSession() {
      const [, setRevision] = useState(0);
      home.rerenderSession = () => setRevision(value => value + 1);
      return { user: { id: home.accountId }, sessionId: home.sessionId };
    }`,
  '@/use-home-feed': `import { useState } from ${react};
    export function useHomeFeed() {
      const [feed, setFeed] = useState(home.feed);
      home.updateFeed = setFeed;
      return feed;
    }`,
  '@/use-directory': 'export const useDirectory = (_kind, _search, enabled) => { home.readFriends = enabled; return home.friends; };',
  '@/theme': 'export const themedStyles = () => () => ({}), useColors = () => ({}), spacing = {}, typography = {}, radius = {};',
  '@/test-ids': 'export const testIds = {home: {}};',
});

const { default: Home } = await import('../app/(tabs)/index.tsx');

async function screen({ view = 'active', feed, friends, draft, upload = {}, unreadCount = 0 } = {}) {
  globalThis.home = {
    params: { view },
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
  const app = await screen({ unreadCount: 123 });
  try {
    assert.ok(globalThis.home.text.includes('99+'));
    globalThis.home.actions.get('Notifications, 123 unread')();
    assert.deepEqual(globalThis.home.links, [{ pathname: '/activity', params: { inboxVisit: 'bell-visit' } }]);
  } finally { await app.close(); }
});

test('empty voting shows how to get started once the friends list is confirmed empty', async () => {
  const app = await screen();
  try {
    assert.equal(home.readFriends, true);
    assert.ok(home.text.includes('Add your first friend'));
    assert.ok(home.text.some(text => text.includes('How was the pizza?')));
    home.actions.get('Add friends')();
    assert.deepEqual(home.links, [{ pathname: '/friends', params: { view: 'add' } }]);
  } finally { await app.close(); }
});

test('connections and unavailable friend data use neutral voting copy', async () => {
  for (const friends of [{ items: [{ id: 'friend' }] }, { loading: true }, { error: 'Offline' }]) {
    const app = await screen({ friends });
    try {
      assert.ok(home.text.includes('Nothing to vote on yet'));
      assert.equal(home.actions.has('Add friends'), true);
    } finally { await app.close(); }
  }
});

test('empty My rounds can start a draft and still offers access to hidden rounds', async () => {
  const app = await screen({ view: 'rounds' });
  try {
    assert.ok(home.text.includes('Make a round to get feedback'));
    assert.equal(home.list.searchVisible, true);
    home.actions.get('Start a draft')();
    assert.deepEqual(home.links, ['/new-round']);
    await act(async () => home.actions.get('Filters')());
    await act(async () => home.filters.onApply({ includeHidden: true }));
    assert.equal(home.readFriends, false);
    assert.equal(home.list.emptyContent, undefined);
    assert.equal(home.list.searchVisible, true);
    assert.equal(home.list.emptyAction.label, 'Clear filters');
  } finally { await app.close(); }
});

test('My rounds keeps search and filters together as the feed loads, fills, and becomes empty', async () => {
  const app = await screen({ view: 'rounds', feed: { ready: false } });
  try {
    function assertToolbar() {
      assert.equal(home.list.searchVisible, true);
      assert.equal(home.list.searchFilter.label, 'Filters');
      assert.equal(home.segments.value, 'rounds');
    }
    assertToolbar();
    await act(async () => home.updateFeed({ ready: true, sections: [{ data: [{ id: 'round' }] }], search: '' }));
    assertToolbar();
    await act(async () => home.updateFeed({ ready: true, sections: [], search: '' }));
    assertToolbar();
  } finally { await app.close(); }
});

test('To vote keeps search available before results arrive and opens the search field on tap', async () => {
  const app = await screen({ feed: { ready: false } });
  try {
    assert.equal(home.list.searchVisible, false);
    await act(async () => home.actions.get('Search rounds')());
    assert.equal(home.list.searchVisible, true);
    assert.equal(home.list.focusSearch, true);
    await act(async () => home.updateFeed({ ready: true, sections: [], search: '', setSearch() {} }));
    await act(async () => home.actions.get('Close search')());
    assert.equal(home.list.searchVisible, false);
  } finally { await app.close(); }
});

test('switching Home sections updates the mounted screen’s params', async () => {
  const app = await screen();
  try {
    await act(async () => home.actions.get('Search rounds')());
    await act(async () => {
      home.segments.onChange('rounds');
      home.updateFeed({ ...home.feed });
    });
    assert.equal(home.params.view, 'rounds');
    assert.equal(home.list.view, 'rounds');
    assert.equal(home.panes.get('active').suspended, true);
    await act(async () => {
      home.segments.onChange('active');
      home.updateFeed({ ...home.feed });
    });
    assert.equal(home.params.view, 'active');
    assert.equal(home.list.view, 'active');
    assert.equal(home.list.searchVisible, true);
    assert.equal(home.list.focusSearch, false);
    assert.equal(home.panes.get('rounds').suspended, true);
  } finally { await app.close(); }
});

test('switching accounts resets local Home search controls', async () => {
  const app = await screen();
  try {
    await act(async () => home.actions.get('Search rounds')());
    assert.equal(home.list.searchVisible, true);
    await act(async () => {
      home.accountId = 'other-account';
      home.sessionId = 'other-session';
      home.rerenderSession();
    });
    assert.equal(home.list.searchVisible, false);
  } finally { await app.close(); }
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
  const app = await screen({ view: 'rounds',
    draft: { title: '', questions: [], friendIds: [], groupIds: [], idempotencyKey: 'picker-recovery' } });
  try {
    assert.equal(home.actions.has('Continue draft'), false);
    assert.equal(home.actions.has('Start a draft'), true);
  } finally { await app.close(); }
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
  const app = await screen({ view: 'rounds', upload: { pending: true, progress: { percent: 42, message: 'Uploading photo…' } } });
  try {
    assert.equal(home.progress.percent, 42);
    assert.equal(home.actions.has('Start a draft'), false);
    home.actions.get('Open send status')();
    assert.deepEqual(home.links, ['/new-round']);
  } finally { await app.close(); }
});
