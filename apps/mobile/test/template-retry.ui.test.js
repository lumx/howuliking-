import assert from 'node:assert/strict';

jest.doMock("@react-native-async-storage/async-storage", () => {
  const rows = new Map();
  return { __esModule: true, default: {
      getItem: async key => rows.get(key) ?? null,
      setItem: async (key, value) => rows.set(key, value),
      removeItem: async key => rows.delete(key),
    } };
});
jest.doMock("../src/api", () => ({ newIdempotencyKey: () => crypto.randomUUID() }));
jest.doMock("@howuliking/api-client", () => {
  class ResponseError extends Error {}
  return { ResponseError };
});
const { createOrRetryTemplate, copyOrRetryTemplate } = require('../src/features/templates/save-template.ts');
const { ResponseError } = require('@howuliking/api-client');

test('an edited retry recovers the original create and updates it once', async () => {
  const posts = [];
  const edits = [];
  const client = {
    async createTemplate(request) {
      posts.push(request);
      if (posts.length === 1) throw new Error('response lost after commit');
      return { id: 'first', editRevision: 7, name: 'First', questions: ['Score'] };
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
  assert.deepEqual(edits, [{ id: 'first', templateInput: edit, expectedRevision: 7 }]);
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

test('recovering a listed edition forks changed questions and reuses the fork key after response loss', async () => {
  const posts = [];
  const client = { async createTemplate(request) {
    posts.push(request);
    if (posts.length % 2 === 1) throw new Error('response lost');
    return { id: posts.length === 2 ? 'original' : 'fork', everListed: true };
  } };
  const attempt = { current: null };
  const original = { name: 'Karaoke', visibility: 'LISTED', questions: ['Music'] };
  const edited = { ...original, questions: ['Music', 'Food'] };
  await assert.rejects(createOrRetryTemplate(client, original, attempt));
  await assert.rejects(createOrRetryTemplate(client, edited, attempt));
  assert.equal(await createOrRetryTemplate(client, edited, attempt), 'fork');
  assert.equal(await createOrRetryTemplate(client, edited, attempt), 'fork');
  assert.equal(posts.length, 4);
  assert.deepEqual(posts[0], posts[1]);
  assert.deepEqual(posts[2], posts[3]);
  assert.notEqual(posts[0].idempotencyKey, posts[2].idempotencyKey);
  assert.deepEqual(posts[2].templateInput, { ...edited, sourceId: 'original' });
});

test('correcting a rejected fork keeps its original edition as the source', async () => {
  const posts = [];
  const client = { async createTemplate(request) {
    posts.push(request);
    if (posts.length === 2) throw Object.assign(new ResponseError(), { response: { status: 400 } });
    return { id: posts.length === 1 ? 'original' : 'fork', everListed: true };
  } };
  const attempt = { current: null };
  const original = { name: 'Games', visibility: 'LISTED', questions: ['Score'] };
  assert.equal(await createOrRetryTemplate(client, original, attempt), 'original');
  await assert.rejects(createOrRetryTemplate(client, { ...original, questions: [''] }, attempt));
  const corrected = { ...original, questions: ['Difficulty'] };
  assert.equal(await createOrRetryTemplate(client, corrected, attempt), 'fork');
  assert.deepEqual(posts[2].templateInput, { ...corrected, sourceId: 'original' });
});

test('an edited retry keeps a second phone’s committed edit when the first create response was lost', async () => {
  const first = { name: 'Original', questions: ['Sound'] };
  const client = { async createTemplate() {
    return { id: 'first', editRevision: 2, name: 'Other phone', questions: ['Sound'] };
  }, async saveTemplate() { assert.fail('attempted to overwrite a newer edit'); } };
  const { TemplateEditConflict } = require('../src/features/templates/save-template.ts');
  const attempt = { current: { input: first, key: 'lost-response' } };
  await assert.rejects(createOrRetryTemplate(client, { ...first, name: 'My edit' }, attempt), TemplateEditConflict);
  assert.equal(attempt.current.id, 'first');
});

test('removing a cover after a lost create response explicitly clears the committed cover', async () => {
  const input = { name: 'Walk', questions: ['Best stop?'], coverId: 'original' };
  const attempt = { current: null };
  let saved;
  const client = {
    createTemplate: jest.fn().mockRejectedValueOnce(new Error('lost')).mockResolvedValue({ ...input, id: 'walk', editRevision: 4 }),
    async saveTemplate(request) { saved = request; },
  };
  await assert.rejects(createOrRetryTemplate(client, input, attempt));
  await createOrRetryTemplate(client, { ...input, coverId: undefined }, attempt);
  assert.equal(saved.templateInput.removeCover, true);
  assert.equal(saved.expectedRevision, 4);
});
