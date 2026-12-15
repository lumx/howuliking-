import assert from 'node:assert/strict';

const secure = new Map();
const erased = [];
globalThis.ballotFixture = {
  get: async key => secure.get(key) ?? null,
  set: async (key, value) => { secure.set(key, value); },
  remove: async key => { secure.delete(key); },
  erase: async account => {
    erased.push(account);
    for (const key of secure.keys()) if (key.startsWith(`howuliking.ballot.${account}.`)) secure.delete(key);
  },
};
jest.doMock("expo-secure-store", () => ({ WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1, getItemAsync: globalThis.ballotFixture.get, setItemAsync: globalThis.ballotFixture.set, deleteItemAsync: globalThis.ballotFixture.remove }));
jest.doMock("../src/ballot-erasure", () => ({ eraseAccountBallots: globalThis.ballotFixture.erase }));

const { clearPendingBallot, clearPendingBallots, pendingBallotStorageKey, readPendingBallot, savePendingBallot } =
  require('../src/features/voting/pending-ballot.ts');

const scores = [{ questionId: 'question', score: 0 }];

test('per-round ballot storage survives a module restart and deletion delegates account erasure', async () => {
  await savePendingBallot('account', 'round-one', scores);
  await savePendingBallot('account', 'round-two', [{ questionId: 'other', score: 5 }]);
  assert.deepEqual(await readPendingBallot('account', 'round-one'), scores);

  await clearPendingBallots('account');
  assert.deepEqual(erased, ['account']);
  assert.equal(secure.has(pendingBallotStorageKey('account', 'round-one')), false);
  assert.equal(secure.has(pendingBallotStorageKey('account', 'round-two')), false);
  assert.equal(await readPendingBallot('account', 'round-one'), undefined);
});

test('a per-round key is recovered after restart and cleared for that round', async () => {
  const legacy = pendingBallotStorageKey('legacy', 'round');
  secure.set(legacy, JSON.stringify(scores));
  assert.deepEqual(await readPendingBallot('legacy', 'round'), scores);
  await clearPendingBallot('legacy', 'round');
  assert.equal(secure.has(legacy), false);
});
