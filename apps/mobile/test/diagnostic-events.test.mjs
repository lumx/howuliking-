import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

// Keep the queue logic real and replace its Expo bridges on Node.
const loader = `
const bridges = {
  expo: 'export const requireOptionalNativeModule = () => null',
  'expo-crypto': 'export { randomUUID } from "node:crypto"',
  'react-native': 'export const Platform = { OS: "ios" }',
};
export function resolve(name, context, next) {
  if (!Object.hasOwn(bridges, name)) return next(name, context);
  return { url: 'data:text/javascript,' + encodeURIComponent(bridges[name]), shortCircuit: true };
}`;
register(`data:text/javascript,${encodeURIComponent(loader)}`);
const { beginDiagnostic, nextDiagnosticBatch, startDiagnosticSharing, stopDiagnosticSharing } =
  await import('../src/diagnostic-events.ts');

test('withdrawal clears a queued offline batch and ignores late completions from that account', () => {
  assert.equal(beginDiagnostic('API'), undefined);
  const scope = startDiagnosticSharing();
  beginDiagnostic('PHOTO_PUT').finish({ outcome: 'NETWORK_ERROR' });
  const offlineBatch = nextDiagnosticBatch(scope);
  assert.equal(offlineBatch.events.length, 1);
  assert.equal(nextDiagnosticBatch(scope).id, offlineBatch.id);

  const late = beginDiagnostic('ROUND_RECONCILIATION');
  beginDiagnostic('AUTH').finish({ outcome: 'NETWORK_ERROR' });
  const upload = new AbortController();
  scope.upload = upload;
  stopDiagnosticSharing(scope);

  assert.equal(upload.signal.aborted, true);
  assert.deepEqual(scope.events, []);
  assert.equal(scope.batch, undefined);
  assert.equal(nextDiagnosticBatch(scope), undefined);
  const next = startDiagnosticSharing();
  late.finish({ outcome: 'NETWORK_ERROR' });
  assert.equal(nextDiagnosticBatch(next), undefined);
  stopDiagnosticSharing(next);
});
