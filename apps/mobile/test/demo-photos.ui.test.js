import assert from 'node:assert/strict';

const files = new Map();
const fixture = {
  files, failCopyTo: undefined, preparation: [],
  File: class File {
    constructor(base, name) {
      this.uri = name === undefined ? base : String(base) + '/' + name;
      this.name = this.uri.split('/').at(-1);
    }
    get exists() { return files.has(this.uri); }
    async copy(destination) {
      if (destination.name.endsWith(fixture.failCopyTo ?? '/never')) throw new Error('Copy failed');
      if (!this.exists || destination.exists) throw new Error('Copy precondition failed');
      files.set(destination.uri, files.get(this.uri));
    }
    delete() {
      if (!files.delete(this.uri)) throw new Error('Already missing');
    }
  },
};
jest.doMock("expo-crypto", () => {
  const { createHash } = require("node:crypto");
  return { CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (algorithm, value) => createHash(algorithm).update(value).digest('hex') };
});
jest.doMock("expo-file-system", () => {
  const File = fixture.File;
  return { File, Paths: { document: {
      toString() { return 'file:///document'; },
      list() { return [...fixture.files.keys()].filter(uri => uri.startsWith('file:///document/')).map(uri => new File(uri)); },
    } } };
});
jest.doMock("@/features/rounds/round-draft", () => {
  function draftPhoto(owner, name) {
    if (!name) return;
    const file = new fixture.File('file:///document', 'round-' + owner + '-' + name);
    return file.exists ? file : undefined;
    }
  return { draftPhoto };
});
jest.doMock("@/prepare-photo", () => {
  class PhotoPreparationError extends Error {}
  function deletePhotoFile(file) { try { file?.delete(); } catch {} }
  async function preparePhoto(...args) {
      fixture.preparation.push(args);
      const file = new fixture.File('file:///cache/detail.jpg');
      const thumbnail = new fixture.File('file:///cache/thumbnail.jpg');
      fixture.files.set(file.uri, 'detail');
      fixture.files.set(thumbnail.uri, 'thumbnail');
      return { file, thumbnail };
    }
  return { PhotoPreparationError, deletePhotoFile, preparePhoto };
});
const { clearDemoRoundPhotos, demoRoundPhoto, saveDemoRoundPhotos } = require('../src/demo-photos.ts');

test('saving a demo photo renders both variants locally and leaves the durable copies across reads', async () => {
  files.clear();
  fixture.preparation.length = 0;
  files.set('file:///document/round-me-source.jpg', 'source');
  const draft = { idempotencyKey: 'draft', photoName: 'source.jpg', photoFrame: { zoom: 2 },
    photoOverlays: [{ text: 'Pizza' }] };
  const saved = await saveDemoRoundPhotos('me', draft);
  assert.match(saved.id, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  assert.deepEqual(fixture.preparation, [[
    'file:///document/round-me-source.jpg', 'ROUND', draft.photoFrame, undefined, draft.photoOverlays,
    { renderLocalThumbnail: true },
  ]]);
  const detail = demoRoundPhoto(saved.id);
  const thumbnail = demoRoundPhoto(saved.id, true);
  assert.equal(files.get(detail.uri), 'detail');
  assert.equal(files.get(thumbnail.uri), 'thumbnail');
  assert.equal(files.has('file:///cache/detail.jpg'), false);
  assert.equal(files.has('file:///cache/thumbnail.jpg'), false);
  assert.equal(files.get('file:///document/round-me-source.jpg'), 'source');
  saved.discardPhotos();
  assert.equal(files.has(detail.uri), false);
  assert.equal(files.has(thumbnail.uri), false);
  assert.equal(files.get('file:///document/round-me-source.jpg'), 'source');
});

test('a failed second copy leaves the legacy draft intact and the retry replaces only prior demo outputs', async () => {
  files.clear();
  fixture.preparation.length = 0;
  const detail = 'file:///document/round-me-detail.jpg';
  const thumbnail = 'file:///document/round-me-thumbnail.jpg';
  const unrelated = 'file:///document/round-another-source.jpg';
  files.set(detail, 'old detail');
  files.set(thumbnail, 'old thumbnail');
  files.set(unrelated, 'unrelated');
  const draft = { idempotencyKey: 'legacy', photoDetailName: 'detail.jpg', photoThumbnailName: 'thumbnail.jpg' };
  fixture.failCopyTo = '-thumbnail.jpg';
  try {
    await assert.rejects(saveDemoRoundPhotos('me', draft), /Copy failed/);
  } finally { fixture.failCopyTo = undefined; }
  assert.deepEqual([...files.keys()], [detail, thumbnail, unrelated]);
  assert.equal(fixture.preparation.length, 0);
  const first = await saveDemoRoundPhotos('me', draft);
  files.delete(demoRoundPhoto(first.id, true).uri);
  const retry = await saveDemoRoundPhotos('me', draft);
  assert.equal(retry.id, first.id);
  assert.equal(files.get(demoRoundPhoto(retry.id).uri), 'old detail');
  assert.equal(files.get(demoRoundPhoto(retry.id, true).uri), 'old thumbnail');
  assert.equal(files.get(unrelated), 'unrelated');
  clearDemoRoundPhotos();
  assert.deepEqual([...files.keys()], [detail, thumbnail, unrelated]);
});
