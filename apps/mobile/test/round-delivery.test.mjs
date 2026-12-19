import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveryOutcome, recipientsForRoundSend } from '../src/features/rounds/round-delivery.ts';

const original = {
  photoName: 'saved-photo.jpg',
  title: 'Karaoke',
  questions: ['Song choice', 'Stage presence'],
  friendIds: ['friend'],
  idempotencyKey: 'publication',
};

test('delivery keeps committed-outcome uncertainty separate from a rejected request', () => {
  for (const status of [undefined, 408, 500, 503]) assert.equal(deliveryOutcome(status), 'unknown');
  for (const status of [400, 401, 403, 409, 422, 429]) assert.equal(deliveryOutcome(status), 'rejected');
});

test('Send captures the displayed friends before group membership changes', () => {
  const draft = { ...original, groupIds: ['group'] };
  const audience = [{ id: 'friend' }, { id: 'member' }, { id: 'friend' }];
  const recipients = recipientsForRoundSend(draft, audience);
  audience.push({ id: 'later-member' });
  assert.deepEqual(recipients, { friendIds: ['friend', 'member'], groupIds: [] });
  assert.deepEqual(draft.groupIds, ['group']);
  assert.equal(recipientsForRoundSend(draft, undefined), undefined);
  assert.equal(recipientsForRoundSend(draft, []), undefined);
});

test('a saved publication retries its original recipient payload, including legacy groups', () => {
  const saved = { ...original, groupIds: ['legacy-group'], publishPending: true };
  const replay = recipientsForRoundSend(saved, [{ id: 'later-member' }]);
  assert.deepEqual(replay, { friendIds: ['friend'], groupIds: ['legacy-group'] });
  assert.deepEqual(recipientsForRoundSend(saved, undefined), replay);
});

test('a saved publication retains editable group choices beside the original confirmed recipient set', () => {
  const saved = { ...original, groupIds: ['group'], publishPending: true, publishRecipientIds: ['friend', 'previous-member'] };
  assert.deepEqual(recipientsForRoundSend(saved, [{ id: 'new-member' }]), {
    friendIds: ['friend', 'previous-member'], groupIds: [],
  });
  assert.deepEqual(saved.groupIds, ['group']);
});
