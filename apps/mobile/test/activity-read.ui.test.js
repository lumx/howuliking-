import assert from 'node:assert/strict';

import { act, createElement, useState } from 'react';
import { mountProvider } from './mount-provider';

class ResponseError extends Error {
  constructor(status, retryAfterSeconds) {
    super();
    this.response = { status };
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const fixture = { ResponseError };
jest.doMock("react-native", () => ({ AppState: fixture.appState }));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  function useFocusEffect(start) {
      const focused = fixture.focused;
      useEffect(() => focused ? start() : undefined, [focused, start]);
    }
  return { useFocusEffect };
});
jest.doMock("expo-network", () => ({ addNetworkStateListener: () => ({ remove() {} }) }));
jest.doMock("expo-crypto", () => ({ randomUUID: () => String(++fixture.visit) }));
jest.doMock("@howuliking/api-client", () => ({
  ResponseError: fixture.ResponseError,
  ActivityApi: class {
    constructor({ sessionId }) { this.session = sessionId; }
    markActivityRead({ id }) { return fixture.read(id); }
    getActivityUnreadCount(_query, { signal }) { return fixture.count(this.session, signal); }
  },
}));
jest.doMock("@/api", () => ({ createApiConfiguration: config => config, isApiSessionCurrent: () => true }));
jest.doMock("@/api-errors", () => ({ describeApiError: async error => ({ status: error.status, retryAfterSeconds: error.retryAfterSeconds }), writeOutcomeUncertain: jest.requireActual("../src/client-policy.ts").writeOutcomeUncertain }));
jest.doMock("@/state", () => ({ useSession: () => ({ sessionId: fixture.session, user: { username: "local" }, demoMode: false }) }));
jest.doMock("@/foreground-notifications", () => ({ foregroundPush: { subscribe(_session, callback) {
    fixture.push = callback;
    return () => { fixture.push = undefined; };
  } } }));

const appStateListeners = new Set();
fixture.appState = { currentState: 'active', addEventListener(_name, listener) {
  appStateListeners.add(listener);
  return { remove() { appStateListeners.delete(listener); } };
} };
const { ActivityReadProvider, useActivityRead, useActivityUnreadCount } = require('../src/activity-read.tsx');

async function openActivity(read, count) {
  fixture.read = read;
  fixture.count = count;
  fixture.appState.currentState = 'active';
  fixture.visit = 0;
  fixture.session = 'session';
  jest.spyOn(Math, 'random').mockImplementation(() => 0.5);
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: 0 });
  function Session({ children }) {
    const [session, switchSession] = useState('session');
    const [focused, setFocused] = useState(true);
    fixture.session = session;
    fixture.switchSession = switchSession;
    fixture.focused = focused;
    fixture.setFocused = setFocused;
    return createElement(ActivityReadProvider, null, children);
  }
  function useBadgeControls() {
    return { ...useActivityRead(), count: useActivityUnreadCount() };
  }
  const app = await mountProvider(Session, count ? useBadgeControls : useActivityRead);

  return {
    get state() { return app.state; },
    mark: (...ids) => act(async () => ids.forEach(id => app.state.markRead(id))),
    advance: elapsed => act(async () => jest.advanceTimersByTime(elapsed)),
    push: () => act(async () => fixture.push()),
    focus: focused => act(async () => fixture.setFocused(focused)),
    appState: state => act(async () => {
      fixture.appState.currentState = state;
      for (const listener of appStateListeners) listener(state);
    }),
  };
}

test('an individual read is deduplicated and retries independently of the next row', async () => {
  const calls = [];
  const app = await openActivity(async id => {
    calls.push(id);
    if (calls.length === 1) throw { status: 500 };
  });
  await app.mark('first', 'first', 'second');
  assert.deepEqual(calls, ['first', 'second']);
  assert.deepEqual(app.state.readStatuses, { first: 'pending' });
  assert.equal(app.state.revision, 1);
  await app.advance(1_000);
  assert.deepEqual(calls, ['first', 'second', 'first']);
  assert.deepEqual(app.state.readStatuses, {});
  assert.equal(app.state.revision, 2);
});

test('an individual read exposes a manual retry after repeated transport failure', async () => {
  let attempts = 0;
  const app = await openActivity(async () => {
    if (++attempts < 4) throw new TypeError('Connection lost');
  });
  await app.mark('first');
  await app.advance(1_000);
  await app.advance(2_000);
  assert.equal(attempts, 3);
  assert.deepEqual(app.state.readStatuses, { first: 'failed' });
  await app.mark('first');
  assert.equal(attempts, 4);
  assert.deepEqual(app.state.readStatuses, {});
  assert.equal(app.state.revision, 1);
});

test('read retries respect a service Retry-After value', async () => {
  const calls = [];
  const app = await openActivity(async id => {
    calls.push(id);
    if (calls.length === 1) throw { status: 429, retryAfterSeconds: 4 };
  });
  await app.mark('first', 'second');
  await app.advance(3_999);
  assert.deepEqual(calls, ['first']);
  await app.advance(1);
  assert.deepEqual(calls, ['first', 'first', 'second']);
});

test('only the latest bell visit may claim the bulk inbox write', async () => {
  const app = await openActivity(async () => {});
  const first = app.state.beginInboxVisit();
  const release = app.state.claimInboxVisit(first);
  assert.equal(typeof release, 'function');
  assert.equal(app.state.claimInboxVisit(first), undefined);
  release();
  assert.equal(typeof app.state.claimInboxVisit(first), 'function');
  const second = app.state.beginInboxVisit();
  release();
  assert.equal(app.state.claimInboxVisit(first), undefined);
  assert.equal(typeof app.state.claimInboxVisit(second), 'function');
});

test('a visit started before an account change cannot open the next account’s inbox', async () => {
  const app = await openActivity(async () => {});
  const visit = app.state.beginInboxVisit();
  await act(async () => fixture.switchSession('different-session'));
  assert.equal(app.state.claimInboxVisit(visit), undefined);
  assert.equal(typeof app.state.claimInboxVisit(app.state.beginInboxVisit()), 'function');
});

test('push and completed marks share one unread badge read after an in-flight read', async () => {
  const reads = [];
  const app = await openActivity(async () => {}, (_session, signal) => new Promise(resolve => {
    reads.push({ signal, resolve });
  }));
  assert.equal(reads.length, 1);
  await app.push();
  await app.mark('first', 'second');
  await app.advance(150);
  await app.push();
  assert.equal(reads.length, 1);
  assert.equal(reads[0].signal.aborted, false);
  await act(async () => reads[0].resolve({ unreadCount: 4 }));
  assert.equal(reads.length, 2);
  await act(async () => reads[1].resolve({ unreadCount: 2 }));
  assert.equal(app.state.count, 2);
  await app.push();
  await app.advance(149);
  assert.equal(reads.length, 2);
  await app.push();
  await app.advance(1);
  assert.equal(reads.length, 3);
});

test('badge refreshes stop on blur and background and resume immediately on focus and foreground', async () => {
  const reads = [];
  const app = await openActivity(async () => {}, async (session, signal) => {
    reads.push({ session, signal });
    return { unreadCount: reads.length };
  });
  await app.push();
  await app.focus(false);
  await app.advance(30_000);
  assert.equal(reads.length, 1);
  await app.focus(true);
  assert.equal(reads.length, 2);
  await app.push();
  await app.appState('background');
  await app.push();
  await app.advance(30_000);
  assert.equal(reads.length, 2);
  await app.appState('active');
  assert.equal(reads.length, 3);
  await app.advance(30_000);
  assert.equal(reads.length, 4);
  assert.equal(app.state.count, 4);
});

test('an account change aborts an unread badge read and discards its pending refresh', async () => {
  const reads = [];
  const app = await openActivity(async () => {}, (session, signal) => new Promise(resolve => {
    reads.push({ session, signal, resolve });
  }));
  await app.push();
  await act(async () => fixture.switchSession('different-session'));
  assert.equal(reads[0].signal.aborted, true);
  assert.equal(reads[1].session, 'different-session');
  await act(async () => reads[0].resolve({ unreadCount: 9 }));
  await app.advance(150);
  assert.equal(reads.length, 2);
  assert.equal(app.state.count, 0);
  await act(async () => reads[1].resolve({ unreadCount: 1 }));
  assert.equal(app.state.count, 1);
});

test('unread badge bursts and refocus honor the current session’s Retry-After', async () => {
  const reads = [];
  const app = await openActivity(async () => {}, async session => {
    reads.push({ session, at: Date.now() });
    if (reads.length === 1) throw new ResponseError(503, 4);
    if (reads.length === 2) throw new ResponseError(429, 5);
    return { unreadCount: 1 };
  });
  await app.push();
  await app.focus(false);
  await app.advance(500);
  await app.focus(true);
  await app.push();
  await app.advance(3_999);
  assert.equal(reads.length, 1);
  await app.advance(1);
  assert.deepEqual(reads[1], { session: 'session', at: 4_500 });
  await app.push();
  await app.advance(5_499);
  assert.equal(reads.length, 2);
  await act(async () => fixture.switchSession('different-session'));
  assert.deepEqual(reads[2], { session: 'different-session', at: 9_999 });
  await app.advance(1);
  assert.equal(reads.length, 3);
  assert.equal(app.state.count, 1);
});
