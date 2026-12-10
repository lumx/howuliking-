import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { notificationDestination, notificationVisits } from '../src/push-open.ts';

test('recognized native payloads retain their dispatch and destination', () => {
  const entityId = randomUUID(), dispatchId = randomUUID();
  for (const kind of ['FRIEND_REQUEST', 'FRIEND_ACCEPTED', 'ROUND_INVITE', 'FIRST_BALLOT', 'ALL_VOTES_IN', 'ROUND_CLOSED']) {
    const payload = { kind, entityId, dispatchId, title: 'ignored' };
    const expected = { friend: kind.startsWith('FRIEND'), destinationId: entityId,
      context: { destinationId: entityId, dispatchId, notificationKind: kind } };
    assert.deepEqual(notificationDestination(payload), expected);
  }
});

test('legacy alerts still navigate and malformed alerts cannot create measurement context', () => {
  assert.equal(notificationDestination({ kind: 'FRIEND_REQUEST' }).friend, true);
  assert.equal(notificationDestination({ kind: 'FRIEND_REQUEST', activityId: 'invalid' }).activityId, undefined);
  const activityId = randomUUID();
  const tap = notificationDestination({ kind: 'FRIEND_REQUEST', entityId: randomUUID(), activityId });
  assert.equal(tap.activityId, activityId);
  assert.equal(tap.context, undefined);
  assert.equal(notificationDestination({ kind: 'ROUND_INVITE', entityId: randomUUID(), dispatchId: 'bad' }).context, undefined);
  assert.equal(notificationDestination({ kind: 'ROUND_INVITE', entityId: 'bad' }), undefined);
  assert.equal(notificationDestination({ kind: 'OTHER' }), undefined);
});

test('cold and background callbacks route a dispatch once and only its native visit credits the round', () => {
  const visits = notificationVisits();
  const entityId = randomUUID();
  const payload = { kind: 'ROUND_INVITE', entityId, dispatchId: randomUUID() };
  const first = visits.open(payload, randomUUID, 'cold');
  assert.equal(visits.open({ ...payload }, randomUUID, 'background'), undefined);
  assert.equal(visits.invite(first.routeKey, entityId), payload.dispatchId);
  assert.equal(visits.invite(payload.dispatchId, entityId), undefined);
  assert.equal(visits.invite(first.routeKey, randomUUID()), undefined);
  const next = visits.open({ ...payload, dispatchId: randomUUID() }, randomUUID);
  assert.notEqual(next.routeKey, first.routeKey);
  visits.clear();
  assert.equal(visits.invite(first.routeKey, entityId), undefined);
  const legacy = { kind: 'FRIEND_REQUEST' };
  assert.ok(visits.open(legacy, randomUUID, 'legacy'));
  assert.equal(visits.open(legacy, randomUUID, 'legacy'), undefined);
});

test('send receipts and reminders open the round once without invite attribution', () => {
  const visits = notificationVisits();
  for (const kind of ['ROUND_SENT', 'ROUND_REMINDER']) {
    const entityId = randomUUID(), dispatchId = randomUUID(), activityId = randomUUID();
    const payload = { kind, entityId, dispatchId, activityId };
    const opened = visits.open(payload, randomUUID, 'cold');
    assert.equal(opened.destinationId, entityId);
    assert.equal(opened.activityId, activityId);
    assert.equal(opened.routeKey, undefined);
    assert.equal(opened.context, undefined);
    assert.equal(visits.open(payload, randomUUID, 'background'), undefined);
  }
  assert.equal(notificationDestination({ kind: 'ROUND_SENT', entityId: 'invalid' }), undefined);
});

test('moderation taps open one authorized destination and carry no analytics context', () => {
  for (const kind of ['ROUND_APPROVED', 'MODERATION_DECISION', 'MODERATION_APPEAL_RESULT']) {
    const data = { kind, entityId: randomUUID(), activityId: randomUUID(), dispatchId: randomUUID() };
    const visits = notificationVisits();
    const target = visits.open(data, randomUUID);
    assert.equal(Boolean(target.moderation), kind !== 'ROUND_APPROVED');
    assert.equal(target.destinationId, data.entityId);
    assert.equal(target.activityId, data.activityId);
    assert.equal(target.context, undefined);
    assert.equal(visits.open(data, randomUUID), undefined);
    assert.equal(notificationDestination({ ...data, entityId: 'invalid' }), undefined);
  }
});
