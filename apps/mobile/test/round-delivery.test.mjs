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

test('an upload failure leaves a resumable draft and the same upload key', async () => {
  let saved = original;
  const stages = [];
  const actions = {
    newUploadKey: () => 'photo-attempt',
    setStage: (stage) => stages.push(stage),
    save: async (fields) => { saved = { ...saved, ...fields }; },
    checkDelivery: async () => assert.fail('No publication was attempted.'),
    upload: async () => { throw new Error('Connection lost'); },
    publish: async () => assert.fail('An upload failure cannot publish a round.'),
  };
  await assert.rejects(sendRoundDraft(original, actions), /Connection lost/);
  assert.deepEqual(stages, ['saving', 'uploading']);
  assert.deepEqual(saved, { ...original, assetId: undefined, photoUploadKey: 'photo-attempt' });

  const afterRelaunch = JSON.parse(JSON.stringify(saved));
  const result = await sendRoundDraft(afterRelaunch, {
    ...actions,
    newUploadKey: () => assert.fail('Retry must reuse the upload key.'),
    upload: async (key) => {
      assert.equal(key, 'photo-attempt');
      assert.equal(afterRelaunch.photoName, original.photoName);
      return 'asset';
    },
    publish: async (assetId) => {
      assert.equal(assetId, 'asset');
      assert.equal(saved.publishPending, true);
      assert.equal(saved.idempotencyKey, original.idempotencyKey);
      assert.deepEqual(saved.questions, original.questions);
      assert.deepEqual(saved.friendIds, original.friendIds);
      return 'round';
    },
  });
  assert.deepEqual(result, { round: 'round', recovered: false });
});

test('a failed publication keeps the uploaded photo and checks delivery before replay', async () => {
  const draft = { ...original, assetId: 'asset', photoUploadKey: 'photo-attempt' };
  const stages = [];
  let saved = draft;
  const actions = {
    newUploadKey: () => assert.fail('Use the existing photo.'),
    upload: async () => assert.fail('The photo was already uploaded.'),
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

test('the upload waits for the local draft write so the key survives a crash', async () => {
  await assert.rejects(sendRoundDraft(original, {
    newUploadKey: () => 'photo-attempt',
    setStage: () => {},
    save: async () => { throw new Error('Device storage unavailable'); },
    checkDelivery: async () => assert.fail('No publication was attempted.'),
    upload: async () => assert.fail('Uploading before saving would lose the retry key.'),
    publish: async () => assert.fail('No photo was uploaded.'),
  }), /Device storage unavailable/);
});
