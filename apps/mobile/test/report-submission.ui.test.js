import assert from 'node:assert/strict';

jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {
    getItem: async k => storage.get(k), setItem: async (k,v) => storage.set(k,v), removeItem: async k => storage.delete(k)
  } }));
jest.doMock("expo-crypto", () => {
  const { createHash } = require("node:crypto");
  return { randomUUID: jest.requireActual("node:crypto").randomUUID, CryptoDigestAlgorithm: {SHA256:'sha256'}, digestStringAsync: async (alg, s) => createHash(alg).update(s).digest('hex') };
});
jest.doMock("../src/api", () => ({
  createApiConfiguration: ({ sessionId }) => new (require('@howuliking/api-client').Configuration)({
    basePath: 'https://api.example.test',
    fetchApi: async (url, init) => {
      assert.equal(url, 'https://api.example.test/v1/reports');
      assert.equal(init.method, 'POST');
      assert.equal(sessionId, 'session');
      await deliver(JSON.parse(init.body), new Headers(init.headers).get('Idempotency-Key'));
      return new Response(null, { status: 204 });
    },
  }),
}));
const { submitSafetyReport } = require('../src/report-submission.ts');
test('lost acknowledgment reuses its key across concurrent retries and a cold start', async () => {
  globalThis.storage = new Map();
  const keys = [];
  globalThis.deliver = async (_body, key) => {
    keys.push(key);
    if (keys.length === 1) throw new TypeError('Offline');
  };
  const input = ['account', 'session', 'ROUND', 'target', 'Private explanation'];
  await assert.rejects(submitSafetyReport(...input));
  assert.doesNotMatch(JSON.stringify([...storage]), /Private explanation|target/);
  let reloaded;
  jest.isolateModules(() => { reloaded = require('../src/report-submission.ts'); });
  await Promise.all([reloaded.submitSafetyReport(...input), reloaded.submitSafetyReport(...input)]);
  assert.deepEqual(keys, [keys[0], keys[0]]);
  assert.equal(storage.size, 0);
  await submitSafetyReport(...input);
  assert.notEqual(keys[2], keys[0]);
});

test('a report retry preserves its category and a changed category gets a separate key', async () => {
  globalThis.storage = new Map();
  const calls = [];
  globalThis.deliver = async ({ category }, key) => {
    calls.push({ category, key });
    if (calls.length === 1) throw new TypeError('Offline');
  };
  const input = ['account', 'session', 'ROUND', 'target', ''];
  await assert.rejects(submitSafetyReport(...input, 'SAFETY_THREAT'));
  await submitSafetyReport(...input, 'PHOTO_WITHOUT_PERMISSION');
  await submitSafetyReport(...input, 'SAFETY_THREAT');
  assert.equal(calls[2].key, calls[0].key);
  assert.notEqual(calls[1].key, calls[0].key);
  assert.deepEqual(calls.map(call => call.category), ['SAFETY_THREAT', 'PHOTO_WITHOUT_PERMISSION', 'SAFETY_THREAT']);
});

test('a photo report uses the round target and the photo flag on the wire', async () => {
  globalThis.storage = new Map();
  globalThis.deliver = async (body, key) => {
    assert.ok(key);
    assert.deepEqual(body, { targetType: 'ROUND', targetId: 'target', reason: '', roundPhoto: true, category: 'PHOTO_WITHOUT_PERMISSION' });
  };
  await submitSafetyReport('account', 'session', 'PHOTO', 'target', '', 'PHOTO_WITHOUT_PERMISSION');
});
