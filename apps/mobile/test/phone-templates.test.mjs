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
const { phoneTemplate, savePhoneCopy, syncReceipt, recoverPhoneTemplates, phoneTemplates, clearPhoneTemplates } =
  await import('../src/phone-templates.ts');

test('two offline saves retain one ordered account-scoped snapshot and recover a pending receipt', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }));
  globalThis.recordReceipt = async () => { throw new TypeError('Offline'); };
  const source = { shareId: 'token', name: 'Night', questions: ['Music', 'Food'],
    listing: { id: 'edition', tagIds: ['night'], description: 'An evening' } };
  const id = await savePhoneCopy('A', 'session-A', source);
  assert.equal(await savePhoneCopy('A', 'session-A', source), id);
  assert.equal(phoneTemplates('A').length, 1);
  assert.equal(phoneTemplates('B').length, 0);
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
  recoverPhoneTemplates('A');
  assert.equal(phoneTemplate('A', id).title, 'Night');
  writeFileSync(journal, JSON.stringify({ ...template, title: 'Recovered' }));
  recoverPhoneTemplates('A');
  assert.equal(phoneTemplate('A', id).title, 'Recovered');
  await savePhoneCopy('B', 'session-B', source);
  clearPhoneTemplates('A');
  assert.equal(phoneTemplates('A').length, 0);
  assert.equal(phoneTemplates('B').length, 1);
});
