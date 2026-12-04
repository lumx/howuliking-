import assert from 'node:assert/strict';
import { mountProvider, registerProvider } from './provider-fixture.mjs';
import test from 'node:test';
import { act } from 'react';

// Render the provider with React. Device storage, app state, and server responses are fixtures.
const bridges = {
  '@react-native-async-storage/async-storage': 'export default globalThis.roundFixture.storage',
  'expo-crypto': 'export { randomUUID } from "node:crypto"',
  'react-native': 'export const AppState = {get currentState() {return globalThis.roundFixture.appState ?? "background"}, addEventListener:(_, listener) => { globalThis.roundFixture.reconcile = listener; return {remove(){}} }}',
  '@/api': 'export const {api} = globalThis.roundFixture; export const isApiSessionCurrent = () => true',
  '@/state': 'export const useSession = () => ({user:{id:"account"}, sessionId:"session", demoMode: globalThis.roundFixture.demoMode})',
  '@/product-analytics': 'const begin = () => () => {}; export const useProductAnalytics = () => ({begin})',
  '@/diagnostic-events': 'export const beginDiagnostic = () => ({finish: event => globalThis.roundFixture.events.push(event)})',
  '@/api-errors': 'export const describeApiError = async (error, fallback) => ({...error, message:fallback})',
  '@/prepare-photo': 'export class PhotoPreparationError extends Error {}',
  '@/round-delivery': `export * from ${JSON.stringify(import.meta.resolve('../src/round-delivery.ts'))}`,
  '@/round-draft': `
    export const roundReceiptStorageKey = () => 'receipt', roundUploadStorageKey = () => 'job';
    export const draftPhoto = (id, name) => name && ({uri:'file:///' + name});
    export const saveRoundDraft = (id, draft) => globalThis.roundFixture.storage.setItem('draft', JSON.stringify(draft));
    export const clearRoundDraft = () => globalThis.roundFixture.storage.removeItem('draft');
    export const clearPendingRoundUpload = () => globalThis.roundFixture.storage.removeItem('job');`,
  '@/photo-uploads': `
    export const discardUploadFiles = (key) => globalThis.roundFixture.discarded.push(key);
    export const failedPhotoTransfers = async () => globalThis.roundFixture.failedVariants, stopPhotoTransfer = async () => {};
    export const prepareUpload = (...args) => globalThis.roundFixture.prepareUpload(...args);
    export const prepareUploadFromFiles = (...args) => globalThis.roundFixture.prepareUploadFromFiles(...args);
    export const uploadPending = ({status}) => ['UPLOADING','PROCESSING'].includes(status);
    export class PhotoProcessingError extends Error {}
    export class RoundPhotoTransfers {
      failedVariants = [];
      started = false;
      needsReservation() { return !this.started; }
      percentUploaded() { return globalThis.roundFixture.percent?.(); }
      sendMissing() { this.started = true; globalThis.roundFixture.puts++; }
    }`,
};
registerProvider('/round-upload.tsx', bridges);

const saved = new Map();
const fixture = globalThis.roundFixture = {
  api: { reserveMediaUpload: async () => ({ id: 'job-id', status: 'UPLOADING' }) },
  puts: 0, events: [], failedVariants: [], discarded: [],
  prepareUpload: async (uri, key, round) => ({ input: { kind: 'ROUND', round } }),
  prepareUploadFromFiles: async (detail, thumbnail, key, round) => ({ input: { kind: 'ROUND', round } }),
  storage: {
    getItem: async (key) => saved.get(key),
    setItem: async (key, value) => { saved.set(key, value); },
    removeItem: async (key) => { saved.delete(key); },
  },
};
const { RoundUploadProvider, roundPhotoProgress, useRoundUpload } = await import('../src/round-upload.tsx');
const mount = () => mountProvider(RoundUploadProvider, useRoundUpload);

const draft = { photoName: 'source.jpg', title: 'Food', questions: [{ prompt: 'Taste' }],
  friendIds: [], groupIds: ['group'], idempotencyKey: 'publish-key' };

test('Send saves the photo edits and voting duration before preparing, then reserves the prepared round', async t => {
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
  const prepare = t.mock.method(fixture, 'prepareUpload', (uri, key, queuedRound) => {
    savedDraftAtPreparation = saved.get('draft');
    savedJobAtPreparation = saved.get('job');
    return preparation.promise.then(() => ({ input: { kind: 'ROUND', round: queuedRound } }));
  });
  const reserve = t.mock.method(fixture.api, 'reserveMediaUpload', () => {
    savedJobAtReservation = saved.get('job');
    return reservation.promise;
  });
  const app = await mount();
  try {
    assert.equal(prepare.mock.callCount(), 0);
    await act(async () => app.state.start(edited, ['alice']));
    assert.equal(prepare.mock.callCount(), 1);
    const [uri, key, queuedRound, frame, overlays, advance] = prepare.mock.calls[0].arguments;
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
    assert.equal(reserve.mock.callCount(), 0);
    assert.equal(fixture.puts, 0);
    await act(async () => preparation.resolve());
    assert.equal(reserve.mock.callCount(), 1);
    const [reservedKey, input] = reserve.mock.calls[0].arguments;
    assert.equal(reservedKey, key);
    assert.deepEqual(JSON.parse(JSON.stringify(input)), { kind: 'ROUND', round });
    assert.deepEqual(JSON.parse(savedJobAtReservation).prepared, { kind: 'ROUND', round });
    assert.deepEqual(roundPhotoProgress(app.state.progress), {
      label: 'Uploading photo…', stage: 'sending', percent: undefined, ringPercent: 50,
    });
    await act(async () => reservation.resolve({ id: 'job-id', status: 'UPLOADING' }));
    assert.equal(fixture.puts, 1);
  } finally { await app.close(); }
});

test('cancelling while preparing keeps the edited draft and discards late outputs without reserving', async t => {
  saved.clear();
  fixture.puts = 0;
  fixture.discarded.length = 0;
  const preparation = Promise.withResolvers();
  const prepare = t.mock.method(fixture, 'prepareUpload', () => preparation.promise);
  const reserve = t.mock.method(fixture.api, 'reserveMediaUpload', async () => ({ id: 'job-id', status: 'UPLOADING' }));
  const edited = { ...draft, votingDurationMinutes: 45 };
  const app = await mount();
  try {
    await act(async () => app.state.start(edited, ['alice']));
    const [, key, round, , , advance] = prepare.mock.calls[0].arguments;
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
    assert.equal(reserve.mock.callCount(), 0);
    assert.equal(fixture.puts, 0);
  } finally { await app.close(); }
});

test('a draft with only saved derivatives sends and resumes the same prepared job after relaunch', async t => {
  saved.clear();
  fixture.puts = 0;
  const legacy = { ...draft, photoName: undefined, photoDetailName: 'detail.jpg', photoThumbnailName: 'thumb.jpg',
    closesAt: '2027-01-01T10:00:00.000Z' };
  const prepareSource = t.mock.method(fixture, 'prepareUpload');
  const prepareFiles = t.mock.method(fixture, 'prepareUploadFromFiles');
  const reserve = t.mock.method(fixture.api, 'reserveMediaUpload', async () => ({ id: 'job-id', status: 'UPLOADING' }));
  fixture.api.mediaUpload = async () => ({ id: 'job-id', status: 'PROCESSING' });
  const first = await mount();
  try {
    await act(async () => first.state.start(legacy, ['alice']));
    assert.equal(prepareSource.mock.callCount(), 0);
    assert.equal(prepareFiles.mock.callCount(), 1);
    const [detail, thumbnail, key, round] = prepareFiles.mock.calls[0].arguments;
    assert.equal(detail, 'file:///detail.jpg');
    assert.equal(thumbnail, 'file:///thumb.jpg');
    assert.equal(round.closesAt.toISOString(), legacy.closesAt);
    assert.equal(JSON.parse(saved.get('job')).key, key);
  } finally { await first.close(); }

  const relaunched = await mount();
  try {
    assert.equal(relaunched.state.progress.photoStage, 'checking');
    assert.equal(prepareSource.mock.callCount(), 0);
    assert.equal(prepareFiles.mock.callCount(), 1);
    assert.equal(reserve.mock.callCount(), 1);
    assert.equal(fixture.puts, 1);
  } finally { await relaunched.close(); }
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
  try {
    await act(async () => app.state.start(draft, ['alice', 'bob', 'alice']));
    assert.equal(app.state.progress.terminal, true);
    assert.equal(app.state.progress.code, 'TERMS_REQUIRED');
    await act(async () => app.state.cancel());
    assert.equal(app.state.pending, false);
    assert.equal(saved.has('job'), false);
    assert.deepEqual(JSON.parse(saved.get('draft')), draft);
    assert.equal(reservations, 1);
  } finally { await app.close(); }
});

test('a lost status reply checks the original send and shows the receipt without another transfer', async () => {
  saved.clear();
  fixture.puts = 0;
  fixture.api.reserveMediaUpload = async () => ({ id: 'job-id', status: 'UPLOADING' });
  let outcome = 'PROCESSING';
  fixture.api.mediaUpload = async (id) => {
    assert.equal(id, 'job-id');
    if (outcome === 'lost') throw new TypeError('Status response lost');
    return { id, status: outcome, roundId: outcome === 'SUCCEEDED' ? 'sent-round' : undefined };
  };
  const app = await mount();
  try {
    await act(async () => app.state.start(draft, ['alice']));
    await act(async () => fixture.reconcile('active'));
    assert.match(app.state.progress.message, /Processing photo/);
    outcome = 'lost';
    await act(async () => fixture.reconcile('active'));
    assert.equal(app.state.progress.recovery, 'check-delivery');
    assert.equal(app.state.progress.error, 'We couldn’t confirm whether your round was sent.');
    assert.equal(app.state.progress.outcome, 'unknown');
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
    assert.equal(saved.has('job'), false);
  } finally { await app.close(); }
});

test('a confirmed send can be opened from My rounds after relaunch and is cleared when viewed', async () => {
  saved.clear();
  const app = await mount();
  try {
    await act(async () => app.state.rememberResult({ id: 'sent-round', title: 'Food' }));
    assert.equal(app.state.roundId, 'sent-round');
  } finally { await app.close(); }

  const relaunched = await mount();
  try {
    assert.equal(relaunched.state.roundId, 'sent-round');
    assert.equal(relaunched.state.showReceipt, false);
    await act(async () => relaunched.state.clearResult());
    assert.equal(relaunched.state.roundId, undefined);
    assert.equal(saved.has('receipt'), false);
  } finally { await relaunched.close(); }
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
  try {
    assert.equal(after.state.progress.code, 'AUDIENCE_CHANGED');
    assert.equal(reservations, 1);
    await act(async () => after.state.cancel());
    assert.equal(after.state.pending, false);
    assert.deepEqual(JSON.parse(saved.get('draft')), draft);
  } finally { await after.close(); }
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

test('a pending send respects the server retry interval when the user taps Retry', async (t) => {
  saved.clear();
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let reservations = 0;
  fixture.api.reserveMediaUpload = async () => {
    reservations++;
    throw { status: 429, retryAfterSeconds: 60 };
  };
  const app = await mount();
  try {
    await act(async () => app.state.start(draft, ['alice']));
    now += 59_999;
    await act(async () => app.state.retry());
    assert.equal(reservations, 1);
    now++;
    await act(async () => app.state.retry());
    assert.equal(reservations, 2);
  } finally { await app.close(); }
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

test('upload bytes fill the bar and a full transfer waits for server confirmation and publication', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  saved.clear();
  let percent = 0;
  let status = 'UPLOADING';
  fixture.appState = 'active';
  fixture.percent = async () => percent;
  fixture.api.reserveMediaUpload = async () => ({ id: 'job-id', status });
  fixture.api.mediaUpload = async () => ({ id: 'job-id', status, roundId: status === 'SUCCEEDED' ? 'round-id' : undefined });
  const app = await mount();
  const report = async value => {
    percent = value;
    await act(async () => t.mock.timers.tick(250));
  };
  try {
    await act(async () => app.state.start(draft, ['alice']));
    assert.equal(app.state.progress.percentUploaded, 0);
    await report(47);
    assert.equal(app.state.progress.percentUploaded, 47);
    await report(100);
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


test('demo startup discards only a legacy stuck remote upload and preserves the draft', async t => {
  saved.clear();
  saved.set('job', JSON.stringify({ key: 'legacy' }));
  saved.set('draft', JSON.stringify(draft));
  fixture.demoMode = true;
  const prepare = t.mock.method(fixture, 'prepareUpload');
  const app = await mount();
  try {
    assert.equal(app.state.loading, false);
    assert.equal(app.state.pending, false);
    assert.equal(saved.has('job'), false);
    assert.deepEqual(JSON.parse(saved.get('draft')), draft);
    await act(async () => app.state.start(draft, ['p-1']));
    assert.equal(prepare.mock.callCount(), 0);
    assert.equal(saved.has('job'), false);
  } finally { fixture.demoMode = false; await app.close(); }
});
