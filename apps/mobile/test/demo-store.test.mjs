import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoPublishedRound, currentDemoRound, demoFeedItems, demoRoundResults, submitDemoBallot } from '../src/demo-data.ts';
import { createDemoStore } from '../src/demo-store.ts';

function fixtureStorage() {
  const files = new Map();
  let writeError;
  return {
    files,
    failWritesWith(error) { writeError = error; },
    async getItem(key) { return files.get(key) ?? null; },
    async setItem(key, value) {
      if (writeError) throw writeError;
      files.set(key, value);
    },
    async removeItem(key) { files.delete(key); },
  };
}

test('demo fixtures and saved edits survive a cold restart with scores, counts and dates intact', async () => {
  const storage = fixtureStorage();
  const first = createDemoStore(storage);
  const initial = await first.load();
  const [warmup, , duet, rehearsal] = initial.rounds;
  const initialDuet = demoRoundResults(duet);
  assert.equal(initialDuet.summary.votedCount, 2);
  assert.equal(initialDuet.summary.average, 4.5);
  assert.equal(demoRoundResults(rehearsal).summary.average, null);
  assert.equal(demoRoundResults(warmup).summary.votedCount, 2);

  const scores = warmup.round.questions.map(({ id }, index) => ({ questionId: id, score: [0, 4, 5][index] }));
  const laterGroup = { id: 'my-group', name: 'My group', memberIds: ['p-1'] };
  const laterTemplate = { id: 'my-template', title: 'My template', questions: [{ id: 'q-my', prompt: 'Good?', position: 0 }] };
  const profile = { id: 'me', username: 'test', displayName: 'Demo profile' };
  await Promise.all([
    first.update(data => ({ ...data, rounds: data.rounds.map(entry => entry === warmup ? submitDemoBallot(entry, scores) : entry) })),
    first.update(data => ({ ...data, rounds: data.rounds.map(entry => entry === rehearsal
      ? { ...entry, round: { ...entry.round, hidden: true } } : entry) })),
    first.update(data => ({ ...data, groups: [...data.groups, laterGroup], templates: [laterTemplate] })),
    first.update(data => ({ ...data, profile, notificationPreferences: { ...data.notificationPreferences, roundInvites: false } })),
  ]);

  const restarted = createDemoStore(storage);
  const saved = await restarted.load();
  assert.deepEqual(saved, first.getSnapshot());
  assert.deepEqual(demoRoundResults(saved.rounds[2]), initialDuet);
  const result = demoRoundResults(saved.rounds[0]);
  assert.equal(result.summary.votedCount, 3);
  assert.equal(result.summary.average, 3.8);
  assert.deepEqual(result.ownBallotDetails.scores, scores);
  assert.ok(result.ownBallotDetails.submittedAt instanceof Date);
  assert.equal(saved.rounds[0].round.openedAt.getTime(), warmup.round.openedAt.getTime());
  assert.equal(saved.rounds[3].round.hidden, true);
  assert.deepEqual(saved.groups.at(-1), laterGroup);
  assert.deepEqual(saved.templates.at(-1), laterTemplate);
  assert.deepEqual(initial.templates, []);
  assert.deepEqual(saved.profile, profile);
  assert.equal(saved.notificationPreferences.roundInvites, false);
  const feed = demoFeedItems(saved.rounds, 'submitted', '');
  assert.equal(feed[0].entityId, warmup.round.id);
});

test('demo storage preserves the last committed data on a failed write or unreadable snapshot', async () => {
  const storage = fixtureStorage();
  const store = createDemoStore(storage);
  const initial = await store.load();
  storage.failWritesWith(new Error('Storage unavailable'));
  await assert.rejects(store.update(data => ({ ...data, templates: [] })), /Storage unavailable/);
  assert.equal(store.getSnapshot(), initial);
  assert.deepEqual(await createDemoStore(storage).load(), initial);

  storage.failWritesWith(undefined);
  await store.update(data => ({ ...data, templates: [] }));
  assert.deepEqual((await createDemoStore(storage).load()).templates, []);
  const key = [...storage.files.keys()][0];
  const saved = storage.files.get(key);
  storage.files.set(key, '{');
  const restarted = createDemoStore(storage);
  await assert.rejects(restarted.load());
  await assert.rejects(restarted.update(data => ({ ...data, groups: [] })));
  assert.equal(storage.files.get(key), '{');
  storage.files.set(key, saved);
  assert.deepEqual((await restarted.load()).templates, []);
});


test('a local publication persists the photos’ key, exact audience and deadline, and a retry returns the saved round', async () => {
  const storage = fixtureStorage();
  const first = createDemoStore(storage);
  const publisher = { id: 'me', username: 'test', displayName: 'Demo profile' };
  const id = 'fd6d5f86-250f-8aa4-8795-143bc90a9e51';
  const now = Date.parse('2026-12-01T10:00:00Z');
  const input = {
    id, publishKey: 'draft', host: publisher, title: ' Pizza tasting ',
    questions: [{ id: 'flavor', prompt: ' Flavor ', position: 0 }],
    friendIds: ['p-2', 'p-3', 'p-2'], votingDurationMinutes: 2,
  };
  let prepared = 0;
  let discarded = 0;
  const prepare = async () => {
    prepared++;
    return { entry: createDemoPublishedRound(input, now), discardPhotos: () => { discarded++; } };
  };

  await first.load();
  storage.failWritesWith(new Error('Storage unavailable'));
  await assert.rejects(first.publishRound(input.publishKey, prepare), /Storage unavailable/);
  assert.equal(first.getSnapshot().rounds.some(entry => entry.round.id === id), false);
  assert.equal(discarded, 1);

  storage.failWritesWith(undefined);
  const [saved, duplicate] = await Promise.all([
    first.publishRound(input.publishKey, prepare), first.publishRound(input.publishKey, prepare),
  ]);
  assert.equal(duplicate, saved);
  assert.equal(prepared, 2);
  assert.equal(discarded, 1);

  const restarted = createDemoStore(storage);
  assert.deepEqual(await restarted.publishRound(input.publishKey, prepare), saved);
  assert.equal(prepared, 2);
  assert.equal(saved.round.assetId, id);
  assert.equal(saved.round.title, 'Pizza tasting');
  assert.deepEqual(saved.round.questions, [{ id: 'flavor', label: 'Flavor' }]);
  assert.deepEqual(saved.recipientIds, ['p-2', 'p-3']);
  assert.equal(demoRoundResults(saved).summary.invitedCount, 2);
  assert.equal(demoRoundResults(saved).summary.votedCount, 0);
  assert.equal(demoRoundResults(saved).summary.average, null);
  assert.equal(saved.round.closesAt.getTime(), now + 120_000);
  assert.equal(currentDemoRound(saved, now + 119_999).round.status, 'OPEN');
  assert.equal(currentDemoRound(saved, now + 120_000).round.status, 'CLOSED');
  assert.equal(demoFeedItems([saved], 'active', '').length, 0);
  assert.equal(demoFeedItems([saved], 'rounds', '')[0].id, id);
  assert.throws(() => createDemoPublishedRound({ ...input, closesAt: new Date(now - 1).toISOString() }, now), /future/);
  assert.throws(() => createDemoPublishedRound({ ...input, friendIds: ['unknown'] }, now), /demo friend/);
});

test('older demo libraries drop seeded starters and retain personal templates', async () => {
  const storage = fixtureStorage();
  const personal = { id: 'my-template', title: 'Pizza night', questions: [] };
  await createDemoStore(storage).update(data => ({ ...data, templates: [
    { id: 't-1' }, personal, { id: 't-5' },
  ] }));
  assert.deepEqual((await createDemoStore(storage).load()).templates, [personal]);
});
