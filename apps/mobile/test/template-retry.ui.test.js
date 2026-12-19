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

test('a failed checkpoint before the first create leaves the edited input ready for the next save', async () => {
  const client = {
    createTemplate: jest.fn(async () => ({ id: 'first' })),
    saveTemplate: jest.fn(),
  };
  const attempt = { current: null };
  const first = { name: 'First', questions: ['Score'] };
  const edited = { ...first, name: 'Revised', questions: ['Difficulty'] };
  const checkpoints = [];
  const checkpoint = async () => {
    checkpoints.push(attempt.current);
    if (checkpoints.length === 1) throw new Error('checkpoint unavailable');
  };

  await assert.rejects(createOrRetryTemplate(client, first, attempt, checkpoint), /checkpoint unavailable/);
  expect(client.createTemplate).not.toHaveBeenCalled();
  assert.equal(attempt.current, null);

  assert.equal(await createOrRetryTemplate(client, edited, attempt, checkpoint), 'first');
  assert.deepEqual(checkpoints.map(saved => saved.input), [first, edited]);
  expect(client.createTemplate).toHaveBeenCalledTimes(1);
  expect(client.createTemplate).toHaveBeenCalledWith({ templateInput: edited, idempotencyKey: checkpoints[1].key });
  expect(client.saveTemplate).not.toHaveBeenCalled();
});

test('a failed checkpoint on an uncertain create preserves its key and replays its original input', async () => {
  const first = { name: 'First', questions: ['Score'] };
  const edited = { ...first, name: 'Revised', questions: ['Difficulty'] };
  const client = {
    createTemplate: jest.fn()
      .mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce({ id: 'first', editRevision: 7, ...first }),
    saveTemplate: jest.fn(async () => ({ editRevision: 8 })),
  };
  const attempt = { current: null };
  const checkpoint = jest.fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('checkpoint unavailable'))
    .mockResolvedValueOnce(undefined);

  await assert.rejects(createOrRetryTemplate(client, first, attempt, checkpoint), /response lost/);
  const pending = attempt.current;
  const originalRequest = { templateInput: first, idempotencyKey: pending.key };
  await assert.rejects(createOrRetryTemplate(client, edited, attempt, checkpoint), /checkpoint unavailable/);
  assert.equal(attempt.current, pending);
  expect(client.createTemplate).toHaveBeenCalledTimes(1);
  expect(client.createTemplate).toHaveBeenCalledWith(originalRequest);
  expect(client.saveTemplate).not.toHaveBeenCalled();

  assert.equal(await createOrRetryTemplate(client, edited, attempt, checkpoint), 'first');
  expect(client.createTemplate).toHaveBeenCalledTimes(2);
  expect(client.createTemplate).toHaveBeenLastCalledWith(originalRequest);
  expect(client.saveTemplate).toHaveBeenCalledTimes(1);
  expect(client.saveTemplate).toHaveBeenCalledWith({ id: 'first', templateInput: edited, expectedRevision: 7 });
});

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
  assert.deepEqual(await Promise.all([retry(), retry()]), [{ id: 'copy' }, { id: 'copy' }]);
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

test('a failed fork checkpoint keeps the listed parent as the source of the edited retry', async () => {
  const client = {
    createTemplate: jest.fn()
      .mockResolvedValueOnce({ id: 'original', everListed: true })
      .mockResolvedValueOnce({ id: 'fork', everListed: true }),
    saveTemplate: jest.fn(),
  };
  const attempt = { current: null };
  const original = { name: 'Games', visibility: 'LISTED', questions: ['Score'] };
  const edited = { ...original, name: 'Party games', questions: ['Rules', 'Difficulty'] };
  const checkpoint = jest.fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('checkpoint unavailable'))
    .mockResolvedValueOnce(undefined);

  assert.equal(await createOrRetryTemplate(client, original, attempt, checkpoint), 'original');
  const parent = attempt.current;
  await assert.rejects(createOrRetryTemplate(client, { ...original, questions: ['Rules'] }, attempt, checkpoint),
    /checkpoint unavailable/);
  assert.equal(attempt.current, parent);
  expect(client.createTemplate).toHaveBeenCalledTimes(1);

  assert.equal(await createOrRetryTemplate(client, edited, attempt, checkpoint), 'fork');
  expect(client.createTemplate).toHaveBeenCalledTimes(2);
  expect(client.createTemplate).toHaveBeenLastCalledWith({
    templateInput: { ...edited, sourceId: 'original' }, idempotencyKey: attempt.current.key,
  });
  assert.equal(attempt.current.parent, parent);
  expect(client.saveTemplate).not.toHaveBeenCalled();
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

test('narrowing access after a lost response never resends the public request', async () => {
  const posts = [];
  const client = { async createTemplate(request) {
    posts.push(request);
    if (posts.length === 1) throw new Error('response lost');
    return { id: 'private' };
  } };
  const attempt = { current: null };
  const input = { name: 'Evening', questions: ['Music'], visibility: 'LISTED' };
  await assert.rejects(createOrRetryTemplate(client, input, attempt));
  await createOrRetryTemplate(client, { ...input, visibility: 'PRIVATE' }, attempt);
  assert.deepEqual(posts.map(post => post.templateInput.visibility), ['LISTED', 'PRIVATE']);
  assert.notEqual(posts[0].idempotencyKey, posts[1].idempotencyKey);
});

test('a restart preserves the create key and tag set even alongside an unreadable draft', async () => {
  const journal = new Map();
  jest.doMock('@/secure-local-storage', () => ({ encryptedStorage: {
    getAllKeys: async () => [...journal.keys()], getItem: async key => journal.get(key),
    setItem: async (key, value) => journal.set(key, value), removeItem: async key => journal.delete(key),
  } }));
  const { storeDraft, recoverDrafts, clearTemplateDrafts } = require('../src/features/templates/library/template-recovery');
  const draft = { title: 'Party', description: '', tags: ['music'], destination: 'PRIVATE',
    questions: [{ id: 'one', prompt: 'Sound?', position: 0 }] };
  const input = { name: draft.title, tagIds: new Set(draft.tags), visibility: 'PRIVATE', questions: ['Sound?'] };
  const posts = [];
  const client = { async createTemplate(request) {
    posts.push(request);
    if (posts.length === 1) throw new Error('lost');
    return { id: 'saved' };
  } };
  const attempt = { current: null };
  await storeDraft('other', 'one', { draft, attempt: null });
  await storeDraft('owner', 'broken', { draft: {}, attempt: null });
  await storeDraft('owner', 'broken-retry', { draft, attempt: { key: 'missing-input' } });
  await storeDraft('owner', 'broken-tags', { draft, attempt: { key: 'invalid-tags', input: { ...input, tagIds: 'music' } } });
  await assert.rejects(createOrRetryTemplate(client, input, attempt,
    () => storeDraft('owner', 'one', { draft, attempt: attempt.current })), /lost/);
  const { failed, result } = await recoverDrafts('owner');
  assert.equal(failed, true);
  assert.equal(result.length, 1);
  assert.equal(await createOrRetryTemplate(client, input, { current: result[0].attempt }), 'saved');
  assert.deepEqual(posts[1], posts[0]);
  await clearTemplateDrafts('owner');
  assert.equal(journal.size, 1);
  assert.equal((await recoverDrafts('other')).result.length, 1);
});
