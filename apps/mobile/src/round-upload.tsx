import { useProductAnalytics } from '@/product-analytics';
import { randomUUID } from 'expo-crypto';
import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { MediaUploadInput, QueuedRoundInput } from '@howuliking/api-client';
import { api, isApiSessionCurrent } from '@/api';
import { beginDiagnostic } from '@/diagnostic-events';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { PhotoPreparationError } from '@/prepare-photo';
import { discardUploadFiles, failedPhotoTransfers, PhotoProcessingError, prepareUpload, prepareUploadFromFiles, RoundPhotoTransfers,
  stopPhotoTransfer, uploadPending } from '@/photo-uploads';
import { clearPendingRoundUpload, clearRoundDraft, draftPhoto, readRoundDraft, roundReceiptStorageKey, roundUploadStorageKey, saveRoundDraft, type RoundDraft } from '@/features/rounds/round-draft';
import { encryptedStorage } from '@/secure-local-storage';
import { audienceChanged, deliveryOutcome, deliveryUnconfirmed, requiresAudienceReview, type RoundDeliveryOutcome } from '@/features/rounds/round-delivery';
import type { PhotoFrame } from '@/photo-framing';
import type { PhotoOverlay } from '@/photo-overlays';
import type { RoundPhotoProgress } from '@/features/photos/photo-progress-bar';
import { useSession } from '@/state';

type Pending = {
  key: string;
  photoName?: string;
  photoDetailName?: string;
  photoThumbnailName?: string;
  photoFrame?: PhotoFrame;
  photoOverlays?: PhotoOverlay[];
  round: QueuedRoundInput;
  prepared?: MediaUploadInput;
  id?: string;
  audienceReviewRequired?: boolean;
  cancelRequested?: boolean;
};

function readPending(value: string): Pending | undefined {
  let pending: Pending;
  try { pending = JSON.parse(value); } catch { return; }
  const round = pending?.round;
  const strings = (items: unknown) => Array.isArray(items) && items.every(item => typeof item === 'string');
  if (!round || typeof pending.key !== 'string' || !/^[a-f0-9-]{36}$/i.test(pending.key)
    || typeof round.publishKey !== 'string' || !round.publishKey || typeof round.title !== 'string'
    || !strings(round.questions) || !strings(round.recipients?.friendIds) || !strings(round.recipients?.groupIds)
    || (pending.id !== undefined && (typeof pending.id !== 'string' || !pending.id || !pending.prepared))
    || (pending.cancelRequested !== undefined && typeof pending.cancelRequested !== 'boolean')
    || (pending.audienceReviewRequired !== undefined && typeof pending.audienceReviewRequired !== 'boolean')
    || [pending.photoName, pending.photoDetailName, pending.photoThumbnailName].some(name => name !== undefined && typeof name !== 'string')) return;
  if (pending.prepared !== undefined && (pending.prepared?.kind !== 'ROUND'
    || pending.prepared.round?.publishKey !== round.publishKey || !pending.prepared.detail)) return;
  if (round.closesAt !== undefined) {
    if (typeof round.closesAt !== 'string' || !Number.isFinite(Date.parse(round.closesAt))) return;
    round.closesAt = new Date(round.closesAt);
    if (pending.prepared?.round) pending.prepared.round.closesAt = round.closesAt;
  }
  return pending;
}

type Progress = {
  message: string;
  photoStage?: 'preparing' | 'uploading' | 'confirming' | 'checking';
  percentUploaded?: number;
  percentPrepared?: number;
  error?: string;
  code?: string;
  terminal?: boolean;
  cancelling?: boolean;
  retryScheduled?: boolean;
  recovery?: 'check-delivery' | 'resume-upload' | 'prepare';
  outcome?: RoundDeliveryOutcome;
};

type SendReceipt = { id: string; title: string };

export function roundPhotoProgress(progress?: Progress): RoundPhotoProgress | undefined {
  if (!progress?.photoStage) return;
  const { message: label, photoStage, percentPrepared, percentUploaded } = progress;
  if (photoStage === 'preparing') return { label, stage: 'preparing', percent: percentPrepared, ringPercent: (percentPrepared ?? 0) / 2 };
  if (photoStage === 'checking') return { label, stage: 'checking', ringPercent: 95 };
  return { label, stage: 'sending', percent: percentUploaded,
    ringPercent: photoStage === 'uploading' ? 50 + (percentUploaded ?? 0) * 0.45 : 95 };
}

type RoundUpload = {
  loading: boolean;
  pending: boolean;
  progress?: Progress;
  roundId?: string;
  roundTitle?: string;
  showReceipt: boolean;
  dismissReceipt(): void;
  rememberResult(receipt: SendReceipt): Promise<void>;
  start(draft: RoundDraft, friendIds: string[]): Promise<void>;
  cancel(): Promise<void>;
  retry(): void;
  clearResult(): void;
};

const Context = createContext<RoundUpload | undefined>(undefined);
const preparing: Progress = { message: 'Preparing photo…', photoStage: 'preparing', percentPrepared: 0 };
const transferring: Progress = { message: 'Uploading photo…', photoStage: 'uploading' };
const confirming: Progress = { message: 'Waiting for upload confirmation…', photoStage: 'confirming' };
const processing: Progress = { message: 'Checking photo before sharing…', photoStage: 'checking' };
const cancellingSend = { message: 'Cancelling send…', cancelling: true };

export function RoundUploadProvider({ children }: PropsWithChildren) {
  const { user, sessionId, demoMode } = useSession();
  const accountId = user?.id;
  const { begin } = useProductAnalytics();
  const failedUpload = useRef<{ key: string; record: ReturnType<typeof begin> }>(undefined);
  const storageKey = accountId && roundUploadStorageKey(accountId);
  const receiptKey = accountId && roundReceiptStorageKey(accountId);
  const [readAttempt, setReadAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; attempt: number }>();
  const loading = Boolean(storageKey && (loaded?.key !== storageKey || loaded.attempt !== readAttempt));
  const [revision, setRevision] = useState(0);
  const [job, setJob] = useState<Pending>();
  const current = useRef<Pending>(undefined);
  const [progress, setProgress] = useState<Progress>();
  const [receipt, setReceipt] = useState<SendReceipt>();
  const [showReceipt, setShowReceipt] = useState(false);
  const dismissReceipt = useCallback(() => setShowReceipt(false), []);
  const starting = useRef(false);
  const cancelling = useRef(false);
  const pendingWrite = useRef<Promise<void>>(undefined);
  const retryAfter = useRef(0);

  useEffect(() => {
    if (!accountId || !storageKey || !receiptKey) return;
    let active = true;
    let checkingDelivery = false;
    void Promise.all([
      demoMode ? clearPendingRoundUpload(accountId).then(() => null) : encryptedStorage.getItem(storageKey),
      encryptedStorage.getItem(receiptKey).then(value => value ? JSON.parse(value) as SendReceipt : undefined).catch(() => undefined),
    ]).then(async ([saved, savedReceipt]) => {
      if (!active) return;
      const pending = saved === null ? undefined : readPending(saved);
      let recovered = false;
      if (saved !== null && !pending) {
        // The draft is independent of the upload journal. A lost response may hide a successful send.
        const draft = await readRoundDraft(accountId);
        if (!active || !sessionId || !isApiSessionCurrent(sessionId)) return;
        if (draft?.idempotencyKey) {
          checkingDelivery = true;
          const sent = await api.publishedRound(draft.idempotencyKey, sessionId).catch(cause => {
            if (accessDenialStatus(cause) !== 404) throw cause;
          });
          checkingDelivery = false;
          if (!active || !isApiSessionCurrent(sessionId)) return;
          if (sent) {
            savedReceipt = { id: sent.id, title: sent.title };
            await encryptedStorage.setItem(receiptKey, JSON.stringify(savedReceipt));
            if (!active || !isApiSessionCurrent(sessionId)) return;
            await clearRoundDraft(accountId);
            if (!active || !isApiSessionCurrent(sessionId)) return;
            recovered = true;
          }
        }
        await encryptedStorage.removeItem(storageKey);
        if (!active) return;
      }
      current.current = pending;
      setJob(pending);
      setReceipt(savedReceipt);
      if (recovered) setShowReceipt(true);
      setProgress(undefined);
      setLoaded({ key: storageKey, attempt: readAttempt });
    }).catch(() => {
      if (active) setProgress({ message: '', error: checkingDelivery
        ? 'Couldn’t check whether your round was sent. Your draft is saved.' : 'Couldn’t open the saved upload.' });
    });
    return () => { active = false; };
  }, [accountId, demoMode, readAttempt, storageKey, receiptKey, sessionId]);

  useEffect(() => {
    if (!accountId || !storageKey || !sessionId || !job) return;
    let stopped = false;
    let running = false;
    const transfers = new RoundPhotoTransfers();
    let transferStarted = false;
    let transferInterrupted = false;
    let byteSample: { id: string; input: MediaUploadInput } | undefined;
    let sampling = false;
    let progressTimer: ReturnType<typeof setInterval> | undefined;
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
      pendingWrite.current = encryptedStorage.setItem(storageKey, JSON.stringify(next));
      await pendingWrite.current;
      if (active()) current.current = next;
    };

    async function measureTransfer() {
      const sample = byteSample;
      if (!sample || sampling || !active() || AppState.currentState !== 'active') return;
      sampling = true;
      try {
        const percent = await transfers.percentUploaded(sample.id, sample.input);
        if (!active() || byteSample !== sample) return;
        setProgress(previous => {
          if (previous?.photoStage !== 'uploading' && previous?.photoStage !== 'confirming') return previous;
          if (percent === 100) return confirming;
          if (previous.photoStage === 'uploading' && previous.percentUploaded === percent) return previous;
          return { ...transferring, percentUploaded: percent };
        });
      } catch {
        // Progress reporting must never interrupt the transfer or change the send outcome.
      } finally {
        sampling = false;
      }
    }
    const stopMeasuring = () => {
      byteSample = undefined;
      clearInterval(progressTimer);
      progressTimer = undefined;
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
      let checkingRemote = false;
      let pending = current.current!;
      try {
        if (pending.audienceReviewRequired) {
          stopped = true;
          setProgress({ message: '', error: audienceChanged, code: 'AUDIENCE_CHANGED', terminal: true, outcome: 'rejected' });
          return;
        }
        if (pending.cancelRequested) {
          setProgress(cancellingSend);
          if (pending.id) await stopPhotoTransfer(pending.id).catch(() => {});
          if (!active()) return;
        }
        if (!pending.prepared) {
          setProgress(preparing);
          const photo = draftPhoto(accountId!, pending.photoName);
          discardUploadFiles(pending.key);
          const detail = pending.photoDetailName && draftPhoto(accountId!, pending.photoDetailName);
          const thumbnail = pending.photoThumbnailName && draftPhoto(accountId!, pending.photoThumbnailName);
          if (!photo && !(detail && thumbnail)) throw new PhotoPreparationError();
          let preparationSteps = 0;
          const prepared = detail && thumbnail
            ? await prepareUploadFromFiles(detail.uri, thumbnail.uri, pending.key, pending.round)
            : await prepareUpload(photo!.uri, pending.key, pending.round, pending.photoFrame, pending.photoOverlays, () => {
              preparationSteps++;
              if (active()) setProgress({ ...preparing, percentPrepared: preparationSteps * 25 });
            });
          if (!active()) {
            if (current.current?.key !== pending.key || cancelling.current) discardUploadFiles(pending.key);
            return;
          }
          pending = { ...pending, prepared: prepared.input };
          await save(pending);
        }
        if (!active()) return;
        if (!pending.cancelRequested) setProgress(previous => previous?.photoStage === 'preparing' ? transferring : previous);
        const prepared = pending.prepared!;
        checkingRemote = true;
        let status = pending.id ? await api.mediaUpload(pending.id, sessionId!) : undefined;
        if (!active()) return;
        reservationTraceId = status?.reservationTraceId;
        const nativeFailures = status && !pending.cancelRequested ? await failedPhotoTransfers(status, !!prepared.thumbnail) : [];
        if (!active()) return;
        const failedVariants = new Set(transferStarted ? [...transfers.failedVariants, ...nativeFailures] : []);
        if (!status || (!pending.cancelRequested && !transferInterrupted && status.status === 'UPLOADING'
          && (failedVariants.size || transfers.needsReservation(status)))) {
          reserving = true;
          status = await api.reserveMediaUpload(pending.key, prepared, sessionId!);
          reserving = false;
          if (!active()) return;
          if (!pending.id) {
            pending = { ...pending, id: status.id };
            await save(pending);
          }
          if (!pending.cancelRequested && status.status === 'UPLOADING' && active()) {
            transferInterrupted = Boolean(status.transfers?.some(({ variant }) => failedVariants.has(variant)));
            if (!transferInterrupted) {
              transfers.sendMissing(status, pending.key);
              transferStarted = true;
            }
          }
        }
        if (!active()) return;
        reservationTraceId = status.reservationTraceId;
        if ((status.status === 'SUCCEEDED' && status.roundId) || pending.cancelRequested) {
          stopMeasuring();
          if (pending.cancelRequested && uploadPending(status)) {
            await api.cancelMediaUpload(status.id, sessionId!);
          }
          if (!active()) return;
          const sent = status.roundId ? { id: status.roundId, title: pending.round.title } : undefined;
          if (sent) {
            if (receiptKey) await encryptedStorage.setItem(receiptKey, JSON.stringify(sent)).catch(() => {});
            await clearRoundDraft(accountId!);
          }
          await encryptedStorage.removeItem(storageKey!);
          discardUploadFiles(job!.key);
          if (active()) {
            diagnostic?.finish({ outcome: 'SUCCESS', traceId: reservationTraceId });
            current.current = undefined;
            setJob(undefined);
            if (status.roundId && failedUpload.current?.key === pending.key) failedUpload.current.record('RETRY_SUCCEEDED');
            failedUpload.current = undefined;
            if (sent) {
              setReceipt(sent);
              setShowReceipt(true);
            }
            setProgress(undefined);
          }
          return;
        }
        if (!uploadPending(status)) {
          stopMeasuring();
          diagnostic?.finish({ outcome: 'UNEXPECTED', traceId: reservationTraceId });
          stopped = true;
          setProgress({
            message: '',
            error: status.status === 'CANCELLED' ? 'The send was cancelled. Your draft is saved.'
              : requiresAudienceReview(status.errorCode) ? audienceChanged
              : new PhotoProcessingError(status.errorCode).message,
            code: status.errorCode,
            terminal: true,
            outcome: 'rejected',
          });
          return;
        }

        if (status.status === 'PROCESSING') {
          stopMeasuring();
          setProgress(processing);
        } else if (transferInterrupted) {
          stopMeasuring();
          if (failedUpload.current?.key !== pending.key) {
            failedUpload.current = { key: pending.key, record: begin() };
            failedUpload.current.record('UPLOAD_FAILED');
          }
          setProgress({ message: '', error: 'Photo upload interrupted.', recovery: 'resume-upload', outcome: 'rejected' });
        } else {
          setProgress(previous => previous?.photoStage === 'uploading' || previous?.photoStage === 'confirming' ? previous : transferring);
          if (!byteSample) {
            byteSample = { id: status.id, input: prepared };
            progressTimer = setInterval(() => void measureTransfer(), 250);
            void measureTransfer();
          }
        }
        delay = 2_500;
      } catch (cause) {
        stopMeasuring();
        if (!active()) return;
        const problem = await describeApiError(cause, pending.cancelRequested
          ? 'Couldn’t confirm cancellation. Your draft is saved.' : 'Couldn’t prepare the saved photo. Try again.');
        if (!active()) return;
        if (problem.retryAfterSeconds) retryAfter.current = Date.now() + problem.retryAfterSeconds * 1_000;
        diagnostic?.finish({ outcome: problem.status ? 'HTTP_ERROR' : 'UNEXPECTED',
          status: problem.status, traceId: reservationTraceId });
        const permanent = cause instanceof PhotoPreparationError
          || (!pending.id && reserving && problem.status !== undefined
            && ([400, 409, 413, 415, 422].includes(problem.status)
              || (problem.status === 403 && problem.code === 'TERMS_REQUIRED')));
        const audienceReviewRequired = permanent && requiresAudienceReview(problem.code);
        const outcome: RoundDeliveryOutcome = checkingRemote && !pending.cancelRequested
          ? deliveryOutcome(problem.status) : 'rejected';
        const unknownDelivery = !pending.cancelRequested && checkingRemote && outcome === 'unknown'
          && !problem.retryAfterSeconds;
        if (audienceReviewRequired) {
          await save({ ...pending, audienceReviewRequired }).catch(() => {});
          if (!active()) return;
        }
        if (permanent) stopped = true;
        setProgress({
          message: problem.retryAfterSeconds ? 'The app will retry automatically.' : '',
          error: cause instanceof PhotoPreparationError ? cause.message
            : audienceReviewRequired ? audienceChanged
            : problem.code === 'TERMS_REQUIRED' ? new PhotoProcessingError(problem.code).message
            : !permanent && unknownDelivery ? deliveryUnconfirmed
            : problem.message,
          code: cause instanceof PhotoPreparationError ? 'INVALID_PHOTO' : problem.code,
          terminal: permanent,
          cancelling: pending.cancelRequested && !permanent,
          retryScheduled: Boolean(problem.retryAfterSeconds),
          recovery: unknownDelivery ? 'check-delivery' : 'prepare',
          outcome,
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
    return () => { stopped = true; clearTimeout(timer); stopMeasuring(); listener.remove(); };
  }, [accountId, begin, job, receiptKey, revision, sessionId, storageKey]);

  async function start(draft: RoundDraft, friendIds: string[]) {
    if (demoMode || !accountId || !storageKey || (!draft.photoName && !(draft.photoDetailName && draft.photoThumbnailName))
      || starting.current || current.current) return;
    starting.current = true;
    try {
      const next: Pending = {
        key: randomUUID(), photoName: draft.photoName, photoDetailName: draft.photoDetailName,
        photoThumbnailName: draft.photoThumbnailName, photoFrame: draft.photoFrame, photoOverlays: draft.photoOverlays,
        round: {
          publishKey: draft.idempotencyKey, title: draft.title.trim(),
          closesAt: draft.closesAt ? new Date(draft.closesAt) : undefined,
          votingDurationMinutes: draft.votingDurationMinutes,
          audienceConfirmed: true,
          sourceEditionId: draft.measurementRevision ? draft.sourceEditionId : undefined, measurementRevision: draft.measurementRevision,
          questions: draft.questions.map(({ prompt }) => prompt.trim()),
          recipients: { friendIds: [...new Set(friendIds)], groupIds: [] },
        },
      };
      await saveRoundDraft(accountId, draft);
      await encryptedStorage.setItem(storageKey, JSON.stringify(next));
      current.current = next;
      setShowReceipt(false);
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
      if (!progress?.terminal && !pending.audienceReviewRequired && pending.prepared) {
        // A lost reservation or cancellation response must never resume the send on relaunch.
        if (next.id) void stopPhotoTransfer(next.id).catch(() => {});
        setProgress(cancellingSend);
        await encryptedStorage.setItem(storageKey, JSON.stringify(next));
        setJob(next);
        return;
      }
      await encryptedStorage.removeItem(storageKey);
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
    loading, pending: Boolean(job), progress, roundId: receipt?.id, roundTitle: receipt?.title, showReceipt, dismissReceipt, start, cancel,
    rememberResult: async (sent) => {
      if (!receiptKey || !sessionId || !isApiSessionCurrent(sessionId)) return;
      setReceipt(sent);
      await encryptedStorage.setItem(receiptKey, JSON.stringify(sent)).catch(() => {});
    },
    retry: () => {
      if (Date.now() < retryAfter.current) return;
      if (progress?.cancelling && !job?.cancelRequested) {
        void cancel().catch(() => {});
        return;
      }
      if (loading) setReadAttempt((value) => value + 1);
      if (job) setProgress(job.cancelRequested ? cancellingSend : { message: 'Checking delivery…' });
      setRevision((value) => value + 1);
    },
    clearResult: () => {
      setReceipt(undefined);
      setShowReceipt(false);
      if (receiptKey) void encryptedStorage.removeItem(receiptKey).catch(() => {});
    },
  }}>{children}</Context.Provider>;
}

export function useRoundUpload() {
  const upload = useContext(Context);
  if (!upload) throw new Error('RoundUploadProvider is missing');
  return upload;
}
