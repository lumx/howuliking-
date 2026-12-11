import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { foregroundNotifications } from '../src/foreground-notifications.ts';

function push(kind = 'FIRST_BALLOT') {
  return { kind, entityId: randomUUID(), dispatchId: randomUUID(), activityId: randomUUID() };
}

test('foreground delivery refreshes the current account and ignores repeated or malformed payloads', async () => {
  const events = foregroundNotifications();
  const message = push('ROUND_INVITE');
  const seen = [];
  const unsubscribe = events.subscribe('current', ({ dispatchId }) => { seen.push(dispatchId); });
  events.subscribe('previous', () => { seen.push('previous session'); });
  assert.equal(await events.receive('current', { ...message, activityId: 'invalid' }), false);
  assert.equal(await events.receive('current', message), true);
  assert.equal(await events.receive('current', message), false);
  unsubscribe();
  assert.equal(await events.receive('current', push('ROUND_INVITE')), true);
  assert.deepEqual(seen, [message.dispatchId]);
});

test('a first ballot can refresh the round without a second alert for the same celebration', async () => {
  const events = foregroundNotifications();
  const message = push();
  let refreshed = false;
  const unsubscribe = events.subscribe('host', async ({ destinationId }) => {
    await Promise.resolve();
    refreshed = destinationId === message.entityId;
    return refreshed;
  });
  assert.equal(await events.receive('host', message), false);
  assert.equal(refreshed, true);
  unsubscribe();
  const remembered = push();
  assert.equal(await events.receive('host', remembered, { alreadyCelebrated: async id => id === remembered.entityId }), false);
  assert.equal(await events.receive('host', push(), { alreadyCelebrated: async () => false }), true);
  assert.equal(await events.receive('host', push('ROUND_CLOSED'), { alreadyCelebrated: async () => true }), true);
});

test('a final-vote push on another screen requests one completion and no generic alert', async () => {
  const events = foregroundNotifications();
  const message = push('ALL_VOTES_IN');
  const handled = [];
  const celebrations = { allVotesIn: async id => { handled.push(id); } };
  assert.equal(await events.receive('host', message, celebrations), false);
  assert.equal(await events.receive('host', message, celebrations), false);
  events.subscribe('host', () => true);
  assert.equal(await events.receive('host', push('ALL_VOTES_IN'), celebrations), false);
  assert.deepEqual(handled, [message.entityId]);
});

test('round receipts and reminders refresh and alert once per dispatch in the active session', async () => {
  const events = foregroundNotifications();
  const seen = [];
  events.subscribe('current', event => { seen.push(event); });
  events.subscribe('previous', () => { seen.push('wrong session'); });
  for (const kind of ['ROUND_SENT', 'ROUND_REMINDER']) {
    const message = push(kind);
    assert.equal(await events.receive('current', { ...message, activityId: undefined }), false);
    assert.equal(await events.receive('current', { ...message, dispatchId: 'invalid' }), false);
    assert.equal(await events.receive('current', message), true);
    assert.equal(await events.receive('current', message), false);
    assert.deepEqual(seen.splice(0), [{ notificationKind: kind, destinationId: message.entityId, dispatchId: message.dispatchId }]);
  }
});
