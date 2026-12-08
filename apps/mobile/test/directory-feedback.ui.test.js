import assert from 'node:assert/strict';

import { act, createElement, Fragment } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("@/client-policy", () => ({ searchDebounceMs: 0 }));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  return { useFocusEffect: effect => useEffect(effect, [effect]) };
});
jest.doMock("@/api", () => ({ api: { clients: () => ({ people: { pageFriends: params => fixture.read(params.cursor) } }) } }));
jest.doMock("@/state", () => ({ useData: () => ({}), useSession: () => ({ sessionId: "session" }) }));
jest.doMock("@/api-errors", () => ({ accessDenialStatus: cause => cause.status, describeApiError: async cause => ({ message: cause.message }) }));
jest.doMock("@/components/ui", () => ({ Button: () => null, ErrorState: props => { fixture.feedback.push({ type: 'screen', ...props }); return null; }, Notice: props => { fixture.feedback.push({ type: 'banner', ...props }); return null; } }));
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
  await mountProvider(Directory, () => {});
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
});
