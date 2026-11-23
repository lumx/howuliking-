import assert from 'node:assert/strict';
import test from 'node:test';
import { registerProvider } from './provider-fixture.mjs';

registerProvider('save-template.ts', {
  '@react-native-async-storage/async-storage': `
    const rows = new Map();
    export default {
      getItem: async key => rows.get(key) ?? null,
      setItem: async (key, value) => rows.set(key, value),
      removeItem: async key => rows.delete(key),
    };`,
  './api': 'export const newIdempotencyKey = () => crypto.randomUUID();',
  '@howuliking/api-client': 'export class ResponseError extends Error {}',
});
const { createOrRetryTemplate, copyOrRetryTemplate } = await import('../src/save-template.ts');

test('an edited retry recovers the original create and updates it once', async () => {
  const posts = [];
  const edits = [];
  const client = {
    async createTemplate(request) {
      posts.push(request);
      if (posts.length === 1) throw new Error('response lost after commit');
      return { id: 'first' };
    },
    async saveTemplate(request) { edits.push(request); },
  };
  const attempt = { current: null };
  const first = { name: 'First', questions: ['Score'] };
  const edit = { ...first, name: 'Revised' };
  await assert.rejects(createOrRetryTemplate(client, first, attempt));
  await createOrRetryTemplate(client, edit, attempt);
  await createOrRetryTemplate(client, edit, attempt);
  assert.deepEqual(posts.length, 2);
  assert.deepEqual(posts[1], posts[0]);
  assert.deepEqual(edits, [{ id: 'first', templateInput: edit }]);
});

test('a lost copy response survives reopening and simultaneous retries reuse one copy', async () => {
  const keys = [];
  const client = { async copyPublicTemplate({ idempotencyKey }) {
    keys.push(idempotencyKey);
    if (keys.length === 1) throw new Error('response lost after commit');
    return { id: 'copy' };
  } };
  await assert.rejects(copyOrRetryTemplate(client, 'owner', 'source'));
  const retry = () => copyOrRetryTemplate(client, 'owner', 'source');
  assert.deepEqual(await Promise.all([retry(), retry()]), ['copy', 'copy']);
  assert.deepEqual(keys, [keys[0], keys[0]]);
  await retry();
  assert.notEqual(keys[0], keys[2]);
});
