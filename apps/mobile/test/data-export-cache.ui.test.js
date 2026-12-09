import assert from 'node:assert/strict';
jest.doMock('expo-crypto', () => ({ randomUUID: () => '59e70308-ac24-43ec-879d-6d10060fc199' }));
let cache;
jest.doMock('expo-file-system', () => {
  class Directory {
    constructor(_parent, name) { this.name = name; }
    get exists() { return cache.has(this.name); }
    create() { cache.set(this.name, this); }
    delete() { cache.delete(this.name); }
  }
  class File {
    constructor(directory, name) { this.name = name; this.directory = directory; }
    create() { this.directory.file = this; }
  }
  return { Directory, File, Paths: { cache: { list: () => [...cache.values()] } } };
});

const { cleanInterruptedDataExports, withDataExportFile } = require('../src/data-export-cache.ts');
const { Directory, File } = require('expo-file-system');

test('launch removes interrupted export directories and leaves live transfers and other cache entries', async () => {
  cache = new Map();
  const interrupted = new Directory(null, 'data-export-08844607-ed4a-4b79-9a97-e3a305a07c74');
  const unrelatedDirectory = new Directory(null, 'data-export-unrelated');
  const unrelatedFile = new File(null, 'data-export-3125631b-380d-4350-9c4c-f7395f6ba8bb');
  interrupted.create();
  unrelatedDirectory.create();
  cache.set(unrelatedFile.name, unrelatedFile);

  await withDataExportFile(async file => {
    assert.equal(file.name, 'how-u-liking-data.zip');
    cleanInterruptedDataExports();
    assert.equal(interrupted.exists, false);
    assert.equal(file.directory.exists, true);
  });
  assert.deepEqual([...cache.values()], [unrelatedDirectory, unrelatedFile]);
});

test('a failed transfer removes its partial ZIP and preserves the transfer error', async () => {
  cache = new Map();
  const failure = new Error('transfer interrupted');
  await assert.rejects(withDataExportFile(async () => { throw failure; }), cause => cause === failure);
  assert.equal(cache.size, 0);
});
