import { useProductAnalytics } from '@/product-analytics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { createContext, type PropsWithChildren, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { MediaUploadInput, QueuedRoundInput } from '@howuliking/api-client';
import { api, isApiSessionCurrent } from '@/api';
import { beginDiagnostic } from '@/diagnostic-events';
import { describeApiError } from '@/api-errors';
import { PhotoPreparationError } from '@/prepare-photo';
import { discardUploadFiles, PhotoProcessingError, photoTransferFailed, prepareUpload, RoundPhotoTransfers,
  stopPhotoTransfer, uploadPending } from '@/photo-uploads';
import { clearRoundDraft, draftPhoto, roundUploadStorageKey, saveRoundDraft, type RoundDraft } from '@/round-draft';
import { useSession } from '@/state';

type Pending = {
  key: string;
  photoName: string;
  round: QueuedRoundInput;
  prepared?: MediaUploadInput;
  id?: string;
  cancelRequested?: boolean;
};

type Progress = {
  message: string;
  error?: string;
  code?: string;
  terminal?: boolean;
  cancelling?: boolean;
  retryScheduled?: boolean;
};

type RoundUpload = {
  loading: boolean;
  pending: boolean;
  progress?: Progress;
  roundId?: string;
  start(draft: RoundDraft, friendIds: string[]): Promise<void>;
  cancel(): Promise<void>;
  retry(): void;
  clearResult(): void;
};

const Context = createContext<RoundUpload | undefined>(undefined);
const preparing = { message: 'Preparing photo…' };
const transferring = { message: 'Uploading photo…' };
const processing = { message: 'Processing photo and sending round…' };
const cancellingSend = { message: 'Cancelling send…', cancelling: true };
const syncMessage = 'Couldn’t check the upload. Your draft is saved.';

export function RoundUploadProvider({ children }: PropsWithChildren) {
  const { user, sessionId } = useSession();
  const accountId = user?.id;
  const { begin } = useProductAnalytics();
  const failedUpload = useRef<{ key: string; record: ReturnType<typeof begin> }>(undefined);
  const storageKey = accountId && roundUploadStorageKey(accountId);
  const [loading, setLoading] = useState(Boolean(storageKey));
  const [readAttempt, setReadAttempt] = useState(0);
  const [revision, setRevision] = useState(0);
  const [job, setJob] = useState<Pending>();
  const current = useRef<Pending>(undefined);
  const [progress, setProgress] = useState<Progress>();
  const [roundId, setRoundId] = useState<string>();
  const starting = useRef(false);
  const cancelling = useRef(false);
  const pendingWrite = useRef<Promise<void>>(undefined);
  const retryAfter = useRef(0);

  useEffect(() => {
    if (!storageKey) return;
    let active = true;
    setLoading(true);
    void AsyncStorage.getItem(storageKey).then((saved) => {
      if (!active) return;
      const pending: Pending | undefined = saved ? JSON.parse(saved) : undefined;
      current.current = pending;
      setJob(pending);
      setProgress(undefined);
      setLoading(false);
    }).catch(() => {
      if (active) setProgress({ message: '', error: 'Couldn’t open the saved upload.' });
    });
    return () => { active = false; };
  }, [readAttempt, storageKey]);

  useEffect(() => {
    if (!accountId || !storageKey || !sessionId || !job) return;
    let stopped = false;
    let running = false;
    const transfers = new RoundPhotoTransfers();
    let delay = 1_500;
    let timer: ReturnType<typeof setTimeout>;
    const active = () => !stopped && !cancelling.current
      && current.current?.key === job.key && current.current.cancelRequested === job.cancelRequested
      && isApiSessionCurrent(sessionId);
    const schedule = () => {
      clearTimeout(timer);
      if (active() && AppState.currentState === 'active') {
        timer = setTimeout(() => void reconcile(), Math.min(2_147_483_647,
          Math.max(delay, retryAfter.current - Date.now())));
      }
    };
    const save = async (next: Pending) => {
      pendingWrite.current = AsyncStorage.setItem(storageKey, JSON.stringify(next));
      await pendingWrite.current;
      if (active()) current.current = next;
    };

    async function reconcile() {
      if (!active() || running || cancelling.current) return;
      if (Date.now() < retryAfter.current) {
        schedule();
        return;
      }
      running = true;
      const diagnostic = beginDiagnostic('ROUND_RECONCILIATION');
      let reservationTraceId: string | undefined;
      let reserving = false;
      let pending = current.current!;
      try {
        if (pending.cancelRequested) {
          setProgress(cancellingSend);
          if (pending.id) await stopPhotoTransfer(pending.id).catch(() => {});
          if (!active()) return;
        }
        if (!pending.prepared) {
          setProgress(preparing);
          const photo = draftPhoto(accountId!, pending.photoName);
          if (!photo) throw new PhotoPreparationError();
          discardUploadFiles(pending.key);
          const prepared = await prepareUpload(photo.uri, pending.key, pending.round);
          if (!active()) {
            if (current.current?.key !== pending.key || cancelling.current) discardUploadFiles(pending.key);
            return;
          }
          pending = { ...pending, prepared: prepared.input };
          await save(pending);
        }
        if (!active()) return;
        const prepared = pending.prepared!;
        let status = pending.id ? await api.mediaUpload(pending.id, sessionId!) : undefined;
        if (!active()) return;
        reservationTraceId = status?.reservationTraceId;
        if (!status || (!pending.cancelRequested && transfers.needsReservation(status))) {
          reserving = true;
          status = await api.reserveMediaUpload(pending.key, prepared, sessionId!);
          reserving = false;
          if (!active()) return;
          if (!pending.id) {
            pending = { ...pending, id: status.id };
            await save(pending);
          }
          if (!pending.cancelRequested && status.status === 'UPLOADING' && active()) {
            setProgress(transferring);
            transfers.sendMissing(status, pending.key);
          }
        }
        if (!active()) return;
        reservationTraceId = status.reservationTraceId;
        const transferFailed = !pending.cancelRequested && await photoTransferFailed(status, true);
        if (!active()) return;
        if ((status.status === 'SUCCEEDED' && status.roundId) || pending.cancelRequested) {
          if (pending.cancelRequested && uploadPending(status)) {
            await api.cancelMediaUpload(status.id, sessionId!);
          }
          if (!active()) return;
          if (status.roundId) await clearRoundDraft(accountId!);
          await AsyncStorage.removeItem(storageKey!);
          discardUploadFiles(job!.key);
          if (active()) {
            diagnostic?.finish({ outcome: 'SUCCESS', traceId: reservationTraceId });
            current.current = undefined;
            setJob(undefined);
            if (status.roundId && failedUpload.current?.key === pending.key) failedUpload.current.record('RETRY_SUCCEEDED');
            failedUpload.current = undefined;
            setRoundId(status.roundId);
            setProgress(undefined);
          }
          return;
        }
        if (!uploadPending(status)) {
          diagnostic?.finish({ outcome: 'UNEXPECTED', traceId: reservationTraceId });
          stopped = true;
          setProgress({
            message: '',
            error: status.status === 'CANCELLED' ? 'The send was cancelled. Your draft is saved.'
              : new PhotoProcessingError(status.errorCode).message,
            code: status.errorCode,
            terminal: true,
          });
          return;
        }

        if (status.status === 'PROCESSING') {
          setProgress(processing);
        } else if (transfers.failed || transferFailed) {
          if (failedUpload.current?.key !== pending.key) {
            failedUpload.current = { key: pending.key, record: begin() };
            failedUpload.current.record('UPLOAD_FAILED');
          }
          setProgress({ ...transferring, error: 'Couldn’t upload the photo. Your draft is saved.' });
        } else {
          setProgress(transferring);
        }
        delay = 2_500;
      } catch (cause) {
        if (!active()) return;
        const problem = await describeApiError(cause, pending.cancelRequested
          ? 'Couldn’t confirm cancellation. Your draft is saved.' : syncMessage);
        if (!active()) return;
        if (problem.retryAfterSeconds) retryAfter.current = Date.now() + problem.retryAfterSeconds * 1_000;
        diagnostic?.finish({ outcome: problem.status ? 'HTTP_ERROR' : 'UNEXPECTED',
          status: problem.status, traceId: reservationTraceId });
        const permanent = cause instanceof PhotoPreparationError
          || (!pending.id && reserving && problem.status !== undefined
            && ([400, 409, 413, 415, 422].includes(problem.status)
              || (problem.status === 403 && problem.code === 'TERMS_REQUIRED')));
        if (permanent) stopped = true;
        setProgress({
          message: problem.retryAfterSeconds ? 'The app will retry automatically.' : '',
          error: cause instanceof PhotoPreparationError ? cause.message
            : problem.code === 'TERMS_REQUIRED' ? new PhotoProcessingError(problem.code).message : problem.message,
          code: cause instanceof PhotoPreparationError ? 'INVALID_PHOTO' : problem.code,
          terminal: permanent,
          cancelling: pending.cancelRequested && !permanent,
          retryScheduled: Boolean(problem.retryAfterSeconds),
        });
        delay = Math.min(delay * 2, 12_000);
      } finally {
        running = false;
        schedule();
      }
    }

    void reconcile();
    const listener = AppState.addEventListener('change', (state) => {
      clearTimeout(timer);
      if (state === 'active') void reconcile();
    });
    return () => { stopped = true; clearTimeout(timer); listener.remove(); };
  }, [accountId, begin, job, revision, sessionId, storageKey]);

  async function start(draft: RoundDraft, friendIds: string[]) {
    if (!accountId || !storageKey || !draft.photoName || starting.current || current.current) return;
    starting.current = true;
    try {
      const next: Pending = {
        key: randomUUID(), photoName: draft.photoName,
        round: {
          publishKey: draft.idempotencyKey, title: draft.title.trim(),
          sourceEditionId: draft.measurementRevision ? draft.sourceEditionId : undefined, measurementRevision: draft.measurementRevision,
          questions: draft.questions.map(({ prompt }) => prompt.trim()),
          recipients: { friendIds: [...new Set(friendIds)], groupIds: [] },
        },
      };
      await saveRoundDraft(accountId, draft);
      await AsyncStorage.setItem(storageKey, JSON.stringify(next));
      current.current = next;
      setRoundId(undefined);
      setProgress(preparing);
      setJob(next);
    } finally {
      starting.current = false;
    }
  }

  async function cancel() {
    const pending = current.current;
    if (!pending || !storageKey || !sessionId || cancelling.current) return;
    cancelling.current = true;
    const next = { ...pending, cancelRequested: true };
    current.current = next;
    try {
      await pendingWrite.current?.catch(() => {});
      if (!progress?.terminal && pending.prepared) {
        // A lost reservation or cancellation response must never resume the send on relaunch.
        if (next.id) void stopPhotoTransfer(next.id).catch(() => {});
        setProgress(cancellingSend);
        await AsyncStorage.setItem(storageKey, JSON.stringify(next));
        setJob(next);
        return;
      }
      await AsyncStorage.removeItem(storageKey);
      current.current = undefined;
      discardUploadFiles(pending.key);
      setJob(undefined);
      setProgress(undefined);
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t cancel. Check the round status and try again.');
      setProgress({ message: '', error: problem.message, terminal: progress?.terminal, code: progress?.code,
        cancelling: !progress?.terminal });
      throw cause;
    } finally {
      cancelling.current = false;
    }
  }

  return <Context.Provider value={{
    loading, pending: Boolean(job), progress, roundId, start, cancel,
    retry: () => {
      if (Date.now() < retryAfter.current) return;
      if (progress?.cancelling && !job?.cancelRequested) {
        void cancel().catch(() => {});
        return;
      }
      if (loading) setReadAttempt((value) => value + 1);
      if (job) setProgress(job.cancelRequested ? cancellingSend : { message: 'Checking upload…' });
      setRevision((value) => value + 1);
    },
    clearResult: () => setRoundId(undefined),
  }}>{children}</Context.Provider>;
}

export function useRoundUpload() {
  const upload = useContext(Context);
  if (!upload) throw new Error('RoundUploadProvider is missing');
  return upload;
}
