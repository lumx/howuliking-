import assert from 'node:assert/strict';

import { act, createElement, Fragment, useReducer } from 'react';
import { renderHook } from '@testing-library/react-native';
import { mountProvider } from './mount-provider';

jest.doMock("@/design-system/tokens", () => ({ themedStyles: () => () => ({}) }));
jest.doMock("@/client-policy", () => ({ ...jest.requireActual('@/client-policy'), searchDebounceMs: 0, staggeredPollMs: ms => ms }));
const appStateListeners = [];
const networkListeners = new Set();
jest.doMock('@howuliking/api-client', () => ({
  FetchError: class FetchError extends Error {},
  PeopleApi: class {
    pageFriends({ cursor }, { signal }) { return fixture.read(cursor, signal); }
    pageRequests({ cursor }, { signal }) { return fixture.read(cursor, signal); }
    searchPeople() { return fixture.read(); }
  },
  GroupsApi: class { getGroup({ id }) { return fixture.legacyGroup(id); } pageGroups({ cursor }) { return fixture.read(cursor); } },
  TemplatesApi: class { pageTemplates({ cursor }) { return fixture.read(cursor); } },
}));
jest.doMock('expo-network', () => ({ getNetworkStateAsync: async () => ({ isConnected: fixture.connected }), addNetworkStateListener: listener => {
  networkListeners.add(listener);
  return { remove: () => networkListeners.delete(listener) };
} }));
const { foregroundPush } = require('../src/foreground-notifications');
jest.doMock("react-native", () => ({
  Text: () => null, AppState: {
    currentState: 'active',
    addEventListener: (_event, listener) => {
      appStateListeners.push(listener);
      return { remove: () => { const index = appStateListeners.indexOf(listener); if (index >= 0) appStateListeners.splice(index, 1); } };
    },
  },
}));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  return { useFocusEffect: effect => useEffect(effect, [effect]) };
});
jest.doMock("@/api", () => ({ createApiConfiguration: () => ({}) }));
jest.doMock("@/state", () => ({ useDemoData: () => ({}), useSession: () => ({ sessionId: "session", user: { acceptedTermsVersion: fixture.terms }, acceptTerms: () => fixture.accept() }) }));
jest.doMock("@/api-errors", () => ({ accessDenialStatus: cause => cause.status, describeApiError: async cause => ({ message: cause.message, code: cause.code }) }));
jest.doMock("@/design-system/ui", () => ({ Button: props => { fixture.actions?.set(props.label, props.onPress); return null; },
  ActionFooter: ({children}) => children, Dialog: ({children, onClose}) => { fixture.cancel = onClose; return children; },
  ErrorState: props => { fixture.feedback.push({ type: 'screen', ...props }); return null; }, Notice: props => { fixture.feedback.push({ type: 'banner', ...props }); return null; } }));
const { PageControls, useDirectory } = require('../src/use-directory.tsx');

test('only the right placement renders a recovery action for each list failure', async () => {
  for (const [errorKind, location, type] of [
    ['initial', 'footer', 'screen'],
    ['refresh', 'header', 'banner'],
    ['more', 'footer', 'banner'],
  ]) {
    for (const placement of ['header', 'footer']) {
      const fixture = globalThis.fixture = { feedback: [] };
      const retry = () => {};
      const screen = await mountProvider(PageControls, () => {}, {
        placement, page: { error: 'Check your connection.', errorKind, retry },
      });
      try {
        assert.equal(fixture.feedback.length, placement === location ? 1 : 0);
        if (placement === location) {
          assert.equal(fixture.feedback[0].type, type);
          assert.deepEqual(fixture.feedback[0].action, { label: 'Retry', onPress: retry });
        }
      } finally { await screen.close(); }
    }
  }
});

test('only confirmed disconnection replaces the list failure and retry restores the rows', async () => {
  const { FetchError } = require('@howuliking/api-client');
  const fixture = globalThis.fixture = {
    connected: false, read: async () => { throw new FetchError('Connection failed.'); },
  };
  function Directory() {
    fixture.page = useDirectory('friends', '');
    return null;
  }
  const screen = await mountProvider(Directory, () => {});
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(fixture.page.error, 'You’re offline. Reconnect to load this list.');
    fixture.connected = true;
    await act(async () => fixture.page.retry());
    assert.equal(fixture.page.error, 'Connection failed.');
    fixture.read = async () => ({ items: [{ id: 'restored' }] });
    await act(async () => fixture.page.retry());
    assert.equal(fixture.page.error, undefined);
    assert.deepEqual(fixture.page.items, [{ id: 'restored' }]);
  } finally { await screen.close(); }
});

test('retry checks the failed cursor for pagination and the first page for refresh', async () => {
  const calls = [];
  let failed = false;
  const fixture = globalThis.fixture = {
    feedback: [],
    read: async cursor => {
      calls.push(cursor);
      if (failed) throw new Error('Offline.');
      return cursor ? { items: [{ id: 'later' }] } : { items: [{ id: 'first' }], nextCursor: 'next' };
    },
  };
  function Directory() {
    const page = useDirectory('friends', '');
    fixture.page = page;
    return createElement(Fragment, null,
      createElement(PageControls, { page, placement: 'header' }),
      createElement(PageControls, { page, placement: 'footer' }));
  }
  const screen = await mountProvider(Directory, () => {});
  try {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  assert.deepEqual(fixture.page.items.map(item => item.id), ['first']);
  failed = true;
  await act(async () => fixture.page.more());
  assert.equal(fixture.page.errorKind, 'more');
  assert.deepEqual(fixture.page.items.map(item => item.id), ['first']);
  failed = false;
  await act(async () => fixture.page.retry());
  assert.deepEqual(calls, [undefined, 'next', 'next']);
  assert.deepEqual(fixture.page.items.map(item => item.id), ['first', 'later']);
  failed = true;
  await act(async () => fixture.page.refresh());
  assert.equal(fixture.page.errorKind, 'refresh');
  assert.deepEqual(fixture.page.items.map(item => item.id), ['first', 'later']);
  failed = false;
  await act(async () => fixture.page.retry());
  assert.deepEqual(calls, [undefined, 'next', 'next', undefined, undefined]);
  assert.deepEqual(fixture.page.items.map(item => item.id), ['first']);
  } finally { await screen.close(); }
});

test('the template directory rebuilds visited pages before showing restored results', async () => {
  jest.useFakeTimers();
  const calls = [];
  let enabled = true;
  let revision = 'old';
  let denied = false;
  let continuation;
  const fixture = globalThis.fixture = {
    read: async cursor => {
      calls.push(cursor);
      if (denied) throw Object.assign(new Error('Access ended.'), { status: 403 });
      if (!cursor) return { items: [{ id: revision }], nextCursor: revision + '-cursor' };
      return continuation?.promise ?? { items: [{ id: cursor }] };
    },
  };
  function Directory() {
    fixture.page = useDirectory('templates', 'Film', enabled, undefined, { restorePageDepth: true });
    return null;
  }
  const tick = () => act(async () => { jest.advanceTimersByTime(0); });
  let view;
  try {
    view = await renderHook(Directory);
    await tick();
    await act(async () => fixture.page.more());
    assert.deepEqual(fixture.page.items.map(item => item.id), ['old', 'old-cursor']);

    enabled = false;
    await view.rerender();
    revision = 'fresh';
    continuation = Promise.withResolvers();
    enabled = true;
    await view.rerender();
    await tick();
    assert.deepEqual(calls, [undefined, 'old-cursor', undefined, 'fresh-cursor']);
    assert.equal(fixture.page.restoring, true);
    assert.deepEqual(fixture.page.items, []);

    await act(async () => continuation.resolve({ items: [{ id: 'fresh second' }] }));
    assert.deepEqual(fixture.page.items.map(item => item.id), ['fresh', 'fresh second']);

    enabled = false;
    await view.rerender();
    denied = true;
    enabled = true;
    await view.rerender();
    await tick();
    assert.deepEqual(fixture.page.items, []);
    assert.equal(fixture.page.error, 'Access ended.');

    enabled = false;
    await view.rerender();
    enabled = true;
    await view.rerender();
    await tick();
    assert.equal(fixture.page.loading, false);
    assert.equal(fixture.page.error, 'Access ended.');
    denied = false;
    await act(async () => fixture.page.retry());
    assert.deepEqual(calls.slice(4), [undefined, undefined]);
    assert.deepEqual(fixture.page.items.map(item => item.id), ['fresh']);
  } finally {
    await view?.unmount();
    jest.useRealTimers();
  }
});

test('an accepted request disappears while the sender stays on Requests without push', async () => {
  jest.useFakeTimers();
  let items = [{ id: 'outgoing' }];
  const fixture = globalThis.fixture = {
    feedback: [],
    read: async () => ({ items }),
  };
  function Directory() {
    fixture.page = useDirectory('requests', '');
    return null;
  }
  let screen;
  try {
    screen = await mountProvider(Directory, () => {});
    await act(async () => { jest.advanceTimersByTime(0); await Promise.resolve(); });
    assert.deepEqual(fixture.page.items, [{ id: 'outgoing' }]);
    items = [];
    await act(async () => { jest.advanceTimersByTime(15_000); await Promise.resolve(); });
    assert.deepEqual(fixture.page.items, []);
  } finally {
    await screen?.close();
    jest.useRealTimers();
  }
});

test('foreground push revalidates the visible pages using the new cursor chain', async () => {
  jest.useFakeTimers();
  const calls = [];
  let changed = false;
  const fixture = globalThis.fixture = { read: async cursor => {
    calls.push(cursor);
    return cursor ? { items: [{ id: cursor }] }
      : { items: [{ id: 'first' }], nextCursor: changed ? 'new-cursor' : 'old-cursor' };
  } };
  function Directory() {
    fixture.page = useDirectory('friends', '');
    return null;
  }
  let screen;
  try {
    screen = await mountProvider(Directory, () => {});
    await act(async () => { jest.advanceTimersByTime(0); });
    await act(async () => fixture.page.more());
    assert.deepEqual(fixture.page.items.map(i => i.id), ['first', 'old-cursor']);
    changed = true;
    const id = '1c6be6ea-dba9-46d4-b35b-844af5834ce6';
    await act(async () => {
      await foregroundPush.receive('session', { kind: 'FRIEND_ACCEPTED', dispatchId: id, activityId: id, entityId: id });
    });
    assert.deepEqual(calls, [undefined, 'old-cursor', undefined, 'new-cursor']);
    assert.deepEqual(fixture.page.items.map(i => i.id), ['first', 'new-cursor']);
  } finally {
    await screen?.close();
    jest.useRealTimers();
  }
});

test('resume supersedes an aborted read and an explicit refresh wins over an older snapshot', async () => {
  jest.useFakeTimers();
  const reads = [];
  const fixture = globalThis.fixture = { read: (_cursor, signal) => new Promise(resolve => reads.push({ signal, resolve })) };
  function Directory() {
    fixture.page = useDirectory('requests', '');
    return null;
  }
  let screen;
  try {
    screen = await mountProvider(Directory, () => {});
    await act(async () => { jest.advanceTimersByTime(0); });
    await act(async () => {
      appStateListeners.at(-1)('background');
      appStateListeners.at(-1)('active');
    });
    assert.equal(reads[0].signal.aborted, true);
    assert.equal(reads.length, 2);
    await act(async () => {
      void fixture.page.refresh();
      reads[2].resolve({ items: [] });
      reads[1].resolve({ items: [{ id: 'stale' }] });
      reads[0].resolve({ items: [{ id: 'older' }] });
    });
    assert.equal(reads[1].signal.aborted, true);
    assert.deepEqual(fixture.page.items, []);
  } finally {
    await screen?.close();
    jest.useRealTimers();
  }
});

test('offline polling pauses and reconnect replaces cached relationship state', async () => {
  jest.useFakeTimers();
  let reads = 0;
  const fixture = globalThis.fixture = {
    read: async () => ({ items: ++reads === 1 ? [{ id: 'pending' }] : [] }),
  };
  function Directory() {
    fixture.page = useDirectory('requests', '');
    return null;
  }
  let screen;
  try {
    screen = await mountProvider(Directory, () => {});
    await act(async () => { jest.advanceTimersByTime(0); });
    await act(async () => {
      for (const listener of networkListeners) listener({ isConnected: false });
      jest.advanceTimersByTime(45_000);
    });
    assert.equal(reads, 1);
    assert.deepEqual(fixture.page.items, [{ id: 'pending' }]);
    await act(async () => { for (const listener of networkListeners) listener({ isConnected: true }); });
    assert.equal(reads, 2);
    assert.deepEqual(fixture.page.items, []);
  } finally {
    await screen?.close();
    jest.useRealTimers();
  }
});

test('non-relationship directories do not poll while active', async () => {
  jest.useFakeTimers();
  const calls = [];
  const fixture = globalThis.fixture = {
    feedback: [],
    read: async () => { calls.push(calls.length + 1); return { items: [{ id: 'template' }] }; },
  };
  function Directory() {
    fixture.page = useDirectory('templates', '');
    return null;
  }
  let screen;
  try {
    screen = await mountProvider(Directory, () => {});
    await act(async () => { jest.advanceTimersByTime(0); await Promise.resolve(); });
    await act(async () => { jest.advanceTimersByTime(60_000); await Promise.resolve(); });
    assert.deepEqual(calls, [1]);
  } finally {
    await screen?.close();
    jest.useRealTimers();
  }
});

test('denial clears rows and suspends automatic reads until retry', async () => {
  jest.useFakeTimers();
  const read = jest.fn(async () => ({ items: [{ id: 'friend' }] }));
  globalThis.fixture = { read };
  let screen;
  try {
    screen = await mountProvider(Fragment, () => useDirectory('friends', ''));
    await act(async () => { jest.advanceTimersByTime(0); });
    read.mockRejectedValueOnce(Object.assign(new Error('Terms required'), { status: 403 }));
    await act(async () => { jest.advanceTimersByTime(15_000); });
    assert.deepEqual(screen.state.items, []);
    assert.equal(screen.state.error, 'Terms required');
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    assert.equal(read.mock.calls.length, 2);
    await act(async () => screen.state.retry());
    assert.deepEqual(screen.state.items, [{ id: 'friend' }]);
    await act(async () => { jest.advanceTimersByTime(15_000); });
    assert.equal(read.mock.calls.length, 4);
  } finally { await screen?.close(); jest.useRealTimers(); }
});

test('polls the first and visible pages and checks skipped rows on re-entry', async () => {
  jest.useFakeTimers();
  const calls = [];
  let changed = false;
  globalThis.fixture = { read: async cursor => {
    calls.push(cursor);
    if (!cursor) return { items: [{ id: 'a' }], nextCursor: 'second' };
    if (cursor === 'second') return { items: [{ id: changed ? 'updated' : 'b' }], nextCursor: 'third' };
    return { items: [{ id: 'c' }] };
  } };
  let screen;
  try {
    screen = await mountProvider(Fragment, () => useDirectory('groups', ''));
    await act(async () => { jest.advanceTimersByTime(0); });
    await act(async () => screen.state.more());
    await act(async () => screen.state.more());
    calls.length = 0;
    changed = true;
    const visible = id => screen.state.onViewableItemsChanged({ viewableItems: [{ item: { id } }] });
    await act(async () => { visible('c'); jest.advanceTimersByTime(15_000); });
    assert.deepEqual(calls, [undefined, 'third']);
    assert.deepEqual(screen.state.items.map(row => row.id), ['a', 'b', 'c']);
    await act(async () => visible('b'));
    assert.deepEqual(calls, [undefined, 'third', undefined, 'second']);
    assert.deepEqual(screen.state.items.map(row => row.id), ['a', 'updated', 'c']);
  } finally { await screen?.close(); jest.useRealTimers(); }
});

test('scrolling during a poll checks the newly visible page when the pending read finishes', async () => {
  jest.useFakeTimers();
  const last = Promise.withResolvers();
  let hold = false;
  const calls = [];
  globalThis.fixture = { read: async cursor => {
    calls.push(cursor);
    if (!cursor) return { items: [{ id: 'a' }], nextCursor: 'second' };
    if (cursor === 'second') return { items: [{ id: 'b' }], nextCursor: 'third' };
    return hold ? last.promise : { items: [{ id: 'c' }] };
  } };
  let screen;
  try {
    screen = await mountProvider(Fragment, () => useDirectory('friends', ''));
    await act(async () => { jest.advanceTimersByTime(0); });
    await act(async () => screen.state.more());
    await act(async () => screen.state.more());
    calls.length = 0;
    hold = true;
    await act(async () => { screen.state.setVisible(['c']); jest.advanceTimersByTime(15_000); });
    await act(async () => screen.state.setVisible(['b']));
    assert.deepEqual(calls, [undefined, 'third']);
    await act(async () => last.resolve({ items: [{ id: 'c' }] }));
    assert.deepEqual(calls, [undefined, 'third', undefined, 'second']);
    await act(async () => screen.state.setVisible(['c']));
    assert.equal(calls.length, 4);
  } finally { await screen?.close(); jest.useRealTimers(); }
});

test('terms denial offers consent instead of retry and reloads only after acceptance', async () => {
  jest.useFakeTimers();
  const read = jest.fn().mockRejectedValueOnce(Object.assign(new Error('Terms required'), {
    status: 403, code: 'TERMS_REQUIRED',
  })).mockResolvedValue({ items: [{ id: 'friend' }] });
  const fixture = globalThis.fixture = { read, terms: 1, feedback: [], actions: new Map() };
  function Directory() {
    const [, refresh] = useReducer(n => n + 1, 0);
    fixture.accept = () => { fixture.terms = 2; refresh(); };
    fixture.page = useDirectory('friends', '');
    return createElement(PageControls, { page: fixture.page });
  }
  const screen = await mountProvider(Directory, () => {});
  try {
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    assert.equal(fixture.page.termsRequired, true);
    assert.deepEqual(fixture.feedback, []);
    await act(async () => fixture.actions.get('Review terms')());
    await act(async () => fixture.cancel());
    assert.equal(read.mock.calls.length, 1);
    await act(async () => fixture.actions.get('Review terms')());
    const accept = fixture.accept;
    fixture.accept = () => Promise.reject(new Error('Couldn’t save your agreement.'));
    await act(async () => fixture.actions.get('Agree to the Terms of Use')());
    assert.equal(fixture.feedback.at(-1).message, 'Couldn’t save your agreement.');
    assert.equal(read.mock.calls.length, 1);
    fixture.accept = accept;
    await act(async () => fixture.actions.get('Agree to the Terms of Use')());
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    assert.deepEqual(fixture.page.items, [{ id: 'friend' }]);
    assert.equal(read.mock.calls.length, 2);
  } finally { await screen.close(); jest.useRealTimers(); }
});

test('a roster uses the first page summary, supports older servers and clears revoked members', async () => {
  jest.useFakeTimers();
  const group = { id: 'group', name: 'Crew', memberCount: 2 };
  const fixture = globalThis.fixture = {
    read: async cursor => cursor ? { items: [{ id: 'b' }] } : { group, items: [{ id: 'a' }], nextCursor: 'more' },
    legacyGroup: () => assert.fail('Unexpected full membership download'),
  };
  const view = await renderHook(() => useDirectory('friends', '', true, group.id, { membersOnly: true }));
  try {
    await act(async () => { jest.advanceTimersByTime(0); });
    assert.deepEqual(view.result.current.group, group);
    await act(async () => view.result.current.more());
    assert.deepEqual(view.result.current.items.map(row => row.id), ['a', 'b']);
    assert.deepEqual(view.result.current.group, group);
    fixture.read = async () => ({ items: [] });
    fixture.legacyGroup = async id => ({ id, name: 'Empty', memberIds: [] });
    await act(async () => view.result.current.refresh());
    assert.deepEqual(view.result.current.group, { id: 'group', name: 'Empty', memberCount: 0 });
    fixture.legacyGroup = async () => { throw Object.assign(new Error('Revoked'), { status: 403 }); };
    await act(async () => view.result.current.refresh());
    assert.equal(view.result.current.group, undefined);
    assert.equal(view.result.current.unavailable, true);
    assert.deepEqual(view.result.current.items, []);
  } finally { await view.unmount(); jest.useRealTimers(); }
});
