import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

const bridges = {
  'expo-file-system': 'export const {File, Paths} = globalThis.photoFixture',
  '@react-native-async-storage/async-storage': 'export default globalThis.photoFixture.storage',
  '@/photo-uploads': 'export const discardUploadFiles = () => {}, stopPhotoTransfer = () => {}',
  '@/photo-ink': `export * from ${JSON.stringify(import.meta.resolve('../src/photo-ink.ts'))};`,
  '@/photo-framing': 'export const isPhotoFrame = value => Boolean(value && typeof value.sourceRevision === "string" && typeof value.shape === "string")',
  '@/round-deadline': `export * from ${JSON.stringify(import.meta.resolve('../src/round-deadline.ts'))};`,
  '@/photo-overlays': `export * from ${JSON.stringify(import.meta.resolve('../src/photo-overlays.ts'))};`,
};
register('data:text/javascript,' + encodeURIComponent(`
  const bridges = ${JSON.stringify(bridges)};
  export function resolve(name, context, next) {
    if (!Object.hasOwn(bridges, name)) return next(name, context);
    return { url: 'data:text/javascript,' + encodeURIComponent(bridges[name]), shortCircuit: true };
  }`));

class File {
  constructor(name) { this.name = name; this.exists = true; }
  delete() { this.exists = false; }
}
const Paths = { document: { list: () => [] }, cache: { list: () => [] } };
const storage = {};
globalThis.photoFixture = { File, Paths, storage };
const { cleanInterruptedPhotoUploads, readRoundDraft, roundUploadStorageKey } = await import('../src/round-draft.ts');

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
