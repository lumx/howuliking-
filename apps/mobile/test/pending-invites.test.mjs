import assert from 'node:assert/strict';
import test from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { invitations } from '../src/features/rounds/pending-invites.ts';

function device() {
  const values = new Map();
  return {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
  };
}

test('a process restart and a group edit preserve the first invite receipt and audience', async () => {
  Object.assign(AsyncStorage, device());
  const group = ['first'];
  const original = await invitations.begin('host', 'round', () => ({ key: 'receipt', friendIds: [...group] }));
  group.push('later');
  const { invitations: restored } = await import('../src/features/rounds/pending-invites.ts?restart');
  assert.deepEqual(await restored.begin('host', 'round', () => assert.fail('A send is still pending')), original);
  assert.deepEqual(original.friendIds, ['first']);
  assert.equal(await restored.read('other-host', 'round'), undefined);
  assert.equal(await restored.read('host', 'other-round'), undefined);
  await restored.finish('host', 'round', 'stale-key');
  assert.deepEqual(await restored.read('host', 'round'), original);
  await restored.finish('host', 'round', original.key);
  assert.equal(await restored.read('host', 'round'), undefined);
});

test('overlapping send preparations share a receipt and failed storage prevents sending', async () => {
  Object.assign(AsyncStorage, device());
  const make = () => ({ key: 'first', friendIds: ['friend'] });
  const first = invitations.begin('host', 'round', make);
  const second = invitations.begin('host', 'round', () => assert.fail('Already reserved'));
  assert.deepEqual(await second, await first);
  AsyncStorage.setItem = async () => { throw new Error('Storage unavailable'); };
  await assert.rejects(invitations.begin('host', 'other-round', make), /Storage unavailable/);
  assert.equal(await invitations.read('host', 'other-round'), undefined);
});
