import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feedItems, updateFeedPages } from '../src/feed-pages.ts';

const page = (ids, next, tag) => ({ items: ids.map((id) => ({ id })), next, tag });

test('a changed first page rebuilds the loaded window using the new page boundary', async () => {
  const previous = [page(['a', 'b'], 'b', 'first'), page(['c', 'd'], 'd', 'second')];
  const requests = [];
  const updated = await updateFeedPages(previous, 'poll', async (cursor, tag) => {
    requests.push([cursor, tag]);
    return cursor === undefined ? page(['x', 'a'], 'a', 'new-first') : page(['b', 'c'], 'c', 'new-second');
  });
  assert.deepEqual(requests, [[undefined, 'first'], ['a', undefined]]);
  assert.deepEqual(feedItems(updated).map(({ id }) => id), ['x', 'a', 'b', 'c']);
  assert.equal(updated.at(-1).next, 'c');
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
  });
  assert.deepEqual(feedItems(updated).map(({ id }) => id), ['a', 'b', 'c', 'e']);
});
