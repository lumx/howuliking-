import assert from 'node:assert/strict';
import { register } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';

const bridges = {
  expo: 'export const requireNativeModule = () => globalThis.uploadFixture.android',
  'expo-crypto': 'export const CryptoDigestAlgorithm = {}, digest = async () => new Uint8Array(32)',
  'expo-file-system': 'export const {File, Paths} = globalThis.uploadFixture',
  'react-native': 'export const {Platform} = globalThis.uploadFixture',
  '@/haptics': 'export const playHaptic = kind => globalThis.uploadFixture.signal?.(kind)',
  '@/api': 'export const api = globalThis.uploadFixture.api, isApiSessionCurrent = () => true',
  '@/diagnostic-events': 'export const beginDiagnostic = () => undefined, diagnosticEpoch = () => undefined',
  '@/prepare-photo': 'export const deletePhotoFile = () => {}, preparePhoto = () => {}; export class PhotoPreparationError extends Error {}',
};
register('data:text/javascript,' + encodeURIComponent(`
  const bridges = ${JSON.stringify(bridges)};
  export function resolve(name, context, next) {
    if (!Object.hasOwn(bridges, name)) return next(name, context);
    return { url: 'data:text/javascript,' + encodeURIComponent(bridges[name]), shortCircuit: true };
  }`));

const fixture = globalThis.uploadFixture = {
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
const { RoundPhotoTransfers, stopPhotoTransfer, uploadDraftPhoto } = await import('../src/photo-uploads.ts');
const key = '00000000-0000-4000-a000-000000000001';
const job = (urls, remaining = 60_000) => ({
  id: 'original-reservation', status: 'UPLOADING', uploadUntil: new Date(Date.now() + remaining),
  transfers: urls.map(([variant, url]) => ({ variant, url, headers: {} })),
});

test('an uncertain PUT checks staging before resending only the missing variant, including while its sibling is in flight', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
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
  t.mock.timers.tick(2_500);
  assert.equal(transfers.needsReservation(first), true);
  transfers.sendMissing(job([['DETAIL', 'fresh-detail'], ['THUMBNAIL', 'fresh-thumbnail']]), key);
  await setImmediate();
  assert.deepEqual(puts, ['first-detail', 'first-thumbnail', 'fresh-detail']);
  assert.equal(transfers.needsReservation(first), false);

  thumbnail.reject(new TypeError('Response lost after staging'));
  await setImmediate();
  t.mock.timers.tick(2_500);
  assert.equal(transfers.needsReservation(first), true);
  transfers.sendMissing(job([]), key);
  assert.equal(transfers.needsReservation(first), false);
  assert.deepEqual(transfers.failedVariants, []);
  assert.equal(puts.length, 3);
});

test('HTTP retries back off and stop after three retries, at expiry, or on a permanent response', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  const responses = [408, 429, 503, 502];
  fixture.put = async () => ({ status: responses.shift() });
  const first = job([['DETAIL', 'signed-detail']]);
  const transfers = new RoundPhotoTransfers();
  transfers.sendMissing(first, key);
  await setImmediate();
  for (const wait of [2_500, 5_000, 10_000]) {
    t.mock.timers.tick(wait - 1);
    assert.equal(transfers.needsReservation(first), false);
    t.mock.timers.tick(1);
    assert.equal(transfers.needsReservation(first), true);
    transfers.sendMissing(first, key);
    await setImmediate();
  }
  assert.equal(responses.length, 0);
  assert.deepEqual(transfers.failedVariants, ['DETAIL']);
  t.mock.timers.tick(15_000);
  assert.equal(transfers.needsReservation(first), false);

  for (const [status, remaining] of [[403, 60_000], [503, 2_000]]) {
    const latest = job([['DETAIL', 'signed-detail']], remaining);
    const resumed = new RoundPhotoTransfers();
    fixture.put = async () => ({ status });
    resumed.sendMissing(latest, key);
    await setImmediate();
    t.mock.timers.tick(10_000);
    assert.deepEqual(resumed.failedVariants, ['DETAIL']);
    assert.equal(resumed.needsReservation(latest), false);
  }
});

test('restarting reconciliation observes the active PUT and cancellation stops it without retrying', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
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
  t.mock.timers.tick(10_000);
  assert.deepEqual(resumed.failedVariants, ['DETAIL']);
  assert.equal(resumed.needsReservation(first), false);
});

test('Android enqueues unique work once and leaves transient retries to WorkManager', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  fixture.Platform.OS = 'android';
  t.after(() => { fixture.Platform.OS = 'ios'; });
  const work = [];
  fixture.android = { enqueue: async (name) => { work.push(name); } };
  const first = job([['DETAIL', 'signed-detail'], ['THUMBNAIL', 'signed-thumb']]);
  const transfers = new RoundPhotoTransfers();
  transfers.sendMissing(first, key);
  await setImmediate();
  t.mock.timers.tick(20_000);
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

test('Android reads bytes from unique background work and older native builds can fall back to a spinner', async (t) => {
  fixture.Platform.OS = 'android';
  t.after(() => { fixture.Platform.OS = 'ios'; });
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

test('draft upload polls while native PUTs are stalled, cancels at the deadline and does not publish', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 });
  const calls = [], effects = [], stages = [], puts = [], cancelled = [];
  const status = { ...job([['DETAIL', 'detail'], ['THUMBNAIL', 'thumbnail']], 120_000), id: 'draft-only' };
  fixture.api.reserveMediaUpload = async (id, input) => { calls.push([id, input]); return status; };
  fixture.api.mediaUpload = async () => ({ ...status, transfers: undefined });
  fixture.signal = kind => effects.push(kind);
  fixture.put = (url, signal) => new Promise((_resolve, reject) => {
    puts.push(url);
    signal.addEventListener('abort', () => { cancelled.push(url); reject(Error('stopped')); });
  });
  const file = new fixture.File('file:///draft', 'crop.jpg');
  try {
    const upload = uploadDraftPhoto(key, file, file, 'session', new AbortController().signal, stage => stages.push(stage));
    const timedOut = assert.rejects(upload, /Retry to check/);
    await setImmediate();
    assert.deepEqual(puts, ['detail', 'thumbnail']);
    assert.deepEqual(effects, ['upload']);
    assert.equal(calls[0][1].kind, 'ROUND');
    assert.equal(calls[0][1].round, undefined);
    t.mock.timers.tick(91_000);
    await timedOut;
    assert.deepEqual(cancelled, puts);
    assert.deepEqual(stages, ['uploading']);
    assert.equal(calls.length, 1);
    fixture.api.reserveMediaUpload = async id => { assert.equal(id, key); return { status: 'SUCCEEDED', assetId: 'approved' }; };
    assert.equal(await uploadDraftPhoto(key, file, file, 'session', new AbortController().signal, () => {}), 'approved');
    assert.equal(puts.length, 2);
  } finally { delete fixture.signal; }
});
