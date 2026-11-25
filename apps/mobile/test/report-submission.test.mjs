import assert from 'node:assert/strict';
import test from 'node:test';
import { registerProvider } from './provider-fixture.mjs';

registerProvider('report-submission.ts', {
  '@react-native-async-storage/async-storage': `export default {
    getItem: async k => storage.get(k), setItem: async (k,v) => storage.set(k,v), removeItem: async k => storage.delete(k)
  };`,
  'expo-crypto': `import {createHash} from 'node:crypto'; export {randomUUID} from 'node:crypto';
    export const CryptoDigestAlgorithm = {SHA256:'sha256'}, digestStringAsync = async (alg, s) => createHash(alg).update(s).digest('hex');`,
  './api': 'export const api = {report: (...args) => deliver(...args)};',
});
const { submitSafetyReport } = await import('../src/report-submission.ts');
test('lost acknowledgment reuses its key across concurrent retries and a cold start', async () => {
  globalThis.storage = new Map();
  const keys = [];
  globalThis.deliver = async (_type, _id, _reason, _session, key) => {
    keys.push(key);
    if (keys.length === 1) throw new TypeError('Offline');
  };
  const input = ['account', 'session', 'ROUND', 'target', 'Private explanation'];
  await assert.rejects(submitSafetyReport(...input));
  assert.doesNotMatch(JSON.stringify([...storage]), /Private explanation|target/);
  const reloaded = await import('../src/report-submission.ts?restart');
  await Promise.all([reloaded.submitSafetyReport(...input), reloaded.submitSafetyReport(...input)]);
  assert.deepEqual(keys, [keys[0], keys[0]]);
  assert.equal(storage.size, 0);
  await submitSafetyReport(...input);
  assert.notEqual(keys[2], keys[0]);
});
