import { memoryStorage } from './memory-storage';
import assert from 'node:assert/strict';
import { mountProvider } from './mount-provider';

import { act } from 'react';

// Render the provider with React. Device storage, app state, and server responses are fixtures.

jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: fixture.storage }));
jest.doMock("expo-crypto", () => ({ randomUUID: jest.requireActual("node:crypto").randomUUID }));
jest.doMock("@/secure-local-storage", () => ({ encryptedStorage: {
  getItem: key => fixture.storage.getItem(key),
  setItem: (key, value) => fixture.storage.setItem(key, value),
  removeItem: key => fixture.storage.removeItem(key),
} }));
jest.doMock("react-native", () => ({ AppState: {get currentState() {return fixture.appState ?? "background"}, addEventListener:(_, listener) => { fixture.reconcile = listener; return {remove(){}} }} }));
jest.doMock("@/api", () => ({ createApiConfiguration: config => config, isApiSessionCurrent: () => true }));
jest.doMock("@howuliking/api-client", () => ({
  MediaApi: class {
    constructor({ sessionId }) { this.session = sessionId; }
    reserveMediaUpload({ idempotencyKey, mediaUploadInput }) {
      return fixture.api.reserveMediaUpload(idempotencyKey, mediaUploadInput, this.session);
    }
    getMediaUpload({ id }) { return fixture.api.mediaUpload(id, this.session); }
    cancelMediaUpload({ id }) { return fixture.api.cancelMediaUpload(id, this.session); }
  },
  RoundsApi: class {
    constructor({ sessionId }) { this.session = sessionId; }
    getPublishedRound({ idempotencyKey }) { return fixture.api.publishedRound(idempotencyKey, this.session); }
  },
}));
jest.doMock("@/state", () => ({ useSession: () => ({user:{id:"account"}, sessionId:"session", demoMode: fixture.demoMode}) }));
jest.doMock("@/product-analytics", () => {
  const begin = () => () => {};
  return { useProductAnalytics: () => ({begin}) };
});
jest.doMock("@/diagnostic-events", () => ({ beginDiagnostic: () => ({finish: event => fixture.events.push(event)}) }));
jest.doMock("@/api-errors", () => ({ accessDenialStatus: error => error.status, describeApiError: async (error, fallback) => ({...error, message:fallback}) }));
jest.doMock("@/prepare-photo", () => {
  class PhotoPreparationError extends Error {}
  return { PhotoPreparationError };
});
jest.doMock("@/features/rounds/round-draft", () => ({ readRoundDraft: async () => JSON.parse(saved.get('draft') ?? 'null'), roundReceiptStorageKey: () => 'receipt', roundUploadStorageKey: () => 'job', draftPhoto: (id, name) => name && ({uri:'file:///' + name}), saveRoundDraft: (id, draft) => fixture.storage.setItem('draft', JSON.stringify(draft)), clearRoundDraft: () => fixture.storage.removeItem('draft'), clearPendingRoundUpload: () => fixture.storage.removeItem('job') }));
jest.doMock("@/photo-uploads", () => {
  class PhotoProcessingError extends Error {}
  class RoundPhotoTransfers {
      failedVariants = [];
      started = false;
      needsReservation() { return !this.started; }
      percentUploaded() { return fixture.percent?.(); }
      sendMissing() { this.started = true; fixture.puts++; }
    }
  return { signalUploadSuccess: id => fixture.signals.push(id), discardUploadFiles: (key) => fixture.discarded.push(key), failedPhotoTransfers: async () => fixture.failedVariants, stopPhotoTransfer: async () => {}, prepareUpload: (...args) => fixture.prepareUpload(...args), prepareUploadFromFiles: (...args) => fixture.prepareUploadFromFiles(...args), uploadPending: ({status}) => ['UPLOADING','PROCESSING'].includes(status), PhotoProcessingError, RoundPhotoTransfers };
});

const saved = new Map();
const fixture = {
  api: { reserveMediaUpload: async () => ({ id: 'job-id', status: 'UPLOADING' }) },
  puts: 0, signals: [], events: [], failedVariants: [], discarded: [],
  prepareUpload: async (uri, key, round) => ({ input: { kind: 'ROUND', detail: { byteLength: 10, sha256: 'digest' }, round } }),
  prepareUploadFromFiles: async (detail, thumbnail, key, round) => ({ input: { kind: 'ROUND', detail: { byteLength: 10, sha256: 'digest' }, round } }),
  storage: memoryStorage(saved),
};
const { RoundUploadProvider, roundPhotoProgress, useRoundUpload } = require('../src/round-upload.tsx');
const mount = () => mountProvider(RoundUploadProvider, useRoundUpload);

const draft = { photoName: 'source.jpg', title: 'Food', questions: [{ prompt: 'Taste' }],
  friendIds: [], groupIds: ['group'], idempotencyKey: 'publish-key' };

test('Send saves the photo edits and voting duration before preparing, then reserves the prepared round', async () => {
  saved.clear();
  fixture.puts = 0;
  const photoFrame = { sourceRevision: 'photo', shape: 'wide', zoom: 1.5, rotation: 90, x: 0.3, y: 0.5,
    thumbX: 0.7, thumbY: 0.4 };
  const photoOverlays = [{ id: 'label', kind: 'text', text: 'Dinner', color: 'gold', x: 0.4, y: 0.6, scale: 1, rotation: 10 }];
  const edited = { ...draft, photoFrame, photoOverlays, votingDurationMinutes: 45 };
  const round = { publishKey: draft.idempotencyKey, title: draft.title, votingDurationMinutes: 45,
    audienceConfirmed: true, questions: ['Taste'], recipients: { friendIds: ['alice'], groupIds: [] } };
  const preparation = Promise.withResolvers();
  const reservation = Promise.withResolvers();
  let savedDraftAtPreparation;
  let savedJobAtPreparation;
  let savedJobAtReservation;
  const prepare = jest.spyOn(fixture, 'prepareUpload').mockImplementation((uri, key, queuedRound) => {
    savedDraftAtPreparation = saved.get('draft');
    savedJobAtPreparation = saved.get('job');
    return preparation.promise.then(() => ({ input: { kind: 'ROUND', round: queuedRound } }));
  });
  const reserve = jest.spyOn(fixture.api, 'reserveMediaUpload').mockImplementation(() => {
    savedJobAtReservation = saved.get('job');
    return reservation.promise;
  });
  const app = await mount();
  assert.equal(prepare.mock.calls.length, 0);
  await act(async () => app.state.start(edited, ['alice']));
  assert.equal(prepare.mock.calls.length, 1);
  const [uri, key, queuedRound, frame, overlays, advance] = prepare.mock.calls[0];
  assert.equal(uri, 'file:///source.jpg');
  assert.deepEqual(frame, photoFrame);
  assert.deepEqual(overlays, photoOverlays);
  assert.equal(queuedRound.votingDurationMinutes, round.votingDurationMinutes);
  assert.deepEqual(JSON.parse(savedDraftAtPreparation), edited);
  assert.deepEqual(JSON.parse(savedJobAtPreparation), { key, photoName: edited.photoName, photoFrame, photoOverlays, round });
  assert.deepEqual(roundPhotoProgress(app.state.progress), {
    label: 'Preparing photo…', stage: 'preparing', percent: 0, ringPercent: 0,
  });

  for (const percent of [25, 50, 75, 100]) {
    await act(async () => advance());
    assert.deepEqual(roundPhotoProgress(app.state.progress), {
      label: 'Preparing photo…', stage: 'preparing', percent, ringPercent: percent / 2,
    });
  }
  assert.equal(reserve.mock.calls.length, 0);
  assert.equal(fixture.puts, 0);
  await act(async () => preparation.resolve());
  assert.equal(reserve.mock.calls.length, 1);
  const [reservedKey, input] = reserve.mock.calls[0];
  assert.equal(reservedKey, key);
  assert.deepEqual(JSON.parse(JSON.stringify(input)), { kind: 'ROUND', round });
  assert.deepEqual(JSON.parse(savedJobAtReservation).prepared, { kind: 'ROUND', round });
  assert.deepEqual(roundPhotoProgress(app.state.progress), {
    label: 'Uploading photo…', stage: 'sending', percent: undefined, ringPercent: 50,
  });
  await act(async () => reservation.resolve({ id: 'job-id', status: 'UPLOADING' }));
  assert.equal(fixture.puts, 1);
});

test('cancelling while preparing keeps the edited draft and discards late outputs without reserving', async () => {
  saved.clear();
  fixture.puts = 0;
  fixture.discarded.length = 0;
  const preparation = Promise.withResolvers();
  const prepare = jest.spyOn(fixture, 'prepareUpload').mockImplementation(() => preparation.promise);
  const reserve = jest.spyOn(fixture.api, 'reserveMediaUpload').mockImplementation(async () => ({ id: 'job-id', status: 'UPLOADING' }));
  const edited = { ...draft, votingDurationMinutes: 45 };
  const app = await mount();
  await act(async () => app.state.start(edited, ['alice']));
  const [, key, round, , , advance] = prepare.mock.calls[0];
  await act(async () => advance());
  assert.equal(app.state.progress.percentPrepared, 25);
  await act(async () => app.state.cancel());
  const discardsBeforeCompletion = fixture.discarded.length;
  assert.equal(app.state.pending, false);

  await act(async () => {
    advance();
    preparation.resolve({ input: { kind: 'ROUND', round } });
  });
  assert.deepEqual(fixture.discarded.slice(discardsBeforeCompletion), [key]);
  assert.equal(app.state.progress, undefined);
  assert.equal(saved.has('job'), false);
  assert.deepEqual(JSON.parse(saved.get('draft')), edited);
  assert.equal(reserve.mock.calls.length, 0);
  assert.equal(fixture.puts, 0);
});

test('a draft with only saved derivatives sends and resumes the same prepared job after relaunch', async () => {
  saved.clear();
  fixture.puts = 0;
  const legacy = { ...draft, photoName: undefined, photoDetailName: 'detail.jpg', photoThumbnailName: 'thumb.jpg',
    closesAt: '2027-01-01T10:00:00.000Z' };
  const prepareSource = jest.spyOn(fixture, 'prepareUpload');
  const prepareFiles = jest.spyOn(fixture, 'prepareUploadFromFiles');
  const reserve = jest.spyOn(fixture.api, 'reserveMediaUpload').mockImplementation(async () => ({ id: 'job-id', status: 'UPLOADING' }));
  fixture.api.mediaUpload = async () => ({ id: 'job-id', status: 'PROCESSING' });
  const first = await mount();
  try {
    await act(async () => first.state.start(legacy, ['alice']));
    assert.equal(prepareSource.mock.calls.length, 0);
    assert.equal(prepareFiles.mock.calls.length, 1);
    const [detail, thumbnail, key, round] = prepareFiles.mock.calls[0];
    assert.equal(detail, 'file:///detail.jpg');
    assert.equal(thumbnail, 'file:///thumb.jpg');
    assert.equal(round.closesAt.toISOString(), legacy.closesAt);
    assert.equal(JSON.parse(saved.get('job')).key, key);
  } finally { await first.close(); }

  const relaunched = await mount();
  assert.equal(relaunched.state.progress.photoStage, 'checking');
  assert.equal(prepareSource.mock.calls.length, 0);
  assert.equal(prepareFiles.mock.calls.length, 1);
  assert.equal(reserve.mock.calls.length, 1);
  assert.equal(fixture.puts, 1);
});

test('first reservation freezes reviewed friends, and returning after TERMS_REQUIRED preserves editable group choices', async () => {
  saved.clear();
  let reservations = 0;
  fixture.api.reserveMediaUpload = async (key, input) => {
    reservations++;
    assert.equal(input.round.audienceConfirmed, true);
    assert.deepEqual(input.round.recipients, { friendIds: ['alice', 'bob'], groupIds: [] });
    throw { status: 403, code: 'TERMS_REQUIRED' };
  };
  const app = await mount();
  await act(async () => app.state.start(draft, ['alice', 'bob', 'alice']));
  assert.equal(app.state.progress.terminal, true);
  assert.equal(app.state.progress.code, 'TERMS_REQUIRED');
  await act(async () => app.state.cancel());
  assert.equal(app.state.pending, false);
  assert.equal(saved.has('job'), false);
  assert.deepEqual(JSON.parse(saved.get('draft')), draft);
  assert.equal(reservations, 1);
});

test('a lost status reply checks the original send and shows the receipt without another transfer', async () => {
  saved.clear();
  fixture.puts = 0;
  fixture.api.reserveMediaUpload = async () => ({ id: 'job-id', status: 'UPLOADING' });
  fixture.signals = [];
  let outcome = 'PROCESSING';
  fixture.api.mediaUpload = async (id) => {
    assert.equal(id, 'job-id');
    if (outcome === 'lost') throw new TypeError('Status response lost');
    return { id, status: outcome, roundId: outcome === 'SUCCEEDED' ? 'sent-round' : undefined };
  };
  const app = await mount();
  await act(async () => app.state.start(draft, ['alice']));
  await act(async () => fixture.reconcile('active'));
  assert.match(app.state.progress.message, /Checking photo before sharing/);
  outcome = 'lost';
  await act(async () => fixture.reconcile('active'));
  assert.equal(app.state.progress.recovery, 'check-delivery');
  assert.equal(app.state.progress.error, 'We couldn’t confirm whether your round was sent.');
  assert.equal(app.state.progress.outcome, 'unknown');
  assert.deepEqual(fixture.signals, []);
  outcome = 'SUCCEEDED';
  await act(async () => app.state.retry());
  assert.equal(app.state.roundId, 'sent-round');
  assert.equal(app.state.showReceipt, true);
  assert.equal(JSON.parse(saved.get('receipt')).id, 'sent-round');
  await act(async () => app.state.dismissReceipt());
  assert.equal(app.state.showReceipt, false);
  assert.equal(app.state.roundId, 'sent-round');
  assert.equal(JSON.parse(saved.get('receipt')).id, 'sent-round');
  assert.equal(fixture.puts, 1);
  assert.deepEqual(fixture.signals, ['job-id']);
  assert.equal(saved.has('job'), false);
});

test('a confirmed send can be opened from My rounds after relaunch and is cleared when viewed', async () => {
  saved.clear();
  const app = await mount();
  try {
    await act(async () => app.state.rememberResult({ id: 'sent-round', title: 'Food' }));
    assert.equal(app.state.roundId, 'sent-round');
  } finally { await app.close(); }

  const relaunched = await mount();
  assert.equal(relaunched.state.roundId, 'sent-round');
  assert.equal(relaunched.state.showReceipt, false);
  await act(async () => relaunched.state.clearResult());
  assert.equal(relaunched.state.roundId, undefined);
  assert.equal(saved.has('receipt'), false);
});

test('a confirmed audience change at reservation survives relaunch until the host reviews it', async () => {
  saved.clear();
  let reservations = 0;
  fixture.api.reserveMediaUpload = async () => {
    reservations++;
    throw { status: 409, code: 'AUDIENCE_CHANGED' };
  };
  const before = await mount();
  try {
    await act(async () => before.state.start(draft, ['alice', 'bob']));
    assert.equal(before.state.progress.code, 'AUDIENCE_CHANGED');
    assert.equal(before.state.progress.terminal, true);
    assert.equal(before.state.progress.outcome, 'rejected');
  } finally { await before.close(); }

  const after = await mount();
  assert.equal(after.state.progress.code, 'AUDIENCE_CHANGED');
  assert.equal(reservations, 1);
  await act(async () => after.state.cancel());
  assert.equal(after.state.pending, false);
  assert.deepEqual(JSON.parse(saved.get('draft')), draft);
});

test('resuming a confirmed missing transfer checks the same reservation and does not start a new send', async () => {
  saved.clear();
  fixture.puts = 0;
  const keys = [];
  const remaining = { id: 'job-id', status: 'UPLOADING', transfers: [{ variant: 'THUMBNAIL' }] };
  fixture.api.reserveMediaUpload = async (key) => { keys.push(key); return remaining; };
  fixture.api.mediaUpload = async () => remaining;
  const app = await mount();
  try {
    await act(async () => app.state.start(draft, ['alice']));
    fixture.failedVariants = ['THUMBNAIL'];
    await act(async () => fixture.reconcile('active'));
    assert.equal(app.state.progress.recovery, 'resume-upload');
    assert.equal(app.state.progress.error, 'Photo upload interrupted.');
    assert.equal(fixture.puts, 1);
    fixture.failedVariants = [];
    // A new reconciliation checks the status first, then requests the missing upload URLs.
    await act(async () => app.state.retry());
    assert.equal(new Set(keys).size, 1);
    assert.equal(fixture.puts, 2);
    assert.equal(JSON.parse(saved.get('job')).round.publishKey, draft.idempotencyKey);
  } finally { fixture.failedVariants = []; await app.close(); }
});

test('a pending send respects the server retry interval when the user taps Retry', async () => {
  saved.clear();
  let now = Date.now();
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  let reservations = 0;
  fixture.api.reserveMediaUpload = async () => {
    reservations++;
    throw { status: 429, retryAfterSeconds: 60 };
  };
  const app = await mount();
  await act(async () => app.state.start(draft, ['alice']));
  now += 59_999;
  await act(async () => app.state.retry());
  assert.equal(reservations, 1);
  now++;
  await act(async () => app.state.retry());
  assert.equal(reservations, 2);
});

test('lost cancellation responses survive relaunch and resolve either cancellation or publication without another PUT', async () => {
  for (const stateAfterRelaunch of ['CANCELLED', 'SUCCEEDED']) {
    saved.clear();
    fixture.puts = 0;
    fixture.events.length = 0;
    let status = 'UPLOADING';
    const response = () => ({ id: 'job-id', status, uploadUntil: new Date(Date.now() + 60_000),
      reservationTraceId: 'a'.repeat(32), roundId: status === 'SUCCEEDED' ? 'sent-round' : undefined });
    let reserves = 0;
    fixture.api.reserveMediaUpload = async () => { reserves++; return response(); };
    fixture.api.mediaUpload = async (id) => { assert.equal(id, 'job-id'); return response(); };
    fixture.api.cancelMediaUpload = async (id) => {
      assert.equal(id, 'job-id');
      assert.equal(JSON.parse(saved.get('job')).cancelRequested, true);
      throw new TypeError('Response lost');
    };
    const before = await mount();
    try {
      await act(async () => before.state.start(draft, ['alice']));
      assert.equal(fixture.puts, 1);
      await act(async () => before.state.cancel());
      assert.equal(before.state.progress.cancelling, true);
      assert.ok(before.state.progress.error);
    } finally { await before.close(); }
    status = stateAfterRelaunch;
    const after = await mount();
    try {
      assert.equal(after.state.pending, false);
      assert.equal(reserves, 1);
      assert.equal(fixture.puts, 1);
      assert.equal(saved.has('job'), false);
      assert.equal(saved.has('draft'), status === 'CANCELLED');
      assert.equal(after.state.roundId, response().roundId);
      assert.deepEqual(fixture.events.at(-1), { outcome: 'SUCCESS', traceId: 'a'.repeat(32) });
    } finally { await after.close(); }
  }
});

test('a late progress sample cannot overwrite the server processing stage', async () => {
  saved.clear();
  const reading = Promise.withResolvers();
  let percent = 45;
  fixture.percent = () => percent ?? reading.promise;
  fixture.appState = 'active';
  fixture.api.reserveMediaUpload = async () => ({ id: 'job-id', status: 'UPLOADING' });
  fixture.api.mediaUpload = async () => ({ id: 'job-id', status: 'PROCESSING' });
  const app = await mount();
  try {
    await act(async () => app.state.start(draft, ['alice']));
    assert.equal(app.state.progress.photoStage, 'uploading');
    assert.equal(app.state.progress.percentUploaded, 45);
    percent = undefined;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 270)); });
    await act(async () => fixture.reconcile('active'));
    assert.equal(app.state.progress.photoStage, 'checking');
    await act(async () => reading.resolve(100));
    assert.equal(app.state.progress.photoStage, 'checking');
    assert.equal(app.state.progress.percentUploaded, undefined);
  } finally {
    fixture.appState = undefined;
    fixture.percent = undefined;
    await app.close();
  }
});

test('upload bytes fill the bar and a full transfer waits for server confirmation and publication', async () => {
  jest.useFakeTimers({ doNotFake: ['Date', 'performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate'] });
  saved.clear();
  let percent = 0;
  let status = 'UPLOADING';
  fixture.appState = 'active';
  fixture.percent = async () => percent;
  fixture.api.reserveMediaUpload = async () => ({ id: 'job-id', status });
  fixture.api.mediaUpload = jest.fn(async () => ({ id: 'job-id', status, roundId: status === 'SUCCEEDED' ? 'round-id' : undefined }));
  const app = await mount();
  const report = async value => {
    percent = value;
    await act(async () => jest.advanceTimersByTime(250));
  };
  try {
    await act(async () => app.state.start(draft, ['alice']));
    assert.equal(app.state.progress.percentUploaded, 0);
    await report(47);
    assert.equal(app.state.progress.percentUploaded, 47);
    assert.equal(fixture.api.mediaUpload.mock.calls.length, 0);
    await report(100);
    assert.equal(fixture.api.mediaUpload.mock.calls.length, 1);
    await report(100);
    assert.equal(fixture.api.mediaUpload.mock.calls.length, 1);
    assert.equal(app.state.progress.photoStage, 'confirming');
    assert.equal(app.state.progress.percentUploaded, undefined);
    await act(async () => fixture.reconcile('active'));
    assert.equal(app.state.progress.photoStage, 'confirming');
    assert.equal(app.state.roundId, undefined);

    // A native retry can report fewer bytes while the same reservation is still open.
    await report(20);
    assert.equal(app.state.progress.photoStage, 'uploading');
    assert.equal(app.state.progress.percentUploaded, 20);
    await report(100);
    status = 'PROCESSING';
    await act(async () => fixture.reconcile('active'));
    assert.equal(app.state.progress.photoStage, 'checking');
    status = 'SUCCEEDED';
    await act(async () => fixture.reconcile('active'));
    assert.equal(app.state.roundId, 'round-id');
    assert.equal(app.state.progress, undefined);
  } finally {
    fixture.appState = undefined;
    fixture.percent = undefined;
    await app.close();
  }
});

test('demo startup discards only a legacy stuck remote upload and preserves the draft', async () => {
  saved.clear();
  saved.set('job', JSON.stringify({ key: 'legacy' }));
  saved.set('draft', JSON.stringify(draft));
  fixture.demoMode = true;
  const prepare = jest.spyOn(fixture, 'prepareUpload');
  const app = await mount();
  try {
    assert.equal(app.state.loading, false);
    assert.equal(app.state.pending, false);
    assert.equal(saved.has('job'), false);
    assert.deepEqual(JSON.parse(saved.get('draft')), draft);
    await act(async () => app.state.start(draft, ['p-1']));
    assert.equal(prepare.mock.calls.length, 0);
    assert.equal(saved.has('job'), false);
  } finally { fixture.demoMode = false; await app.close(); }
});

test.each(['{', '{}', 'null', '{"round":{},"key":"broken"}'])('damaged job %s restores the unsent draft without sending', async value => {
  saved.clear();
  saved.set('job', value);
  saved.set('draft', JSON.stringify(draft));
  fixture.api.publishedRound = jest.fn().mockRejectedValue({ status: 404 });
  const app = await mount();
  try {
    expect(fixture.api.publishedRound).toHaveBeenCalledWith(draft.idempotencyKey, 'session');
    assert.equal(app.state.loading, false);
    assert.equal(app.state.pending, false);
    assert.equal(saved.has('job'), false);
    assert.deepEqual(JSON.parse(saved.get('draft')), draft);
  } finally { await app.close(); }
  const reopened = await mount();
  try {
    assert.equal(reopened.state.loading, false);
    expect(fixture.api.publishedRound).toHaveBeenCalledTimes(1);
  } finally { await reopened.close(); }
});

test('a failed delivery check retains the damaged job until the original send can be recovered', async () => {
  saved.clear();
  saved.set('job', '{');
  saved.set('draft', JSON.stringify(draft));
  fixture.api.publishedRound = jest.fn().mockRejectedValueOnce({ status: 503 })
    .mockResolvedValueOnce({ id: 'existing', title: draft.title });
  const app = await mount();
  try {
    assert.match(app.state.progress.error, /whether your round was sent/);
    assert.equal(app.state.loading, true);
    assert.equal(saved.get('job'), '{');
    assert.equal(saved.has('draft'), true);
    await act(async () => app.state.retry());
    assert.equal(app.state.loading, false);
    assert.equal(app.state.showReceipt, true);
    assert.equal(app.state.roundId, 'existing');
    assert.equal(saved.has('draft'), false);
    assert.equal(saved.has('job'), false);
    assert.equal(JSON.parse(saved.get('receipt')).id, 'existing');
  } finally { await app.close(); }
});

test('a damaged upload without a draft cannot block a new round', async () => {
  saved.clear();
  saved.set('job', '{}');
  const app = await mount();
  try {
    assert.equal(app.state.loading, false);
    assert.equal(app.state.pending, false);
    assert.equal(saved.has('job'), false);
  } finally { await app.close(); }
});

test('a transient storage failure keeps the upload intact and retries the original job', async () => {
  saved.clear();
  const key = '00000000-0000-4000-8000-000000000001';
  const round = { publishKey: draft.idempotencyKey, title: draft.title, questions: ['Taste'],
    recipients: { friendIds: ['alice'], groupIds: [] } };
  const raw = JSON.stringify({ key, round, photoName: draft.photoName, audienceReviewRequired: true });
  saved.set('job', raw);
  const read = jest.spyOn(fixture.storage, 'getItem').mockRejectedValueOnce(new Error('Storage unavailable'));
  const app = await mount();
  try {
    assert.equal(app.state.loading, true);
    assert.equal(saved.get('job'), raw);
    await act(async () => app.state.retry());
    assert.equal(app.state.loading, false);
    assert.equal(app.state.pending, true);
    assert.equal(app.state.progress.code, 'AUDIENCE_CHANGED');
    assert.equal(saved.get('job'), raw);
  } finally { read.mockRestore(); await app.close(); }
});

test('a flagged photo never produces a receipt and returns to the saved draft', async () => {
  saved.clear();
  fixture.api.reserveMediaUpload = async () => ({ id: 'job-id', status: 'PROCESSING' });
  fixture.api.mediaUpload = async () => ({ id: 'job-id', status: 'FAILED', errorCode: 'PHOTO_FLAGGED' });
  const app = await mount();
  await act(async () => app.state.start(draft, ['alice']));
  assert.equal(roundPhotoProgress(app.state.progress).stage, 'checking');
  await act(async () => fixture.reconcile('active'));
  assert.equal(app.state.progress.code, 'PHOTO_FLAGGED');
  assert.equal(app.state.progress.terminal, true);
  assert.equal(app.state.showReceipt, false);
  await act(async () => app.state.cancel());
  assert.deepEqual(JSON.parse(saved.get('draft')), draft);
  assert.equal(saved.has('receipt'), false);
});

test('cancellation recovers a lost reservation by its original key without starting a transfer', async () => {
  saved.clear();
  const puts = fixture.puts;
  fixture.api.reserveMediaUpload = jest.fn().mockRejectedValueOnce(new Error('Lost reservation'))
    .mockResolvedValueOnce({ id: 'recovered', status: 'UPLOADING' });
  fixture.api.cancelMediaUpload = jest.fn();
  const app = await mount();
  try {
    await act(async () => app.state.start(draft, ['alice']));
    const job = JSON.parse(saved.get('job'));
    assert.equal(job.id, undefined);
    await act(async () => app.state.cancel());
    expect(fixture.api.reserveMediaUpload).toHaveBeenNthCalledWith(2, job.key, job.prepared, 'session');
    expect(fixture.api.cancelMediaUpload).toHaveBeenCalledWith('recovered', 'session');
    assert.equal(fixture.puts, puts);
    assert.equal(saved.has('job'), false);
    assert.deepEqual(JSON.parse(saved.get('draft')), draft);
  } finally { await app.close(); }
});

test('a failed receipt write preserves recovery across relaunch without republishing', async () => {
  saved.clear();
  const published = { id: 'upload', status: 'SUCCEEDED', roundId: 'published' };
  fixture.api.reserveMediaUpload = jest.fn().mockResolvedValue(published);
  fixture.api.mediaUpload = jest.fn().mockResolvedValue(published);
  const write = fixture.storage.setItem;
  const storage = jest.spyOn(fixture.storage, 'setItem').mockImplementation(async (key, value) => {
    if (key === 'receipt') throw new Error('Storage unavailable');
    await write(key, value);
  });
  const app = await mount();
  try {
    await act(async () => app.state.start(draft, ['alice']));
    assert.equal(JSON.parse(saved.get('job')).id, 'upload');
    assert.equal(saved.has('draft'), true);
    assert.equal(app.state.showReceipt, false);
  } finally { storage.mockRestore(); await app.close(); }
  const recovered = await mount();
  try {
    expect(fixture.api.reserveMediaUpload).toHaveBeenCalledTimes(1);
    assert.equal(JSON.parse(saved.get('receipt')).id, 'published');
    assert.equal(saved.has('job'), false);
    assert.equal(saved.has('draft'), false);
    assert.equal(recovered.state.showReceipt, true);
  } finally { await recovered.close(); }
});

test('a queued publication conflict checks the frozen key before clearing the journal', async () => {
  saved.clear();
  fixture.api.reserveMediaUpload = jest.fn().mockRejectedValue({ status: 409, code: 'IDEMPOTENCY_MISMATCH' });
  fixture.api.publishedRound = jest.fn().mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ id: 'original', title: 'Original' });
  const app = await mount();
  try {
    await act(async () => app.state.start(draft, ['alice']));
    saved.set('draft', JSON.stringify({ ...draft, idempotencyKey: 'edited' }));
    await act(async () => assert.rejects(app.state.cancel(), /Offline/));
    assert.equal(saved.has('job'), true);
    await act(async () => app.state.cancel());
    expect(fixture.api.publishedRound).toHaveBeenLastCalledWith(draft.idempotencyKey, 'session');
    assert.equal(saved.has('job'), false);
    assert.deepEqual(JSON.parse(saved.get('receipt')), { id: 'original', title: 'Original' });
    assert.equal(app.state.showReceipt, true);
  } finally { await app.close(); }
});

test('publication winning the cancellation race recovers its receipt after a conflict', async () => {
  saved.clear();
  const status = { id: 'upload', status: 'PROCESSING' };
  fixture.api.reserveMediaUpload = jest.fn().mockResolvedValue(status);
  fixture.api.mediaUpload = jest.fn().mockResolvedValueOnce(status)
    .mockResolvedValueOnce({ ...status, status: 'SUCCEEDED', roundId: 'published' });
  fixture.api.cancelMediaUpload = jest.fn().mockRejectedValue({ status: 409 });
  const app = await mount();
  try {
    await act(async () => app.state.start(draft, ['alice']));
    await act(async () => app.state.cancel());
    assert.equal(JSON.parse(saved.get('job')).cancelRequested, true);
    await act(async () => app.state.retry());
    expect(fixture.api.cancelMediaUpload).toHaveBeenCalledTimes(1);
    assert.equal(app.state.roundId, 'published');
    assert.equal(saved.has('draft'), false);
    assert.equal(saved.has('job'), false);
  } finally { await app.close(); }
});
