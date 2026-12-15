import assert from 'node:assert/strict';

jest.doMock("expo-file-system", () => {
  const {File, Paths} = globalThis.photoFixture
  return { File, Paths };
});
jest.doMock("@/secure-local-storage", () => ({ encryptedStorage: globalThis.photoFixture.storage }));
jest.doMock("@/photo-uploads", () => ({ discardUploadFiles: () => {}, stopPhotoTransfer: () => {} }));
jest.doMock("@/photo-framing", () => ({ isPhotoFrame: value => Boolean(value && typeof value.sourceRevision === "string" && typeof value.shape === "string") }));

class File {
  constructor(name) { this.name = name; this.exists = true; }
  delete() { this.exists = false; }
}
const Paths = { document: { list: () => [] }, cache: { list: () => [] } };
const storage = {};
globalThis.photoFixture = { File, Paths, storage };
const { cleanInterruptedPhotoUploads, readRoundDraft, saveRoundDraft, clearRoundDraft, roundUploadStorageKey } = require('../src/features/rounds/round-draft.ts');

test('reopening an untouched legacy draft clears only the automatic questions', async () => {
  const defaults = ['Overall', 'Creativity', 'Would try again'].map((prompt, position) => ({ id: `default-${position}`, prompt, position }));
  const original = { title: '', step: 'moment', idempotencyKey: 'draft', friendIds: [], groupIds: [], questions: defaults };
  async function reopen(change) {
    storage.getItem = async () => JSON.stringify({ ...original, ...change });
    return (await readRoundDraft('account')).questions;
  }
  assert.deepEqual(await reopen({}), []);
  for (const change of [{ title: 'Work in progress' }, { pendingPrompt: 'Flavor?' }, { step: 'send' }, { publishPending: true }]) {
    assert.deepEqual(await reopen(change), defaults);
  }
  for (const questions of [defaults.slice(1), [...defaults].reverse(), [{ ...defaults[0], prompt: 'Flavor?' }, ...defaults.slice(1)],
    defaults.map(question => ({ ...question, id: 'template-' + question.position }))]) {
    assert.deepEqual(await reopen({ questions }), questions);
  }
});

test('startup removes abandoned avatars and preserves both legacy variants for every pending round', async () => {
  const [first, second, orphan, fresh] = [1, 2, 3, 4].map((n) => `00000000-0000-4000-a000-00000000000${n}`);
  const variant = (key, name) => new File(`photo-upload-${key}-${name}.jpg`);
  const inUse = [first, second].flatMap((key) => [variant(key, 'DETAIL'), variant(key, 'THUMBNAIL')]);
  const legacyAvatar = variant(orphan, 'DETAIL');
  const cachedAvatar = variant(orphan, 'DETAIL');
  const draft = new File('round-account-source.heic');
  const cacheOther = new File('unrelated.jpg');
  const documents = [...inUse, legacyAvatar, draft];
  Paths.document.list = () => [...documents];
  Paths.cache.list = () => [cachedAvatar, cacheOther];
  storage.getAllKeys = async () => {
    documents.push(variant(fresh, 'DETAIL'));
    return [roundUploadStorageKey('one'), roundUploadStorageKey('two'), 'unrelated'];
  };
  storage.multiGet = async (keys) => {
    assert.deepEqual(keys, [roundUploadStorageKey('one'), roundUploadStorageKey('two')]);
    return [[keys[0], JSON.stringify({ key: first })], [keys[1], JSON.stringify({ key: second })]];
  };

  await cleanInterruptedPhotoUploads();

  assert.equal(legacyAvatar.exists, false);
  assert.equal(cachedAvatar.exists, false);
  assert.ok([...inUse, draft, cacheOther, documents.at(-1)].every((file) => file.exists));
});

test('an unreadable pending job leaves durable photos for recovery', async () => {
  const detail = new File('photo-upload-00000000-0000-4000-a000-000000000001-DETAIL.jpg');
  Paths.document.list = () => [detail];
  Paths.cache.list = () => [];
  const key = roundUploadStorageKey('one');
  storage.getAllKeys = async () => [key];
  storage.multiGet = async () => [[key, '{}']];
  await cleanInterruptedPhotoUploads();
  assert.ok(detail.exists);
  storage.multiGet = async () => [[key, '{']];
  await assert.rejects(cleanInterruptedPhotoUploads(), SyntaxError);
  assert.ok(detail.exists);
});

test('startup keeps the applied framing and removes sources and variants abandoned before Apply committed', async () => {
  const account = 'one';
  const first = '00000000-0000-4000-a000-000000000001';
  const second = '00000000-0000-4000-a000-000000000002';
  const files = (id) => [new File(`round-${account}-${id}.jpg`),
    ...['detail', 'thumbnail'].map(variant => new File(`round-${account}-prepared-${id}-${variant}.jpg`))];
  const saved = files(first);
  const abandoned = files(second);
  const metadata = { photoName: saved[0].name, photoDetailName: saved[1].name, photoThumbnailName: saved[2].name };
  Paths.document.list = () => [...saved, ...abandoned];
  Paths.cache.list = () => [];
  storage.getAllKeys = async () => ['hul-round-draft-one'];
  storage.multiGet = async ([key]) => [[key, JSON.stringify(metadata)]];
  await cleanInterruptedPhotoUploads();
  assert.ok(saved.every(file => file.exists));
  assert.ok(abandoned.every(file => !file.exists));
});

test('queued edits share the newest snapshot, but reads, commits and clears preserve ordering', async () => {
  const writes = [];
  const values = new Map();
  storage.setItem = async (key, value) => { writes.push(JSON.parse(value).title); values.set(key, value); };
  storage.getItem = async key => values.get(key);
  storage.removeItem = async key => { writes.push('clear'); values.delete(key); };
  Paths.document.list = Paths.cache.list = () => [];
  const edit = (title, account = 'one', mode = 'edit') => saveRoundDraft(account, {
    title, step: 'moment', idempotencyKey: 'draft', friendIds: [], groupIds: [], questions: [],
  }, mode);
  const first = edit('a');
  const second = edit('ab');
  assert.equal(first, second);
  const read = readRoundDraft('one');
  const more = [edit('abc'), edit('commit', 'one', 'commit'), edit('new'), clearRoundDraft('one'), edit('another', 'two')];
  assert.equal((await read).title, 'ab');
  await Promise.all([first, ...more]);
  assert.deepEqual(writes.filter(title => title !== 'another'), ['ab', 'abc', 'commit', 'new', 'clear']);
  assert.equal(await readRoundDraft('one'), undefined);
  assert.equal((await readRoundDraft('two')).title, 'another');
});

test('a failed coalesced write rejects every caller and permits retry', async () => {
  storage.setItem = async () => { throw new Error('Storage unavailable'); };
  const draft = { idempotencyKey: 'same' };
  const writes = [saveRoundDraft('one', draft, 'edit'), saveRoundDraft('one', draft, 'edit')];
  await Promise.all(writes.map(write => assert.rejects(write, /Storage unavailable/)));
  storage.setItem = async () => {};
  await saveRoundDraft('one', draft, 'edit');
});
