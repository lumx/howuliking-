import assert from 'node:assert/strict';

const { initialUploadViewState, reduceUploadView } = require('../src/features/rounds/round-upload-state.ts');

const job = { key: 'job-key', round: { title: 'Dinner' } };
const sent = { id: 'round-id', title: 'Dinner' };

test('upload view state keeps durable job state separate from receipts', () => {
  const started = reduceUploadView(initialUploadViewState, { type: 'start', job });
  assert.equal(started.job, job);
  assert.equal(started.progress.photoStage, 'preparing');
  assert.equal(started.showReceipt, false);

  const completed = reduceUploadView(started, { type: 'finish', sent });
  assert.deepEqual(completed, { receipt: sent, showReceipt: true });

  const dismissed = reduceUploadView(completed, { type: 'dismiss' });
  assert.equal(dismissed.receipt, sent);
  assert.equal(dismissed.showReceipt, false);

  const cleared = reduceUploadView(dismissed, { type: 'clear' });
  assert.deepEqual(cleared, { receipt: undefined, showReceipt: false });
});

test('progress updates preserve identity when the value is unchanged', () => {
  const progress = { message: 'Uploading photo…', photoStage: 'uploading', percentUploaded: 20 };
  const state = { ...initialUploadViewState, progress };
  assert.equal(reduceUploadView(state, { type: 'progress', value: progress }), state);
  assert.equal(reduceUploadView(state, { type: 'progress', value: previous => previous }), state);
  const changed = reduceUploadView(state, { type: 'progress', value: previous => ({ ...previous, percentUploaded: 21 }) });
  assert.equal(changed.progress.percentUploaded, 21);
  assert.notEqual(changed, state);
});

test('restoring and cancelling retain the same journal entry', () => {
  const restored = reduceUploadView(initialUploadViewState, { type: 'restore', job, recovered: false });
  assert.equal(restored.job, job);
  const cancelled = reduceUploadView(restored, { type: 'cancel', job });
  assert.equal(cancelled.job, job);
  assert.equal(cancelled.progress.cancelling, true);
});
