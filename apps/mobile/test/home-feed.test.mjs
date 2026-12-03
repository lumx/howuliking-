import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';
import { hasCurrentFeedAccess } from '../src/feed-pages.ts';

const fixture = globalThis.homeFeedFixture = {};
const bridges = {
  '@/client-policy': `export * from ${JSON.stringify(import.meta.resolve('../src/client-policy.ts'))}`,
  '@/feed-pages': `export * from ${JSON.stringify(import.meta.resolve('../src/feed-pages.ts'))}`,
  'react-native': 'export const AppState = { currentState: "active", addEventListener: () => ({ remove() {} }) }',
  'expo-router': `import { useEffect } from ${JSON.stringify(import.meta.resolve('react'))};
    export const useFocusEffect = effect => useEffect(effect, [effect]);`,
  'expo-network': `export const getNetworkStateAsync = async () => ({ isConnected: globalThis.homeFeedFixture.connected });
    export const addNetworkStateListener = listener => {
      globalThis.homeFeedFixture.network = listener;
      return { remove() { globalThis.homeFeedFixture.network = undefined; } };
    };`,
  '@howuliking/api-client': `export class ResponseError extends Error { constructor(response) { super(); this.response = response; } }
    export class FetchError extends Error {}
    export class RoundsApi {}
    export class ActivityApi {
      listActivityFeedRaw({ ifNoneMatch }) { return globalThis.homeFeedFixture.read(ifNoneMatch); }
      openActivityInbox() { return globalThis.homeFeedFixture.openInbox(); }
    }`,
  '@/api': 'export const createApiConfiguration = () => ({});',
  '@/api-errors': `export const accessDenialStatus = cause => cause.response?.status === 403 ? 403 : undefined;
    export const describeApiError = (...args) => globalThis.homeFeedFixture.describe(...args);`,
  '@/components/feed-filters': 'export const defaultRoundFilters = { sort: "DATE", includeHidden: false };',
  '@/state': 'export const useSession = () => ({ sessionId: "session", demoMode: false });',
  '@/round-upload': 'export const useRoundUpload = () => ({});',
};
registerProvider('/use-home-feed.ts', bridges);
const { useHomeFeed } = await import('../src/use-home-feed.ts');
const { ResponseError } = await import('@howuliking/api-client');

function page() {
  return {
    raw: new Response(undefined, { headers: { ETag: '"first"' } }),
    value: async () => ({ items: [{ id: 'invite' }] }),
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((success, failure) => { resolve = success; reject = failure; });
  return { promise, resolve, reject };
}

async function openFeed(t, read, { connected = true, openInbox, claimInboxOpening } = {}) {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  fixture.read = read;
  fixture.openInbox = openInbox;
  fixture.connected = connected;
  fixture.describe = async (cause, fallback) => ({
    message: fallback, status: cause.response?.status, retryAfterSeconds: Number(cause.response?.headers.get('Retry-After')) || undefined,
  });
  const app = await mountProvider(({ children }) => children, () => useHomeFeed('notifications', undefined, claimInboxOpening));
  t.after(() => app.close());
  return {
    get state() { return app.state; },
    connect: () => act(async () => { fixture.connected = true; fixture.network?.({ isConnected: true }); }),
    visible: () => app.state.sections.flatMap(section => section.data)
      .filter(({ id }) => hasCurrentFeedAccess(app.state.verified.get(id))).map(({ id }) => id),
    advance: at => act(async () => {
      const elapsed = at - now;
      now = at;
      t.mock.timers.tick(elapsed);
    }),
  };
}

function inboxVisit() {
  let claimed = false;
  return () => {
    if (claimed) return;
    claimed = true;
    return () => { claimed = false; };
  };
}

test('a slow conditional refresh renews access before the previous window expires', async t => {
  const first = deferred();
  const poll = deferred();
  const checks = [];
  const feed = await openFeed(t, tag => {
    checks.push({ time: performance.now(), tag });
    if (checks.length === 1) return first.promise;
    return checks.length === 2 ? poll.promise : new Promise(() => {});
  });
  await feed.advance(0);
  await feed.advance(5_000);
  await act(async () => first.resolve(page()));
  assert.deepEqual(feed.visible(), ['invite']);
  await feed.advance(15_000);
  assert.deepEqual(checks, [{ time: 0, tag: undefined }, { time: 15_000, tag: '"first"' }]);
  await feed.advance(29_000);
  assert.deepEqual(feed.visible(), ['invite']);
  await act(async () => poll.reject(new ResponseError(new Response(null, { status: 304 }))));
  await feed.advance(30_000);
  assert.deepEqual(feed.visible(), ['invite']);
  assert.equal(feed.state.verified.get('invite'), 15_000);
});

test('a revalidation denial clears private items before the error message is ready', async t => {
  const denied = deferred();
  const feed = await openFeed(t, async tag => {
    if (!tag) return page();
    throw new ResponseError(new Response(null, { status: 403 }));
  });
  fixture.describe = () => denied.promise;
  await feed.advance(0);
  assert.deepEqual(feed.visible(), ['invite']);
  await feed.advance(15_000);
  assert.deepEqual(feed.state.sections, []);
  assert.equal(feed.state.hasData, false);
  await act(async () => denied.resolve({ message: 'Access denied.' }));
  assert.equal(feed.state.errorKind, 'denied');
});

test('an unfinished refresh cannot extend the 30-second access window', async t => {
  const feed = await openFeed(t, async tag => tag ? new Promise(() => {}) : page());
  await feed.advance(0);
  await feed.advance(15_000);
  await feed.advance(29_999);
  assert.deepEqual(feed.visible(), ['invite']);
  await feed.advance(30_000);
  assert.deepEqual(feed.visible(), []);
});

test('opening the inbox offline defers the mark-read write until reconnect, once per visit', async t => {
  let openings = 0;
  const feed = await openFeed(t, async () => page(), {
    connected: false,
    claimInboxOpening: inboxVisit(),
    openInbox: async () => { openings++; return { items: [{ id: 'invite' }], markedReadAt: 'opened' }; },
  });
  await feed.advance(0);
  assert.equal(openings, 0);
  await feed.connect();
  assert.equal(openings, 1);
  assert.equal(feed.state.markedReadAt, 'opened');
  await act(async () => feed.state.refresh());
  assert.equal(openings, 1);
});

test('a bulk opening response lost after sending never triggers a second write for that visit', async t => {
  let openings = 0;
  let reads = 0;
  const feed = await openFeed(t, async () => { reads++; return page(); }, {
    claimInboxOpening: inboxVisit(),
    openInbox: async () => { openings++; throw new TypeError('Connection lost'); },
  });
  await feed.advance(0);
  assert.equal(feed.state.errorKind, 'initial');
  await act(async () => feed.state.refresh());
  assert.equal(openings, 1);
  assert.equal(reads, 1);
});

test('a rejected inbox opening can retry after the rate limit expires', async t => {
  let openings = 0;
  const feed = await openFeed(t, async () => page(), {
    claimInboxOpening: inboxVisit(),
    openInbox: async () => {
      if (++openings === 1) throw new ResponseError(new Response(null, { status: 429, headers: { 'Retry-After': '2' } }));
      return { items: [{ id: 'invite' }], markedReadAt: 'opened' };
    },
  });
  await feed.advance(0);
  await act(async () => feed.state.refresh());
  assert.equal(openings, 1);
  await feed.advance(2_000);
  await act(async () => feed.state.refresh());
  assert.equal(openings, 2);
  assert.equal(feed.state.markedReadAt, 'opened');
});
