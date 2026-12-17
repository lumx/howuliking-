import { afterTest } from './mount-provider';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'template-library-'));
jest.doMock("expo-crypto", () => ({ randomUUID: jest.requireActual("node:crypto").randomUUID }));
jest.doMock("../src/api", () => ({ createApiConfiguration: () => ({}) }));
jest.doMock("@howuliking/api-client", () => {
  class ResponseError extends Error {}
  class TemplateEditsApi { updateTemplateInteraction(input) { return globalThis.recordReceipt(input); } }
  return { ResponseError, TemplateEditsApi };
});
jest.doMock("expo-file-system", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  class Entry {
      constructor(base, ...parts) { this.path = path.join(base.path ?? base, ...parts); }
      get name() { return path.basename(this.path); }
      get exists() { return fs.existsSync(this.path); }
      delete() { fs.rmSync(this.path, {recursive: true}); }
    }
  class Directory extends Entry {
      create() { fs.mkdirSync(this.path, {recursive:true}); }
      list() { return fs.readdirSync(this.path).map(name => new File(this, name)); }
    }
  class File extends Entry {
      writeSync(text) { fs.writeFileSync(this.path,text); }
      textSync() { return fs.readFileSync(this.path, 'utf8'); }
      text() { return fs.promises.readFile(this.path, 'utf8'); }
      rename(name) { fs.renameSync(this.path,path.join(path.dirname(this.path),name)); }
    }
  return { Paths: { document: root }, Directory, File };
});
const { phoneTemplate, savePhoneCopy, syncReceipt, readPhoneLibrary, loadPhoneLibrary, clearPhoneTemplates } =
  require('../src/features/templates/phone-templates.ts');

test('two offline saves retain one ordered account-scoped snapshot and recover a pending receipt', async () => {
  afterTest(() => rmSync(root, { recursive: true, force: true }));
  globalThis.recordReceipt = async () => { throw new TypeError('Offline'); };
  const source = { shareId: 'token', name: 'Night', questions: ['Music', 'Food'],
    listing: { id: 'edition', tagIds: ['night'], description: 'An evening' } };
  const id = await savePhoneCopy('A', 'session-A', source);
  assert.equal(await savePhoneCopy('A', 'session-A', source), id);
  assert.equal(readPhoneLibrary('A').items.length, 1);
  assert.equal(readPhoneLibrary('B').items.length, 0);
  const template = phoneTemplate('A', id);
  assert.equal(template.pendingReceipt, true);
  assert.deepEqual(template.questions.map(q => q.prompt), source.questions);
  globalThis.recordReceipt = async input => assert.deepEqual(input, { shareId: 'token', templateInteraction: { saved: true } });
  await syncReceipt('A', 'session-A', template);
  assert.equal(phoneTemplate('A', id).pendingReceipt, false);
  const updated = { ...source, questions: ['Food', 'Music'] };
  const updatedId = await savePhoneCopy('A', 'session-A', updated);
  assert.notEqual(updatedId, id);
  assert.deepEqual(phoneTemplate('A', id).questions.map(q => q.prompt), source.questions);
  assert.deepEqual(phoneTemplate('A', updatedId).questions.map(q => q.prompt), updated.questions);
  const receipts = [];
  globalThis.recordReceipt = async input => receipts.push(input.shareId);
  assert.equal(await savePhoneCopy('A', 'session-A', { ...updated, shareId: 'new-token' }), updatedId);
  assert.deepEqual(receipts, ['new-token']);
  assert.equal(phoneTemplate('A', updatedId).sourceShareId, 'new-token');
  const journal = join(root, 'templates', 'A', id + '.pending');
  writeFileSync(journal, '{');
  assert.equal(phoneTemplate('A', id).title, 'Night');
  writeFileSync(journal, JSON.stringify({ ...template, title: 'Recovered' }));
  assert.equal(phoneTemplate('A', id).title, 'Recovered');
  await savePhoneCopy('B', 'session-B', source);
  clearPhoneTemplates('A');
  assert.equal(readPhoneLibrary('A').items.length, 0);
  assert.equal(readPhoneLibrary('B').items.length, 1);
});

test('damaged files do not hide healthy templates or prevent save receipts', async () => {
  afterTest(() => rmSync(root, { recursive: true, force: true }));
  globalThis.recordReceipt = async () => { throw new TypeError('Offline'); };
  const id = await savePhoneCopy('A', 'session-A', { shareId: 'share', name: 'Night', questions: ['Music?'],
    listing: { id: 'edition', tagIds: [] } });
  const dir = join(root, 'templates', 'A');
  writeFileSync(join(dir, 'damaged.json'), '{');
  writeFileSync(join(dir, 'wrong.json'), JSON.stringify({ ...phoneTemplate('A', id), id: 'wrong', questions: [null] }));
  writeFileSync(join(dir, 'unfinished.pending'), 'null');
  const library = readPhoneLibrary('A');
  assert.deepEqual(library.unreadable.sort(), ['damaged', 'unfinished', 'wrong']);
  assert.deepEqual(library.items.map(row => row.id), [id]);
  assert.equal(phoneTemplate('A', 'wrong'), undefined);
  const receipts = [];
  globalThis.recordReceipt = async ({shareId}) => receipts.push(shareId);
  for (const item of library.items) await syncReceipt('A', 'session-A', item);
  assert.deepEqual(receipts, ['share']);
  assert.equal(phoneTemplate('A', id).pendingReceipt, false);
  assert.equal(readPhoneLibrary('A').unreadable.length, 3);

  writeFileSync(join(dir, id + '.pending'), JSON.stringify({ ...phoneTemplate('A', id), title: 'Recovered asynchronously' }));
  const request = new AbortController();
  const asyncLibrary = await loadPhoneLibrary('A', request.signal);
  assert.deepEqual(asyncLibrary.unreadable.sort(), library.unreadable);
  assert.equal(asyncLibrary.items[0].title, 'Recovered asynchronously');
  assert.equal(phoneTemplate('A', id).title, 'Recovered asynchronously');
  const abortedLibrary = loadPhoneLibrary('A', request.signal);
  request.abort();
  assert.equal(await abortedLibrary, undefined);
});
