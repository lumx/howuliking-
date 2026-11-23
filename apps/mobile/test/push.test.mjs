import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

const saved = new Map();
const devices = new Map();
let online, allowed, current, token, tokenReads, uploads, invalidations;
const fixture = globalThis.pushTest = {
  storage: {
    getItem: async key => saved.get(key) ?? null,
    setItem: async (key, value) => saved.set(key, value),
    removeItem: async key => saved.delete(key),
  },
  isApiSessionCurrent: id => id === current,
  pushPermission: async () => allowed ? 'allowed' : 'denied',
  pushToken: async () => { tokenReads++; return token; },
  invalidatePushToken: async () => { invalidations++; },
  api: {
    async deviceStatus(id, session) {
      assert.ok(online);
      return { available: true, registered: devices.get(id)?.session === session };
    },
    async registerDevice(id, value, session) {
      assert.ok(online);
      uploads++;
      devices.set(id, { session, token: value });
    },
    async removeDevice(id, session) {
      assert.ok(online);
      if (devices.get(id)?.session === session) devices.delete(id);
    },
  },
};
const modules = {
  '@react-native-async-storage/async-storage': 'export default globalThis.pushTest.storage',
  'expo-crypto': 'export {randomUUID} from "node:crypto"',
  '@/api': 'export const {api, isApiSessionCurrent} = globalThis.pushTest',
  '@/client-policy': 'export const requestDeadlines = {signOutStepMs:5000}',
  '@/push-platform': 'export const pushEnabled = true; export const {pushToken, pushPermission, invalidatePushToken} = globalThis.pushTest',
};
register('data:text/javascript,' + encodeURIComponent(`
  const modules = ${JSON.stringify(modules)};
  export function resolve(specifier, context, next) {
    if (!Object.hasOwn(modules, specifier)) return next(specifier, context);
    return { url: 'data:text/javascript,' + encodeURIComponent(modules[specifier]), shortCircuit: true };
  }
`));
const { phoneSubscription } = await import('../src/push.ts');

test.beforeEach(() => {
  saved.clear(); devices.clear();
  current = 'session'; allowed = online = true; token = 'one'; tokenReads = uploads = invalidations = 0;
});
function phone(owner = 'owner') {
  let state;
  const controller = phoneSubscription(owner, current, current, value => { state = value; });
  return { ...controller, get state() { return state; } };
}

test('relaunch retries an offline withdrawal without retrieving a refreshed token', async () => {
  const first = phone();
  await first.sync(true);
  assert.equal(first.state, 'on');
  online = false;
  await first.sync(false);
  assert.equal(first.state, 'removing');
  first.close();
  const relaunched = phone();
  await relaunched.sync();
  assert.equal(relaunched.state, 'removing');
  online = true;
  await relaunched.sync();
  assert.equal(relaunched.state, 'off');
  assert.equal(devices.size, 0);
  assert.equal(tokenReads, 1);
});

test('a legacy ID requires owner confirmation and a switched account starts off', async () => {
  saved.set('hul-fcm-device-id', 'legacy');
  const first = phone();
  await first.sync();
  assert.equal(first.state, 'off');
  assert.equal(tokenReads, 0);
  assert.equal(invalidations, 1);
  assert.equal(saved.has('hul-fcm-device-id'), false);
  // Upgrade a different installation whose registration does belong to this account.
  saved.set('hul-fcm-device-id', 'legacy');
  devices.set('legacy', { session: current, token });
  await first.sync();
  assert.equal(first.state, 'on');
  token = 'two';
  await first.sync();
  assert.equal(devices.get('legacy').token, 'two');
  assert.equal(uploads, 2);
  current = 'next';
  const second = phone('second');
  await second.sync();
  await first.sync();
  assert.equal(second.state, 'off');
  assert.equal(uploads, 2);
});

test('permission revocation removes the device, and restoring permission requires a new opt-in', async () => {
  const app = phone();
  await app.sync(true);
  allowed = false;
  await app.sync();
  assert.equal(app.state, 'blocked');
  assert.equal(devices.size, 0);
  allowed = true;
  await app.sync();
  assert.equal(app.state, 'off');
  assert.equal(tokenReads, 1);
});

test('an ambiguous registration is confirmed on reconnect and a removed subscription stays off', async () => {
  const original = fixture.api.registerDevice;
  fixture.api.registerDevice = async (...args) => {
    await original(...args);
    throw new Error('Response lost');
  };
  const app = phone();
  try { await app.sync(true); } finally { fixture.api.registerDevice = original; }
  assert.equal(app.state, 'enabling');
  assert.equal(devices.size, 1);
  await app.sync();
  assert.equal(app.state, 'on');
  assert.equal(uploads, 1);
  assert.equal(devices.size, 1);
  devices.clear();
  await app.sync();
  assert.equal(app.state, 'off');
});

test('an offline withdrawal of a legacy device survives the next ownership check', async () => {
  saved.set('hul-fcm-device-id', 'legacy');
  devices.set('legacy', { session: current, token });
  const app = phone();
  online = false;
  await app.sync(false);
  assert.equal(app.state, 'removing');
  app.close();
  online = true;
  const relaunched = phone();
  await relaunched.sync();
  await relaunched.sync();
  assert.equal(relaunched.state, 'off');
  assert.equal(tokenReads, 0);
  assert.equal(devices.size, 0);
});
