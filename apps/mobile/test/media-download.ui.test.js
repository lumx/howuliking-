import assert from 'node:assert/strict';
jest.mock('@/api', () => ({ fetchMedia: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => String(Math.random()) }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { list: () => [] } },
  File: class {
    static files = new Set();
    constructor(_, uri) { this.uri = uri; }
    create() { this.constructor.files.add(this.uri); }
    writableStream() { return this.uri; }
    delete() { this.constructor.files.delete(this.uri); }
  },
}));
const { fetchMedia } = require('@/api');
const { File } = require('expo-file-system');
const { readMedia, clearAuthenticatedImageCache } = require('../src/media-download');

test('concurrent authorized readers share a file until the final reader leaves', async () => {
  const write = jest.fn(destination => destination());
  fetchMedia.mockResolvedValue({ ok: true, pipeBodyTo: write });
  const a = new AbortController();
  const b = new AbortController();
  const first = readMedia('cover', 'one', a.signal);
  const second = readMedia('cover', 'one', b.signal);
  a.abort();
  assert.equal(fetchMedia.mock.calls[0][2].aborted, false);
  const files = await Promise.all([first, second, readMedia('cover', 'two', b.signal),
    readMedia('cover', 'one', b.signal, 'THUMBNAIL'), readMedia('cover', 'one', b.signal, undefined, 'link')]);
  assert.equal(files[0], files[1]);
  assert.equal(new Set(files).size, 4);
  assert.equal(write.mock.calls.length, 4);
  fetchMedia.mockResolvedValueOnce({ ok: false });
  await assert.rejects(readMedia('cover', 'one', b.signal));
  assert.equal(fetchMedia.mock.calls.length, 5);
  assert.equal(File.files.size, 4);
  const last = readMedia('cover', 'one', b.signal);
  b.abort();
  assert.equal(fetchMedia.mock.calls[5][2].aborted, true);
  await assert.rejects(last);
  assert.equal(File.files.size, 0);
});

test('logout invalidates a stream even when the native write completes late', async () => {
  const write = Promise.withResolvers();
  fetchMedia.mockResolvedValueOnce({ ok: true, pipeBodyTo: () => write.promise });
  const result = readMedia('round', 'old', new AbortController().signal);
  await Promise.resolve();
  clearAuthenticatedImageCache();
  write.resolve();
  await assert.rejects(result);
  assert.equal(File.files.size, 0);
});
