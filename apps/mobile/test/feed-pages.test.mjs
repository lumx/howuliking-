import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FeedPageError, feedItems, updateFeedPages } from '../src/feed-pages.ts';

const page = (ids, next, tag) => ({ items: ids.map((id) => ({ id })), next, tag });

test('a changed first page discards invalid continuation cursors', async () => {
  const previous = [page(['a', 'b'], 'b', 'first'), page(['c', 'd'], 'd', 'second')];
  const requests = [];
  const updated = await updateFeedPages(previous, 'poll', async (cursor, tag) => {
    requests.push([cursor, tag]);
    return cursor === undefined ? page(['x', 'a'], 'a', 'new-first') : page(['b', 'c'], 'c', 'new-second');
  }, new Set(['c']));
  assert.deepEqual(requests, [[undefined, 'first']]);
  assert.deepEqual(feedItems(updated).map(({ id }) => id), ['x', 'a']);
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
  assert.deepEqual(feedItems(updated).map(({ id }) => id), ['a', 'b', 'c', 'e']);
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
    assert.deepEqual(feedItems(failure.pages).map(({ id }) => id), ['a', 'b', 'c', 'd']);
    assert.equal(failure.pages.at(-1).next, 'd');
    return true;
  });
  assert.deepEqual(requests, [[undefined, 'first'], ['b', 'second'], ['d', 'third']]);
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
