import test from 'node:test';
import assert from 'node:assert/strict';
import { SerialQueue } from '../src/serial-queue.ts';

test('a failed write blocks only its own account until it settles', async () => {
  const queue = new SerialQueue();
  const first = Promise.withResolvers();
  const failed = queue.run(() => first.promise, 'one');
  const log = [];
  const second = queue.run(async () => log.push('second'), 'one');
  await queue.run(async () => log.push('other'), 'two');
  assert.deepEqual(log, ['other']);
  first.reject(new Error('Unavailable'));
  await assert.rejects(failed, /Unavailable/);
  await second;
  assert.deepEqual(log, ['other', 'second']);
});
