import assert from 'node:assert/strict';

import { act, useState } from 'react';
import { afterTest, mountProvider } from './mount-provider';
import { hasCurrentFeedAccess } from '../src/feed-pages.ts';
import { seedDemoRounds, submitDemoBallot } from '../src/demo-data.ts';
import { defaultRoundFilters, defaultVotingFilters } from '../src/home-filters.ts';

const fixture = {};

jest.doMock("react-native", () => ({ AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) } }));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  return { useFocusEffect: effect => useEffect(effect, [effect]) };
});
jest.doMock("expo-network", () => ({ getNetworkStateAsync: async () => ({ isConnected: fixture.connected }), addNetworkStateListener: listener => {
      fixture.network = listener;
      return { remove() { fixture.network = undefined; } };
    } }));
jest.doMock("@howuliking/api-client", () => {
  class ResponseError extends Error { constructor(response) { super(); this.response = response; } }
  class FetchError extends Error {}
  class RoundsApi {
      listRoundsRaw(params, options) { return fixture.rounds(params, options); }
    }
  class ActivityApi {
      listActivityFeedRaw(params, options) { return fixture.read(params.ifNoneMatch, params, options); }
      openActivityInbox() { return fixture.openInbox(); }
    }
  return { ResponseError, FetchError, RoundsApi, ActivityApi };
});
jest.doMock("@/api", () => ({ createApiConfiguration: () => ({}) }));
jest.doMock("@/api-errors", () => ({ accessDenialStatus: cause => cause.response?.status === 403 ? 403 : undefined, describeApiError: (...args) => fixture.describe(...args) }));
jest.doMock("@/state", () => ({ useSession: () => ({ sessionId: "session", demoMode: Boolean(fixture.demoRounds) }), useData: () => ({ demoRounds: fixture.demoRounds, hideDemoRound: fixture.hideDemoRound }) }));
jest.doMock("@/round-upload", () => ({ useRoundUpload: () => ({ roundId: fixture.roundId }) }));
const { useHomeFeed } = require('../src/use-home-feed.ts');
const { ResponseError } = require('@howuliking/api-client');

function page() {
  return {
    raw: new Response(undefined, { headers: { ETag: '"first"' } }),
    value: async () => ({ items: [{ id: 'invite' }] }),
  };
}

async function openFeed(read, { connected = true, openInbox, claimInboxOpening } = {}) {
  let now = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => now);
  jest.spyOn(Math, 'random').mockImplementation(() => 0.5);
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: 0 });
  fixture.read = read;
  fixture.openInbox = openInbox;
  fixture.connected = connected;
  fixture.describe = async (cause, fallback) => ({
    message: fallback, status: cause.response?.status, retryAfterSeconds: Number(cause.response?.headers.get('Retry-After')) || undefined,
    code: (await cause.response?.json().catch(() => undefined))?.code,
  });
  const app = await mountProvider(({ children }) => children, () => useHomeFeed('notifications', undefined, claimInboxOpening));

  return {
    get state() { return app.state; },
    connect: () => act(async () => { fixture.connected = true; fixture.network?.({ isConnected: true }); }),
    visible: () => app.state.sections.flatMap(section => section.data)
      .filter(({ id }) => hasCurrentFeedAccess(app.state.verified.get(id))).map(({ id }) => id),
    advance: at => act(async () => {
      const elapsed = at - now;
      now = at;
      jest.advanceTimersByTime(elapsed);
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

async function openHome() {
  let now = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => now);
  jest.spyOn(Math, 'random').mockImplementation(() => 0.5);
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: 0 });
  const calls = [];
  let holdLastPage;
  const read = async (view, params, { signal }) => {
    const { cursor, q, includeHidden, status, votingSort, sort, month } = params;
    calls.push({ view, cursor, q, includeHidden, status, votingSort, sort, month, signal });
    if (view === 'active' && cursor === 'third' && holdLastPage) return holdLastPage.promise;
    const number = cursor === 'third' ? 3 : cursor === 'second' ? 2 : 1;
    const nextCursor = number === 1 ? 'second' : number === 2 ? 'third' : undefined;
    const id = `${view}-${number}`;
    return {
      raw: new Response(undefined, { headers: { ETag: `"${id}"` } }),
      value: async () => ({ items: [{ id, openedAt: new Date(0) }], nextCursor }),
    };
  };
  fixture.read = (_tag, params, options) => read('active', params, options);
  fixture.rounds = (params, options) => read('rounds', params, options);
  fixture.describe = async (_cause, fallback) => ({ message: fallback });
  const app = await mountProvider(({ children }) => children, () => {
    const [view, setView] = useState('active');
    const [filters, setFilters] = useState(defaultRoundFilters);
    return { feed: useHomeFeed(view, filters), setView, setFilters };
  });

  return {
    get feed() { return app.state.feed; },
    get calls() { return calls; },
    visible() {
      return this.feed.sections.flatMap(section => section.data)
        .filter(({ id }) => hasCurrentFeedAccess(this.feed.verified.get(id))).map(({ id }) => id);
    },
    switchTo: view => act(async () => app.state.setView(view)),
    setFilters: filters => act(async () => app.state.setFilters(filters)),
    holdLastPage() { holdLastPage = Promise.withResolvers(); return holdLastPage; },
    advance: at => act(async () => {
      const elapsed = at - now;
      now = at;
      jest.advanceTimersByTime(elapsed);
    }),
  };
}

test('a saved upload receipt does not bypass search debounce or duplicate My rounds requests', async () => {
  fixture.roundId = 'published';
  try {
    const home = await openHome();
    await home.advance(0);
    await home.switchTo('rounds');
    await home.advance(1);
    assert.equal(home.calls.filter(call => call.view === 'rounds').length, 1);
    await act(async () => home.feed.setSearch('pizza'));
    assert.equal(home.calls.filter(call => call.q === 'pizza').length, 0);
    await home.advance(1000);
    assert.equal(home.calls.filter(call => call.q === 'pizza').length, 1);
    fixture.roundId = 'next-round';
    await home.setFilters({ ...defaultRoundFilters });
    assert.equal(home.calls.filter(call => call.q === 'pizza').length, 2);
  } finally {
    fixture.roundId = undefined;
  }
});

test('Home keeps each segment’s loaded pages and visible rows, with independent search and filter scopes', async () => {
  const home = await openHome();
  await home.advance(0);
  await act(async () => home.feed.loadMore());
  await act(async () => home.feed.loadMore());
  home.feed.viewChanged(['active-3']);
  const votes = home.feed.scrollKey;

  await home.switchTo('rounds');
  await home.advance(1);
  await act(async () => home.feed.loadMore());
  home.feed.viewChanged(['rounds-2']);
  const rounds = home.feed.scrollKey;

  await home.switchTo('active');
  assert.equal(home.feed.scrollKey, votes);
  assert.deepEqual(home.visible(), ['active-1', 'active-2', 'active-3']);
  await home.advance(2);
  assert.deepEqual(home.calls.slice(-2).map(({ view, cursor }) => [view, cursor]), [['active', undefined], ['active', 'third']]);
  await act(async () => home.feed.setSearch('pizza'));
  assert.notEqual(home.feed.scrollKey, votes);
  assert.deepEqual(home.visible(), []);
  await act(async () => home.feed.setSearch(''));
  assert.equal(home.feed.scrollKey, votes);

  await home.switchTo('rounds');
  assert.equal(home.feed.scrollKey, rounds);
  assert.deepEqual(home.visible(), ['rounds-1', 'rounds-2']);
  await home.setFilters({ ...defaultRoundFilters, status: 'CLOSED', includeHidden: true, sort: 'AVERAGE', year: 2026, month: 11 });
  assert.notEqual(home.feed.scrollKey, rounds);
  assert.deepEqual(home.visible(), []);
  await home.advance(3);
  assert.deepEqual(home.calls.slice(-1).map(({ includeHidden, status, sort, month }) => ({ includeHidden, status, sort, month })), [
    { includeHidden: true, status: 'CLOSED', sort: 'AVERAGE', month: '2026-12' },
  ]);
  await home.switchTo('active');
  await home.setFilters({ ...defaultVotingFilters, status: 'ALL', sort: 'DEADLINE' });
  assert.notEqual(home.feed.scrollKey, votes);
  assert.deepEqual(home.visible(), []);
  await home.advance(4);
  await act(async () => home.feed.loadMore());
  assert.deepEqual(home.calls.slice(-2).map(({ cursor, status, votingSort }) => [cursor, status, votingSort]),
    [[undefined, 'ALL', 'DEADLINE'], ['second', 'ALL', 'DEADLINE']]);
});

test('Home rechecks an expired hidden viewport only when revisited and clears both windows on denial', async () => {
  const home = await openHome();
  await home.advance(0);
  await act(async () => home.feed.loadMore());
  await act(async () => home.feed.loadMore());
  home.feed.viewChanged(['active-3']);
  await home.switchTo('rounds');
  await home.advance(1);
  const revision = home.feed.accessRevision;
  const hiddenAt = home.calls.length;
  await home.advance(31_000);
  assert.ok(home.calls.length > hiddenAt);
  assert.ok(home.calls.slice(hiddenAt).every(call => call.view === 'rounds'));

  const last = home.holdLastPage();
  await home.switchTo('active');
  assert.deepEqual(home.visible(), []);
  await home.advance(31_001);
  assert.deepEqual(home.calls.slice(-2).map(({ view, cursor }) => [view, cursor]), [['active', undefined], ['active', 'third']]);
  assert.deepEqual(home.visible(), []);
  await act(async () => last.reject(new ResponseError(new Response(null, { status: 403 }))));
  assert.deepEqual(home.feed.sections, []);
  assert.ok(home.feed.accessRevision > revision);
  await home.switchTo('rounds');
  assert.deepEqual(home.feed.sections, []);
});

test('a slow conditional refresh renews access before the previous window expires', async () => {
  const first = Promise.withResolvers();
  const poll = Promise.withResolvers();
  const checks = [];
  const feed = await openFeed(tag => {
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

test('a revalidation denial clears private items before the error message is ready', async () => {
  const denied = Promise.withResolvers();
  const feed = await openFeed(async tag => {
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

test('an unfinished refresh cannot extend the 30-second access window', async () => {
  const feed = await openFeed(async tag => tag ? new Promise(() => {}) : page());
  await feed.advance(0);
  await feed.advance(15_000);
  await feed.advance(29_999);
  assert.deepEqual(feed.visible(), ['invite']);
  await feed.advance(30_000);
  assert.deepEqual(feed.visible(), []);
});

test('opening the inbox offline defers the mark-read write until reconnect, once per visit', async () => {
  let openings = 0;
  const feed = await openFeed(async () => page(), {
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

test('a bulk opening response lost after sending never triggers a second write for that visit', async () => {
  let openings = 0;
  let reads = 0;
  const feed = await openFeed(async () => { reads++; return page(); }, {
    claimInboxOpening: inboxVisit(),
    openInbox: async () => { openings++; throw new TypeError('Connection lost'); },
  });
  await feed.advance(0);
  assert.equal(feed.state.errorKind, 'initial');
  await act(async () => feed.state.refresh());
  assert.equal(openings, 1);
  assert.equal(reads, 1);
});

test('a rejected inbox opening can retry after the rate limit expires', async () => {
  let openings = 0;
  const feed = await openFeed(async () => page(), {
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

test('an inbox admission refusal allows the same visit to mark notifications after Retry-After', async () => {
  let openings = 0;
  const feed = await openFeed(async () => page(), {
    claimInboxOpening: inboxVisit(),
    openInbox: async () => {
      if (++openings === 1) throw new ResponseError(new Response(JSON.stringify({ code: 'API_BUSY' }), {
        status: 503, headers: { 'Retry-After': '8' },
      }));
      return { items: [{ id: 'invite' }], markedReadAt: 'opened' };
    },
  });
  await feed.advance(0);
  assert.equal(feed.state.canRetry, false);
  await feed.advance(7_999);
  await act(async () => feed.state.refresh());
  assert.equal(openings, 1);
  await feed.advance(8_000);
  assert.equal(feed.state.canRetry, true);
  await act(async () => feed.state.refresh());
  assert.equal(openings, 2);
  assert.equal(feed.state.markedReadAt, 'opened');
});

test('an ambiguous inbox 503 recovers with a read and never repeats the opening write', async () => {
  let openings = 0;
  let reads = 0;
  const feed = await openFeed(async () => { reads++; return page(); }, {
    claimInboxOpening: inboxVisit(),
    openInbox: async () => {
      openings++;
      throw new ResponseError(new Response(null, { status: 503, headers: { 'Retry-After': '8' } }));
    },
  });
  await feed.advance(0);
  await feed.advance(8_000);
  await act(async () => feed.state.refresh());
  assert.equal(openings, 1);
  assert.equal(reads, 1);
  assert.deepEqual(feed.visible(), ['invite']);
});

test('demo rounds populate both home tabs, closed invites, and submitted votes', async () => {
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: new Date('2026-12-03') });
  fixture.demoRounds = seedDemoRounds();
  const Provider = ({ children }) => children;
  const active = await mountProvider(Provider, () => useHomeFeed('active'));
  const hosted = await mountProvider(Provider, () => useHomeFeed('rounds'));
  const submitted = await mountProvider(Provider, () => useHomeFeed('submitted'));
  const inbox = await mountProvider(Provider, () => useHomeFeed('notifications'));
  afterTest(async () => {
    for (const app of [active, hosted, submitted, inbox]) await app.close();
    delete fixture.demoRounds;
  });
  const rows = app => app.state.sections.flatMap(section => section.data);

  await act(async () => jest.advanceTimersByTime(100 * 86_400_000));
  assert.equal(rows(active).length, 2);
  assert.ok(rows(active).every(item => item.pending && item.roundClosesAt === undefined));
  assert.equal(rows(hosted).length, 2);
  assert.ok(rows(hosted).every(round => round.status === 'OPEN' && round.closesAt === null));
  assert.deepEqual(rows(submitted).map(item => item.label), ['Sunday sing-along']);
  assert.deepEqual(rows(inbox).map(item => [item.label, item.pending]), [
    ['Karaoke warm-up', true], ['Pick the encore', true], ['Throwback playlist', false], ['Sunday sing-along', false],
  ]);
  const closed = fixture.demoRounds.find(entry => entry.round.title === 'Throwback playlist');
  assert.equal(submitDemoBallot(closed, closed.round.questions.map(({ id }) => ({ questionId: id, score: 0 }))), closed);

  const invite = fixture.demoRounds[0];
  fixture.demoRounds = fixture.demoRounds.map(entry => entry === invite
    ? submitDemoBallot(entry, entry.round.questions.map(({ id }) => ({ questionId: id, score: 0 }))) : entry);
  await act(async () => {
    active.state.setSearch('Karaoke');
    submitted.state.setSearch('Karaoke');
  });
  assert.equal(rows(active).length, 0);
  assert.equal(rows(submitted)[0].entityId, invite.round.id);
});
