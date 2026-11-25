import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { registerProvider } from './provider-fixture.mjs';

const root = mkdtempSync(join(tmpdir(), 'template-library-'));
registerProvider('phone-templates.ts', {
  'expo-crypto': "export { randomUUID } from 'node:crypto';",
  './api': 'export const createApiConfiguration = () => ({});',
  '@howuliking/api-client': `
    export class ResponseError extends Error {}
    export class DiscoveryApi { recordTemplateSave(input) { return globalThis.recordReceipt(input); } }`,
  'expo-file-system': `
    import fs from 'node:fs';
    import path from 'node:path';
    export const Paths = { document: ${JSON.stringify(root)} };
    class Entry {
      constructor(base, ...parts) { this.path = path.join(base.path ?? base, ...parts); }
      get name() { return path.basename(this.path); }
      get exists() { return fs.existsSync(this.path); }
      delete() { fs.rmSync(this.path, {recursive: true}); }
    }
    export class Directory extends Entry {
      create() { fs.mkdirSync(this.path, {recursive:true}); }
      list() { return fs.readdirSync(this.path).map(name => new File(this, name)); }
    }
    export class File extends Entry {
      writeSync(text) { fs.writeFileSync(this.path,text); }
      textSync() { return fs.readFileSync(this.path, 'utf8'); }
      rename(name) { fs.renameSync(this.path,path.join(path.dirname(this.path),name)); }
    }`,
});
const { phoneTemplate, savePhoneCopy, syncReceipt, readPhoneLibrary, clearPhoneTemplates } =
  await import('../src/phone-templates.ts');

test('two offline saves retain one ordered account-scoped snapshot and recover a pending receipt', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }));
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
  globalThis.recordReceipt = async input => assert.deepEqual(input, { shareId: 'token' });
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

test('damaged files do not hide healthy templates or prevent save receipts', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }));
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
});
