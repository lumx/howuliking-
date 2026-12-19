import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FeedPageError, feedSnapshot, feedPollDelay, hasCurrentFeedAccess, updateFeedPages, showNotificationDot } from '../src/feed-pages.ts';
import { backgroundRetryAt, privateViewTiming } from '../src/client-policy.ts';

const page = (ids, next, tag) => ({ items: ids.map((id) => ({ id })), next, tag });

test('a changed first page discards invalid continuation cursors', async () => {
  const previous = [page(['a', 'b'], 'b', 'first'), page(['c', 'd'], 'd', 'second')];
  const requests = [];
  const updated = await updateFeedPages(previous, 'poll', async (cursor, tag) => {
    requests.push([cursor, tag]);
    return cursor === undefined ? page(['x', 'a'], 'a', 'new-first') : page(['b', 'c'], 'c', 'new-second');
  }, new Set(['c']));
  assert.deepEqual(requests, [[undefined, 'first']]);
  assert.deepEqual(feedSnapshot(updated).items.map(({ id }) => id), ['x', 'a']);
  assert.equal(updated.at(-1).next, 'a');
});

test('an unchanged first page still allows later pages to be revalidated', async () => {
  const previous = [page(['a', 'b'], 'b', 'first'), page(['c', 'd'], undefined, 'second')];
  const updated = await updateFeedPages(previous, 'poll', async (cursor, tag) => {
    if (!cursor) {
      assert.equal(tag, 'first');
      return undefined;
    }
    assert.equal(tag, 'second');
    return page(['c', 'e'], undefined, 'new-second');
  }, new Set(['d']));
  assert.deepEqual(feedSnapshot(updated).items.map(({ id }) => id), ['a', 'b', 'c', 'e']);
});

test('a failed deep poll preserves the verified prefix and the failure for access checks', async () => {
  const previous = [page(['a', 'b'], 'b', 'first'), page(['c', 'd'], 'd', 'second'), page(['e', 'f'], undefined, 'third')];
  const requests = [];
  const denied = new Error('Access denied');
  await assert.rejects(updateFeedPages(previous, 'poll', async (cursor, tag) => {
    requests.push([cursor, tag]);
    if (cursor === undefined || cursor === 'b') return undefined;
    throw denied;
  }, new Set(['c','e'])), (failure) => {
    assert.ok(failure instanceof FeedPageError);
    assert.equal(failure.failure, denied);
    assert.deepEqual(feedSnapshot(failure.pages).items.map(({ id }) => id), ['a', 'b', 'c', 'd']);
    assert.equal(failure.pages.at(-1).next, 'd');
    return true;
  });
  assert.deepEqual(requests, [[undefined, 'first'], ['b', 'second'], ['d', 'third']]);
});

test('retrying a failed next page reuses its cursor and appends each row once', async () => {
  const first = page(['today-1', 'today-2'], 'earlier', 'first');
  const previous = [first];
  const requests = [];
  const failure = new Error('Temporary read failure');
  const load = async (cursor, tag) => {
    requests.push([cursor, tag]);
    if (requests.length === 1) throw failure;
    return page(['today-2', 'earlier-1'], undefined, 'second');
  };

  await assert.rejects(updateFeedPages(previous, 'more', load, new Set(['today-1'])), failure);
  assert.deepEqual(feedSnapshot(previous).items.map(({ id }) => id), ['today-1', 'today-2']);

  const updated = await updateFeedPages(previous, 'more', load, new Set(['today-1']));
  assert.deepEqual(requests, [['earlier', undefined], ['earlier', undefined]]);
  assert.equal(updated[0], first);
  assert.deepEqual(feedSnapshot(updated).items.map(({ id }) => id), ['today-1', 'today-2', 'earlier-1']);
});

test('after ten pages only the first and the visible page are polled', async () => {
  const previous = Array.from({ length: 10 }, (_, n) => page([String(n)], String(n + 1), 'tag' + n));
  const requests = [];
  const updated = await updateFeedPages(previous, 'poll', async (cursor, tag) => {
    requests.push([cursor, tag]);
  }, new Set(['8']));
  assert.deepEqual(requests, [[undefined, 'tag0'], ['8', 'tag8']]);
  assert.equal(updated.length, 10);
  assert.equal(updated[7], previous[7]);
  assert.ok(updated[8].verifiedAt);
});

test('feed rows and their grouping labels expire together, including at process startup', () => {
  assert.equal(hasCurrentFeedAccess(undefined, 20), false);
  assert.equal(hasCurrentFeedAccess(0, 20), true);
  assert.equal(hasCurrentFeedAccess(500, 30_499), true);
  assert.equal(hasCurrentFeedAccess(500, 30_500), false);
});

test('notifications marked on opening keep their dots for that visit only', () => {
  const opening = '2026-12-02T10:00:00.123456Z';
  const item = { unread: false, readAt: opening };
  assert.equal(showNotificationDot(item, opening), true);
  assert.equal(showNotificationDot({ unread: false, readAt: '2026-12-02T10:00:00.123457Z' }, opening), false);
  assert.equal(showNotificationDot(item, '2026-12-02T10:01:00Z'), false);
  assert.equal(showNotificationDot(item), false);
  assert.equal(showNotificationDot({ unread: true }, opening), true);
});


test('staggered polls stay within private-view expiry and respect time already spent loading', () => {
  assert.equal(feedPollDelay(10_000, 10_400, 0), 13_100);
  assert.equal(feedPollDelay(10_000, 10_400, 1), 16_100);
  assert.ok(feedPollDelay(10_000, 10_000, 1) < privateViewTiming.maxAgeMs);
  assert.equal(feedPollDelay(10_000, 30_000, 1), 0);
});

test('background retry staggering never shortens the server delay', () => {
  assert.equal(backgroundRetryAt(1, 5_000, 0), 6_000);
  assert.equal(backgroundRetryAt(1, 5_000, 0.999), 6_999);
});

test('a later duplicate cannot renew access to an older row', () => {
  const first = { id: 'a', title: 'old' };
  const result = feedSnapshot([{ items: [first] }, { ...page(['a', 'b']), verifiedAt: 20 }]);
  assert.deepEqual(result.items, [first, { id: 'b' }]);
  assert.equal(result.verified.get('a'), undefined);
  assert.equal(result.verified.get('b'), 20);
});
