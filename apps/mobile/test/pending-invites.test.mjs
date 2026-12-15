import assert from 'node:assert/strict';
import test from 'node:test';
import { pendingInvites } from '../src/features/rounds/pending-invites.ts';

function device() {
  const values = new Map();
  return {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
  };
}

test('a process restart and a group edit preserve the first invite receipt and audience', async () => {
  const disk = device();
  const group = ['first'];
  const original = await pendingInvites(disk).begin('host', 'round', () => ({ key: 'receipt', friendIds: [...group] }));
  group.push('later');
  const restored = pendingInvites(disk);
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
  const disk = device();
  const attempts = pendingInvites(disk);
  const make = () => ({ key: 'first', friendIds: ['friend'] });
  const first = attempts.begin('host', 'round', make);
  const second = attempts.begin('host', 'round', () => assert.fail('Already reserved'));
  assert.deepEqual(await second, await first);
  disk.setItem = async () => { throw new Error('Storage unavailable'); };
  await assert.rejects(attempts.begin('host', 'other-round', make), /Storage unavailable/);
  assert.equal(await attempts.read('host', 'other-round'), undefined);
});
