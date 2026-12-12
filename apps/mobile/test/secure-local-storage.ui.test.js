import assert from 'node:assert/strict';
import { memoryStorage } from './memory-storage';

const records = new Map();
const secure = new Map();
let locked = false;
jest.doMock('@react-native-async-storage/async-storage', () => ({ __esModule: true, default: {
  ...memoryStorage(records),
  multiGet: async keys => keys.map(key => [key, records.get(key) ?? null]),
} }));
jest.doMock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: async key => secure.get(key),
  setItemAsync: async (key, value, options) => {
    if (locked) throw Error('locked');
    assert.equal(options.keychainAccessible, 1);
    secure.set(key, value);
  },
}));

// Exercise authenticated encryption through the Expo interface in the Node test environment.
jest.doMock('expo-crypto', () => {
  const { randomBytes, createCipheriv, createDecipheriv } = jest.requireActual('node:crypto');
  class Key {
    constructor(bytes) { this.bytes = bytes; }
    static async generate(size) { return new Key(randomBytes(size / 8)); }
    static async import(value, encoding) { return new Key(Buffer.from(value, encoding)); }
    async encoded(encoding) { return this.bytes.toString(encoding); }
  }
  return {
    AESKeySize: { AES256: 256 }, AESEncryptionKey: Key,
    AESSealedData: { fromCombined: data => Buffer.from(data, 'base64') },
    async aesEncryptAsync(data, key, options) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key.bytes, iv);
      cipher.setAAD(options.additionalData);
      const bytes = Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
      return { combined: async encoding => bytes.toString(encoding) };
    },
    async aesDecryptAsync(data, key, options) {
      const cipher = createDecipheriv('aes-256-gcm', key.bytes, data.subarray(0, 12));
      cipher.setAAD(options.additionalData);
      cipher.setAuthTag(data.subarray(-16));
      return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]);
    },
  };
});

function loadStorage() {
  jest.resetModules();
  return require('../src/secure-local-storage.ts').encryptedStorage;
}

beforeEach(() => {
  records.clear();
  secure.clear();
  locked = false;
});

const draft = JSON.stringify({ title: 'Private draft 🖼️', friendIds: ['one', 'two'] });

test('reopens after restart and rejects a different account key or modified journal', async () => {
  const store = loadStorage();
  await store.setItem('draft-A', draft);
  const sealed = records.get('draft-A');
  assert.match(sealed, /^v1:/);
  assert.ok(!sealed.includes('Private draft'));
  assert.equal(secure.size, 1);
  const restarted = loadStorage();
  assert.equal(await restarted.getItem('draft-A'), draft);
  records.set('draft-B', sealed);
  await assert.rejects(restarted.getItem('draft-B'));
  records.set('draft-A', sealed.slice(0, 4) + (sealed[4] === 'A' ? 'B' : 'A') + sealed.slice(5));
  await assert.rejects(restarted.getItem('draft-A'));
});

test('failed key storage never writes new plaintext and retries legacy migration after unlock', async () => {
  const store = loadStorage();
  locked = true;
  records.set('legacy', draft);
  assert.equal(await store.getItem('legacy'), draft);
  assert.equal(records.get('legacy'), draft);
  await assert.rejects(store.setItem('new', draft), /locked/);
  assert.ok(!records.has('new'));
  locked = false;
  assert.equal(await store.getItem('legacy'), draft);
  assert.match(records.get('legacy'), /^v1:/);
});

test('a cleanup migration cannot restore a deleted record or overwrite a newer draft', async () => {
  const store = loadStorage();
  records.set('job', draft);
  records.set('draft', draft);
  await Promise.all([store.multiGet(['draft', 'job']), store.removeItem('job'), store.setItem('draft', 'new')]);
  assert.ok(!records.has('job'));
  assert.equal(await store.getItem('draft'), 'new');
});
