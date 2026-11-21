import assert from 'node:assert/strict';
import test from 'node:test';
import { sendRoundDraft } from '../src/round-delivery.ts';

const original = {
  photoName: 'saved-photo.jpg',
  title: 'Karaoke',
  questions: ['Song choice', 'Stage presence'],
  friendIds: ['friend'],
  idempotencyKey: 'publication',
};

test('a failed publication keeps the uploaded photo and checks delivery before replay', async () => {
  const draft = { ...original, assetId: 'asset' };
  const stages = [];
  let saved = draft;
  const actions = {
    setStage: (stage) => stages.push(stage),
    save: async (fields) => { saved = { ...saved, ...fields }; },
    checkDelivery: async () => undefined,
    publish: async () => { throw new Error('Response lost'); },
  };
  await assert.rejects(sendRoundDraft(draft, actions), /Response lost/);
  assert.deepEqual(saved, { ...draft, publishPending: true });
  const result = await sendRoundDraft(saved, {
    ...actions,
    checkDelivery: async () => 'existing round',
    publish: async () => assert.fail('The round was already sent.'),
  });
  assert.deepEqual(result, { round: 'existing round', recovered: true });
  assert.deepEqual(stages, ['saving', 'sending', 'checking']);
});

test('legacy publication waits for the local draft write so the key survives a crash', async () => {
  await assert.rejects(sendRoundDraft({ ...original, assetId: 'asset' }, {
    setStage: () => {},
    save: async () => { throw new Error('Device storage unavailable'); },
    checkDelivery: async () => assert.fail('No publication was attempted.'),
    publish: async () => assert.fail('Publishing before saving would lose the retry key.'),
  }), /Device storage unavailable/);
});
