import { requireOptionalNativeModule } from 'expo';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import type { MobileDiagnosticEvent } from '@howuliking/api-client';

const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const trace = /^[a-f0-9]{32}$/;
const maxEvents = 40;
type Operation = MobileDiagnosticEvent['operation'];
type Outcome = MobileDiagnosticEvent['outcome'];
type Batch = { id: string; events: MobileDiagnosticEvent[] };
export type DiagnosticScope = {
  epoch: string;
  events: MobileDiagnosticEvent[];
  batch?: Batch;
  upload?: AbortController;
  nextUploadAt: number;
};

let sharing: DiagnosticScope | undefined;
const photoTransfer = Platform.OS === 'android'
  ? requireOptionalNativeModule<{ setDiagnosticEpoch?(epoch: string | null): void }>('HowULikingPhotoTransfer') : null;

export function startDiagnosticSharing() {
  stopDiagnosticSharing();
  const scope = { epoch: randomUUID(), events: [], nextUploadAt: 0 };
  photoTransfer?.setDiagnosticEpoch?.(scope.epoch);
  return sharing = scope;
}

export function stopDiagnosticSharing(scope = sharing) {
  if (!scope || scope !== sharing) return;
  sharing = undefined;
  scope.upload?.abort();
  scope.events.length = 0;
  scope.batch = undefined;
  photoTransfer?.setDiagnosticEpoch?.(null);
}

export function diagnosticEpoch() {
  return sharing?.epoch;
}

export function nextDiagnosticBatch(scope: DiagnosticScope): Batch | undefined {
  if (scope !== sharing || scope.upload || Date.now() < scope.nextUploadAt) return;
  if (!scope.batch && scope.events.length) {
    scope.batch = { id: randomUUID(), events: scope.events.splice(0, 20) };
  }
  return scope.batch;
}

type Result = { outcome: Outcome; status?: number; headers?: Headers; traceId?: string; durationMs?: number };

export function beginDiagnostic(operation: Operation, enabled = true) {
  const scope = enabled ? sharing : undefined;
  if (!scope) return;
  const started = Date.now();
  const attemptId = randomUUID();
  return {
    attemptId,
    finish({ outcome, status, headers, traceId, durationMs }: Result) {
      if (scope !== sharing) return;
      const requestId = headers?.get('X-Request-ID') ?? '';
      const traceValue = traceId ?? headers?.get('X-Trace-ID') ?? '';
      if (scope.events.length >= maxEvents) scope.events.shift();
      scope.events.push({
        operation,
        outcome,
        durationMs: Math.min(300_000, Math.max(0, Math.round(durationMs ?? Date.now() - started))),
        status: status && status >= 100 && status <= 599 ? status : undefined,
        attemptId,
        requestId: uuid.test(requestId) ? requestId : undefined,
        traceId: trace.test(traceValue) ? traceValue : undefined,
      });
    },
  };
}
