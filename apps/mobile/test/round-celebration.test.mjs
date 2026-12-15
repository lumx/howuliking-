import assert from 'node:assert/strict';
import test from 'node:test';
import { allVotesIn, confirmRoundCompletion, justReceivedAllVotes, roundCelebrations, roundCelebrationStoragePrefix } from '../src/features/voting/round-celebration.ts';

const votes = (votedCount, invitedCount) => ({ votedCount, invitedCount });

test('only an additional vote completing a previously seen audience triggers the live celebration', () => {
  assert.equal(allVotesIn(votes(0, 0)), false);
  assert.equal(allVotesIn(votes(1, 2)), false);
  assert.equal(allVotesIn(votes(2, 2)), true);
  assert.equal(justReceivedAllVotes(undefined, votes(2, 2)), false);
  assert.equal(justReceivedAllVotes(votes(1, 2), votes(2, 2)), true);
  assert.equal(justReceivedAllVotes(votes(0, 1), votes(1, 1)), true);
  assert.equal(justReceivedAllVotes(votes(2, 2), votes(2, 2)), false);
  assert.equal(justReceivedAllVotes(votes(1, 2), votes(1, 1)), false);
});

test('off-screen completion needs verified host results and a still-current foreground session', async () => {
  const current = () => true;
  const completed = votes(2, 2);
  const read = async () => ({ role: 'HOST', summary: completed });
  assert.deepEqual(await confirmRoundCompletion(read, current), completed);
  assert.equal(await confirmRoundCompletion(async () => ({ role: 'VOTER', summary: completed }), current), undefined);
  assert.equal(await confirmRoundCompletion(async () => ({ role: 'HOST', summary: votes(2, 3) }), current), undefined);
  assert.equal(await confirmRoundCompletion(async () => { throw Error('Round unavailable'); }, current), undefined);
  let active = true;
  assert.equal(await confirmRoundCompletion(async () => { active = false; return read(); }, () => active), undefined);
  await confirmRoundCompletion(() => assert.fail('inactive receipt started a read'), () => false);
});

test('the device claims a host celebration once across concurrent requests and reopening', async () => {
  const saved = new Map();
  const storage = {
    getItem: async key => saved.get(key) ?? null,
    setItem: async (key, value) => saved.set(key, value),
  };
  const current = roundCelebrations(storage);
  const watching = () => true;
  const results = await Promise.all([
    current.claim('host', 'round', true, watching),
    current.claim('host', 'round', true, watching),
    current.celebratedFirstBallot('host', 'round'),
  ]);
  assert.deepEqual(results, [true, false, true]);
  assert.deepEqual([...saved.keys()], [`${roundCelebrationStoragePrefix('host')}round`]);
  const reopened = roundCelebrations(storage);
  assert.equal(await reopened.claim('host', 'round', true, watching), false);
  assert.equal(await reopened.celebratedFirstBallot('host', 'round'), true);
  assert.equal(await reopened.claim('other-host', 'round', false, watching), true);
  assert.equal(await reopened.celebratedFirstBallot('other-host', 'round'), false);
});

test('a celebration is quiet if its host leaves or its once-per-round marker cannot be saved', async () => {
  const store = roundCelebrations({
    getItem: async () => null,
    setItem: async () => { throw Error('disk unavailable'); },
  });
  assert.equal(await store.claim('host', 'round', true, () => true), false);
  const noWrite = roundCelebrations({ getItem: async () => null, setItem: async () => assert.fail() });
  assert.equal(await noWrite.claim('host', 'round', true, () => false), false);
});
