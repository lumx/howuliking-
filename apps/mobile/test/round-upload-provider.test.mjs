import assert from 'node:assert/strict';
import { mountProvider, registerProvider } from './provider-fixture.mjs';
import test from 'node:test';
import { act } from 'react';

// Render the provider with React. Device storage, app state, and server responses are fixtures.
const bridges = {
  '@react-native-async-storage/async-storage': 'export default globalThis.roundFixture.storage',
  'expo-crypto': 'export { randomUUID } from "node:crypto"',
  'react-native': 'export const AppState = {currentState:"background", addEventListener:() => ({remove(){}})}',
  '@/api': 'export const {api} = globalThis.roundFixture; export const isApiSessionCurrent = () => true',
  '@/state': 'export const useSession = () => ({user:{id:"account"}, sessionId:"session"})',
  '@/product-analytics': 'const begin = () => () => {}; export const useProductAnalytics = () => ({begin})',
  '@/diagnostic-events': 'export const beginDiagnostic = () => ({finish: event => globalThis.roundFixture.events.push(event)})',
  '@/api-errors': 'export const describeApiError = async (error, fallback) => ({...error, message:fallback})',
  '@/prepare-photo': 'export class PhotoPreparationError extends Error {}',
  '@/round-draft': `
    export const roundUploadStorageKey = () => 'job', draftPhoto = () => ({uri:'file:///source.jpg'});
    export const saveRoundDraft = (id, draft) => globalThis.roundFixture.storage.setItem('draft', JSON.stringify(draft));
    export const clearRoundDraft = () => globalThis.roundFixture.storage.removeItem('draft');`,
  '@/photo-uploads': `
    export const discardUploadFiles = () => {}, photoTransferFailed = async () => false, stopPhotoTransfer = async () => {};
    export const prepareUpload = async (uri, key, round) => ({input:{kind:'ROUND', round}});
    export const uploadPending = ({status}) => ['UPLOADING','PROCESSING'].includes(status);
    export class PhotoProcessingError extends Error {}
    export class RoundPhotoTransfers {
      needsReservation() { return true; }
      sendMissing() { globalThis.roundFixture.puts++; }
    }`,
};
registerProvider('/round-upload.tsx', bridges);

const saved = new Map();
const fixture = globalThis.roundFixture = {
  api: {}, puts: 0, events: [],
  storage: {
    getItem: async (key) => saved.get(key),
    setItem: async (key, value) => { saved.set(key, value); },
    removeItem: async (key) => { saved.delete(key); },
  },
};
const { RoundUploadProvider, useRoundUpload } = await import('../src/round-upload.tsx');
const mount = () => mountProvider(RoundUploadProvider, useRoundUpload);

const draft = { photoName: 'source.jpg', title: 'Food', questions: [{ prompt: 'Taste' }],
  friendIds: [], groupIds: ['group'], idempotencyKey: 'publish-key' };
test('first reservation freezes reviewed friends, and returning after TERMS_REQUIRED preserves editable group choices', async () => {
  saved.clear();
  let reservations = 0;
  fixture.api.reserveMediaUpload = async (key, input) => {
    reservations++;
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
