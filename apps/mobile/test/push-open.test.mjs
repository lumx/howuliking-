import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { notificationDestination } from '../src/push-open.ts';

test('native taps retain the same dispatch and destination across cold and background callbacks', () => {
  const entityId = randomUUID(), dispatchId = randomUUID();
  for (const kind of ['FRIEND_REQUEST', 'FRIEND_ACCEPTED', 'ROUND_INVITE', 'FIRST_BALLOT', 'ROUND_CLOSED']) {
    const payload = { kind, entityId, dispatchId, title: 'ignored' };
    const expected = { friend: kind.startsWith('FRIEND'), destinationId: entityId,
      context: { destinationId: entityId, dispatchId, notificationKind: kind } };
    assert.deepEqual(notificationDestination(payload), expected);
    assert.deepEqual(notificationDestination({ ...payload }), expected);
  }
});

test('legacy alerts still navigate and malformed alerts cannot create measurement context', () => {
  assert.equal(notificationDestination({ kind: 'FRIEND_REQUEST' }).friend, true);
  assert.equal(notificationDestination({ kind: 'ROUND_INVITE', entityId: randomUUID(), dispatchId: 'bad' }).context, undefined);
  assert.equal(notificationDestination({ kind: 'ROUND_INVITE', entityId: 'bad' }), undefined);
  assert.equal(notificationDestination({ kind: 'OTHER' }), undefined);
});
