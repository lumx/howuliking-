import assert from 'node:assert/strict';

import { act, createElement, Fragment } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("@/client-policy", () => ({ ...jest.requireActual('@/client-policy'), searchDebounceMs: 0, staggeredPollMs: ms => ms }));
const appStateListeners = [];
const networkListeners = new Set();
jest.doMock('@howuliking/api-client', () => ({ FetchError: class FetchError extends Error {} }));
jest.doMock('expo-network', () => ({ getNetworkStateAsync: async () => ({ isConnected: fixture.connected }), addNetworkStateListener: listener => {
  networkListeners.add(listener);
  return { remove: () => networkListeners.delete(listener) };
} }));
const { foregroundPush } = require('../src/foreground-notifications');
jest.doMock("react-native", () => ({
  AppState: {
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
jest.doMock("@/api", () => ({ api: { clients: () => ({
  people: {
    pageFriends: (params, { signal }) => fixture.read(params.cursor, signal),
    pageRequests: (params, { signal }) => fixture.read(params.cursor, signal),
    searchPeople: () => fixture.read(),
  },
  groups: { pageGroups: params => fixture.read(params.cursor) },
  templates: { pageTemplates: params => fixture.read(params.cursor) },
}) } }));
jest.doMock("@/state", () => ({ useData: () => ({}), useSession: () => ({ sessionId: fixture.sessionId ?? "session" }) }));
jest.doMock("@/api-errors", () => ({ accessDenialStatus: cause => cause.status, describeApiError: async cause => ({ message: cause.message }) }));
jest.doMock("@/design-system/ui", () => ({ Button: () => null, ErrorState: props => { fixture.feedback.push({ type: 'screen', ...props }); return null; }, Notice: props => { fixture.feedback.push({ type: 'banner', ...props }); return null; } }));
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

test('denial removes previously loaded rows and retries from the beginning', async () => {
  const calls = [];
  const fixture = globalThis.fixture = { read(cursor) {
    calls.push(cursor);
    if (cursor) throw Object.assign(new Error('Revoked'), { status: 403 });
    return { items: [{ id: 'private' }], nextCursor: 'second' };
  } };
  const screen = await mountProvider(() => { fixture.page = useDirectory('friends', ''); return null; }, () => {});
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    await act(async () => fixture.page.more());
    assert.deepEqual(fixture.page.items, []);
    assert.equal(fixture.page.errorKind, 'initial');
    await act(async () => fixture.page.retry());
    assert.deepEqual(calls, [undefined, 'second', undefined]);
  } finally { await screen.close(); }
});

test('changing accounts cancels an outstanding directory read and ignores its late result', async () => {
  const late = Promise.withResolvers();
  let signal;
  const fixture = globalThis.fixture = { sessionId: 'old', read(_, request) {
    if (fixture.sessionId === 'old') { signal = request; return late.promise; }
    return { items: [{ id: 'new' }] };
  } };
  const { renderHook } = require('@testing-library/react-native');
  const screen = await renderHook(() => useDirectory('friends', ''));
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    fixture.sessionId = 'new';
    await screen.rerender();
    assert.ok(signal.aborted);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    await act(async () => late.resolve({ items: [{ id: 'old' }] }));
    assert.deepEqual(screen.result.current.items, [{ id: 'new' }]);
  } finally { await screen.unmount(); }
});

test('focused readers share one request and the last reader releases it on account change', async () => {
  const { DirectoryProvider } = require('../src/directory-query');
  const { render } = require('@testing-library/react-native');
  const requests = [];
  globalThis.fixture = { read: (_, signal) => new Promise(resolve => requests.push({ signal, resolve })) };
  const rows = {};
  function Reader({ id }) {
    rows[id] = useDirectory('friends', '').items;
    return null;
  }
  const screen = (account, both) => createElement(DirectoryProvider, { key: account },
    both && createElement(Reader, { id: 'first' }), createElement(Reader, { id: 'second' }));
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
  const view = await render(screen('one', true));
  await settle();
  assert.equal(requests.length, 1);
  assert.equal(appStateListeners.length, 1);
  assert.equal(networkListeners.size, 1);
  await view.rerender(screen('one', false));
  assert.equal(requests[0].signal.aborted, false);
  await act(async () => requests[0].resolve({ items: [{ id: 'old' }] }));
  assert.deepEqual(rows.second, [{ id: 'old' }]);
  await view.rerender(screen('two', false));
  assert.deepEqual(rows.second, []);
  await settle();
  assert.equal(requests.length, 2);
  await view.unmount();
  assert.equal(requests[1].signal.aborted, true);
  assert.equal(appStateListeners.length, 0);
  assert.equal(networkListeners.size, 0);
});

test('one live poll survives its first reader leaving and stops after the last', () => {
  jest.useFakeTimers();
  const { createDirectorySync } = require('../src/directory-sync');
  const observe = createDirectorySync();
  const first = { read: jest.fn(), pause: jest.fn() };
  const last = { read: jest.fn(), pause: jest.fn() };
  const leaveFirst = observe('friends', 'session', first);
  const leaveLast = observe('friends', 'session', last);
  try {
    assert.equal(jest.getTimerCount(), 1);
    jest.advanceTimersByTime(15_000);
    assert.equal(first.read.mock.calls.length + last.read.mock.calls.length, 1);
    leaveFirst();
    jest.advanceTimersByTime(15_000);
    assert.equal(last.read.mock.calls.length, 1);
    leaveLast();
    assert.equal(jest.getTimerCount(), 0);
    assert.equal(networkListeners.size, 0);
    assert.equal(appStateListeners.length, 0);
  } finally {
    jest.useRealTimers();
  }
});
