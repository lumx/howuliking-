/* global jest, test, expect, beforeEach */
import { memoryStorage } from './memory-storage';
import assert from 'node:assert/strict';

const saved = new Map();
const devices = new Map();
let online, available, permission, allowed, current, token, tokenReads, uploads, invalidations;
const fixture = {
  storage: memoryStorage(saved),
  isApiSessionCurrent: id => id === current,
  pushPermission: async prompt => permission ? permission(prompt) : allowed ? 'allowed' : 'denied',
  pushToken: async () => { tokenReads++; return token; },
  invalidatePushToken: async () => { invalidations++; },
  api: {
    async deviceStatus(id, session) {
      assert.ok(online);
      return { available, registered: devices.get(id)?.session === session };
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

jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: fixture.storage }));
jest.doMock("expo-crypto", () => ({ randomUUID: jest.requireActual("node:crypto").randomUUID }));
jest.doMock("@/api", () => ({
  createApiConfiguration: config => config, signOutConfiguration: logoutToken => ({ logoutToken }),
  isApiSessionCurrent: fixture.isApiSessionCurrent,
}));
jest.doMock("@howuliking/api-client", () => ({
  ActivityApi: class {
    constructor(config) { this.config = config; }
    getDeviceStatus({ id }) { return fixture.api.deviceStatus(id, this.config.sessionId); }
    registerDevice({ id, deviceInput }) {
      assert.equal(deviceInput.supportsModeration, true);
      assert.equal(deviceInput.supportsRoundDelivery, true);
      return fixture.api.registerDevice(id, deviceInput.fcmToken, this.config.sessionId);
    }
    unregisterDevice({ id }, options) {
      return this.config.logoutToken ? fixture.api.unregisterDevice(id, this.config.logoutToken, options.signal)
        : fixture.api.removeDevice(id, this.config.sessionId);
    }
  },
}));
jest.doMock("@/client-policy", () => ({ requestDeadlines: {signOutStepMs:5000} }));
jest.doMock("@/push-platform", () => {
  const {pushToken, pushPermission, invalidatePushToken} = fixture
  return { pushEnabled: true, pushToken, pushPermission, invalidatePushToken };
});
const { phoneSubscription, unregisterPushDevice } = require('../src/push.ts');

beforeEach(() => {
  saved.clear(); devices.clear();
  current = 'session'; permission = undefined; available = allowed = online = true; token = 'one'; tokenReads = uploads = invalidations = 0;
});
function phone(owner = 'owner') {
  let state;
  const controller = phoneSubscription(owner, current, current, value => { state = value; });
  return { sync: controller.sync, close: controller.close, get state() { return state; } };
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

test('a first-run offer waits for opt-in before prompting the OS or reading a token', async () => {
  let requests = 0;
  permission = prompt => {
    if (prompt) requests++;
    return requests ? 'allowed' : 'undetermined';
  };
  let offers = 0;
  const offer = () => { offers++; };
  const app = phone();
  await app.sync();
  available = false;
  await app.sync(undefined, offer);
  assert.equal(app.state, 'unavailable');
  assert.equal(offers, 0);
  available = true;
  await app.sync(undefined, offer);
  assert.equal(app.state, 'off');
  assert.equal(offers, 1);
  assert.equal(requests, 0);
  assert.equal(tokenReads, 0);
  assert.equal(uploads, 0);
  await app.sync(true);
  assert.equal(app.state, 'on');
  assert.equal(requests, 1);
  assert.equal(tokenReads, 1);
  assert.equal(uploads, 1);
  await app.sync(false);
  await phone().sync(undefined, offer);
  assert.equal(requests, 1);
  assert.equal(offers, 1);
  assert.equal(devices.size, 0);
});

test('keeping notifications off leaves a new installation unsubscribed across relaunch', async () => {
  let offers = 0;
  const offer = () => { offers++; };
  const first = phone();
  await first.sync(undefined, offer);
  assert.equal(first.state, 'off');
  first.close();
  await phone().sync(undefined, offer);
  assert.equal(offers, 1);
  assert.equal(tokenReads, 0);
  assert.equal(uploads, 0);
});

test('denial survives relaunch and a different account must confirm an existing OS grant', async () => {
  let requests = 0;
  permission = prompt => {
    if (prompt) requests++;
    return requests ? 'denied' : 'undetermined';
  };
  let offers = 0;
  const offer = () => { offers++; };
  const first = phone();
  await first.sync(undefined, offer);
  assert.equal(first.state, 'off');
  assert.equal(requests, 0);
  await first.sync(true);
  assert.equal(first.state, 'blocked');
  assert.equal(tokenReads, 0);
  assert.equal(uploads, 0);
  first.close();
  await phone().sync(undefined, offer);
  assert.equal(requests, 1);
  current = 'other session';
  permission = () => 'allowed';
  const second = phone('second');
  await second.sync(undefined, offer);
  await second.sync(undefined, offer);
  assert.equal(offers, 2);
  assert.equal(tokenReads, 0);
  assert.equal(second.state, 'off');
  await second.sync(true);
  assert.equal(second.state, 'on');
});

test('a grant returned after account switching cannot subscribe the departing account', async () => {
  permission = prompt => {
    if (!prompt) return 'undetermined';
    current = 'second session';
    return 'allowed';
  };
  await phone().sync(true);
  assert.equal(devices.size, 0);
  assert.equal(tokenReads, 0);
});

test('stalled unregister aborts at the deadline and retires only the departing token', async () => {
  jest.useFakeTimers();
  const first = phone();
  await first.sync(true);
  first.close();
  const [id] = devices.keys();
  const unregister = jest.fn((device, credential, signal) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
  }));
  fixture.api.unregisterDevice = unregister;
  try {
    const cleanup = unregisterPushDevice('owner', current, 'departing');
    await jest.advanceTimersByTimeAsync(4999);
    expect(unregister).toHaveBeenCalledWith(id, 'departing', expect.anything());
    const signal = unregister.mock.calls[0][2];
    assert.equal(signal.aborted, false);
    current = 'next-session';
    const next = phone('next-owner');
    const sync = next.sync();
    await jest.advanceTimersByTimeAsync(1);
    await Promise.all([cleanup, sync]);
    assert.equal(signal.aborted, true);
    assert.equal(invalidations, 1);
    assert.equal(tokenReads, 1);
    assert.equal(next.state, 'off');
    assert.equal(uploads, 1);
    next.close();
  } finally {
    delete fixture.api.unregisterDevice;
  }
});
