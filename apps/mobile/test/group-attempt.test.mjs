import assert from 'node:assert/strict';
import test from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { pendingGroupAttempts, groupAttemptStorageKey } from '../src/group-attempt.ts';

function device() {
  const values = new Map();
  return {
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async key => { values.delete(key); },
    values,
  };
}

test('the same account-scoped group attempt is reused after restart and only matching completion clears it', async () => {
  const disk = device();
  Object.assign(AsyncStorage, disk);
  const original = await pendingGroupAttempts.begin('account', '  Friday crew ', ['b', 'a'], () => 'first');
  const { pendingGroupAttempts: restarted } = await import('../src/group-attempt.ts?restart');
  const restored = await restarted.begin('account', 'Friday crew', ['a', 'b'], () => assert.fail('A new key was generated'));
  assert.deepEqual(restored, original);

  await restarted.finish('account', 'stale');
  assert.ok(await restarted.read('account'));
  await restarted.finish('account', original.key);
  assert.equal(await restarted.read('account'), undefined);
});

test('a deliberate fresh creation replaces the pending attempt', async () => {
  const disk = device();
  Object.assign(AsyncStorage, disk);
  await pendingGroupAttempts.begin('account', 'Friday crew', ['friend'], () => 'first');
  await pendingGroupAttempts.clear('account');
  const fresh = await pendingGroupAttempts.begin('account', 'Friday crew', ['friend'], () => 'second');
  assert.equal(fresh.key, 'second');
  assert.equal(JSON.parse(disk.values.get(groupAttemptStorageKey('account'))).key, 'second');
});
