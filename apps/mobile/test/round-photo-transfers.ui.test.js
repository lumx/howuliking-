import { afterTest } from './mount-provider';
import assert from 'node:assert/strict';

import { setImmediate } from 'node:timers/promises';

jest.doMock("expo", () => ({ requireNativeModule: () => fixture.android }));
jest.doMock("expo-crypto", () => ({ CryptoDigestAlgorithm: {}, digest: async () => new Uint8Array(32) }));
jest.doMock("expo-file-system", () => {
  const {File, Paths} = fixture
  return { File, Paths };
});
jest.doMock("react-native", () => {
  const {Platform} = fixture
  return { Platform };
});
jest.doMock("@/haptics", () => ({ playHaptic: kind => fixture.signal?.(kind) }));
jest.doMock("@/api", () => ({ createApiConfiguration: config => config, isApiSessionCurrent: () => true }));
jest.doMock("@howuliking/api-client", () => ({ MediaApi: class {
  reserveMediaUpload(input) { return fixture.api.reserveMediaUpload(input); }
} }));
jest.doMock("@/diagnostic-events", () => ({ beginDiagnostic: () => undefined, diagnosticEpoch: () => undefined }));
jest.doMock("@/prepare-photo", () => {
  class PhotoPreparationError extends Error {}
  return { deletePhotoFile: () => {}, preparePhoto: () => fixture.prepare(), PhotoPreparationError };
});

const fixture = {
  api: {},
  Paths: { document: 'file:///documents' },
  Platform: { OS: 'ios' },
  File: class {
    constructor(directory, name) { this.uri = directory + '/' + name; this.exists = true; }
    async bytes() { return new Uint8Array(10); }
    createUploadTask(url, { signal, onProgress }) {
      return { uploadAsync: () => fixture.put(url, signal, onProgress) };
    }
  },
};
const { prepareUpload, processAvatar, RoundPhotoTransfers, stopPhotoTransfer } = require('../src/photo-uploads.ts');
const key = '00000000-0000-4000-a000-000000000001';
const job = (urls, remaining = 60_000) => ({
  id: 'original-reservation', status: 'UPLOADING', uploadUntil: new Date(Date.now() + remaining),
  transfers: urls.map(([variant, url]) => ({ variant, url, headers: {} })),
});

test('a new round caches only its detail and uploads just that JPEG', async () => {
  const signals = [];
  fixture.signal = kind => signals.push(kind);
  const copies = [];
  const thumbnailCrop = { x: 0.25, y: 0, width: 0.5, height: 1 };
  const source = new fixture.File('file:///cache', 'prepared.jpg');
  source.copy = async target => { copies.push(target.uri); };
  fixture.prepare = async () => ({ file: source, thumbnailCrop });
  const round = { title: 'Dinner' };
  const prepared = await prepareUpload(source.uri, key, round);
  assert.deepEqual(copies, [`file:///documents/photo-upload-${key}-DETAIL.jpg`]);
  assert.deepEqual(prepared.input.thumbnailCrop, thumbnailCrop);
  assert.equal(prepared.input.thumbnail, undefined);
  assert.deepEqual(prepared.input.round, round);

  const puts = [];
  fixture.put = async url => { puts.push(url); return { status: 200 }; };
  const status = job([['DETAIL', 'signed-detail']]);
  const transfers = new RoundPhotoTransfers();
  transfers.sendMissing(status, key);
  await setImmediate();
  assert.deepEqual(puts, ['signed-detail']);
  assert.deepEqual(signals, []);
  assert.equal(await transfers.percentUploaded(status.id, prepared.input), 100);
});

test('an uncertain PUT checks staging before resending only the missing variant, including while its sibling is in flight', async () => {
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: 1_000 });
  const thumbnail = Promise.withResolvers();
  const puts = [];
  fixture.put = async (url) => {
    puts.push(url);
    if (url === 'first-detail') throw new TypeError('Connection lost');
    if (url === 'first-thumbnail') return thumbnail.promise;
    return { status: 200 };
  };
  const transfers = new RoundPhotoTransfers();
  const first = job([['DETAIL', 'first-detail'], ['THUMBNAIL', 'first-thumbnail']]);
  transfers.sendMissing(first, key);
  await setImmediate();
  assert.equal(transfers.needsReservation(first), false);
  jest.advanceTimersByTime(2_500);
  assert.equal(transfers.needsReservation(first), true);
  transfers.sendMissing(job([['DETAIL', 'fresh-detail'], ['THUMBNAIL', 'fresh-thumbnail']]), key);
  await setImmediate();
  assert.deepEqual(puts, ['first-detail', 'first-thumbnail', 'fresh-detail']);
  assert.equal(transfers.needsReservation(first), false);

  thumbnail.reject(new TypeError('Response lost after staging'));
  await setImmediate();
  jest.advanceTimersByTime(2_500);
  assert.equal(transfers.needsReservation(first), true);
  transfers.sendMissing(job([]), key);
  assert.equal(transfers.needsReservation(first), false);
  assert.deepEqual(transfers.failedVariants, []);
  assert.equal(puts.length, 3);
});

test('HTTP retries back off and stop after three retries, at expiry, or on a permanent response', async () => {
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: 1_000 });
  const responses = [408, 429, 503, 502];
  fixture.put = async () => ({ status: responses.shift() });
  const first = job([['DETAIL', 'signed-detail']]);
  const transfers = new RoundPhotoTransfers();
  transfers.sendMissing(first, key);
  await setImmediate();
  for (const wait of [2_500, 5_000, 10_000]) {
    jest.advanceTimersByTime(wait - 1);
    assert.equal(transfers.needsReservation(first), false);
    jest.advanceTimersByTime(1);
    assert.equal(transfers.needsReservation(first), true);
    transfers.sendMissing(first, key);
    await setImmediate();
  }
  assert.equal(responses.length, 0);
  assert.deepEqual(transfers.failedVariants, ['DETAIL']);
  jest.advanceTimersByTime(15_000);
  assert.equal(transfers.needsReservation(first), false);

  for (const [status, remaining] of [[403, 60_000], [503, 2_000]]) {
    const latest = job([['DETAIL', 'signed-detail']], remaining);
    const resumed = new RoundPhotoTransfers();
    fixture.put = async () => ({ status });
    resumed.sendMissing(latest, key);
    await setImmediate();
    jest.advanceTimersByTime(10_000);
    assert.deepEqual(resumed.failedVariants, ['DETAIL']);
    assert.equal(resumed.needsReservation(latest), false);
  }
});

test('restarting reconciliation observes the active PUT and cancellation stops it without retrying', async () => {
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: 1_000 });
  let puts = 0;
  fixture.put = (url, signal) => new Promise((resolve, reject) => {
    puts++;
    signal.addEventListener('abort', () => reject(new Error('Cancelled')));
  });
  const first = job([['DETAIL', 'signed-detail']]);
  const transfers = new RoundPhotoTransfers();
  transfers.sendMissing(first, key);
  const resumed = new RoundPhotoTransfers();
  resumed.sendMissing(first, key);
  assert.equal(puts, 1);
  await stopPhotoTransfer(first.id);
  await setImmediate();
  jest.advanceTimersByTime(10_000);
  assert.deepEqual(resumed.failedVariants, ['DETAIL']);
  assert.equal(resumed.needsReservation(first), false);
});

test('Android enqueues unique work once and leaves transient retries to WorkManager', async () => {
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: 1_000 });
  fixture.Platform.OS = 'android';
  afterTest(() => { fixture.Platform.OS = 'ios'; });
  const work = [];
  fixture.android = { enqueue: async (name) => { work.push(name); } };
  const first = job([['DETAIL', 'signed-detail'], ['THUMBNAIL', 'signed-thumb']]);
  const transfers = new RoundPhotoTransfers();
  transfers.sendMissing(first, key);
  await setImmediate();
  jest.advanceTimersByTime(20_000);
  assert.equal(transfers.needsReservation(first), false);
  assert.deepEqual(work, ['photo-upload-original-reservation-DETAIL', 'photo-upload-original-reservation-THUMBNAIL']);
});

const sizes = { detail: { byteLength: 900 }, thumbnail: { byteLength: 100 } };

test('iOS progress combines actual bytes and counts a variant already staged on resume', async () => {
  const put = Promise.withResolvers();
  let report;
  fixture.put = (_url, _signal, onProgress) => {
    report = onProgress;
    return put.promise;
  };
  const status = job([['THUMBNAIL', 'resumed-thumbnail']]);
  const transfers = new RoundPhotoTransfers();
  transfers.sendMissing(status, key);
  assert.equal(await transfers.percentUploaded(status.id, sizes), 90);
  report({ bytesSent: 45, totalBytes: 100 });
  assert.equal(await transfers.percentUploaded(status.id, sizes), 94);
  put.resolve({ status: 200 });
  await setImmediate();
  assert.equal(await transfers.percentUploaded(status.id, sizes), 100);
});

test('Android reads bytes from unique background work and older native builds can fall back to a spinner', async () => {
  fixture.Platform.OS = 'android';
  afterTest(() => { fixture.Platform.OS = 'ios'; });
  const status = job([['DETAIL', 'signed-detail'], ['THUMBNAIL', 'signed-thumb']]);
  const names = [];
  fixture.android = { uploadedBytes: async (name) => {
    names.push(name);
    return name.endsWith('DETAIL') ? 450 : 100;
  } };
  const transfers = new RoundPhotoTransfers();
  assert.equal(await transfers.percentUploaded(status.id, sizes), 55);
  assert.deepEqual(names, ['photo-upload-original-reservation-DETAIL', 'photo-upload-original-reservation-THUMBNAIL']);
  fixture.android = {};
  assert.equal(await transfers.percentUploaded(status.id, sizes), undefined);
});

test('avatar confirmation pulses once per successful reservation and stays silent on rejection', async () => {
  const signals = [];
  fixture.signal = kind => signals.push(kind);
  const upload = { key, input: { kind: 'AVATAR' } };
  fixture.api.reserveMediaUpload = async () => ({ id: 'rejected', status: 'FAILED', errorCode: 'PHOTO_FLAGGED' });
  await assert.rejects(processAvatar(upload, 'session'), { code: 'PHOTO_FLAGGED' });
  assert.deepEqual(signals, []);
  fixture.api.reserveMediaUpload = async () => ({ id: 'avatar', status: 'SUCCEEDED', assetId: 'approved' });
  assert.equal(await processAvatar(upload, 'session'), 'approved');
  assert.equal(await processAvatar(upload, 'session'), 'approved');
  assert.deepEqual(signals, ['upload']);
});
