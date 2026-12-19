import { useProductAnalytics } from '@/product-analytics';
import { randomUUID } from 'expo-crypto';
import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { MediaApi, RoundsApi, type MediaUploadInput } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { beginDiagnostic } from '@/diagnostic-events';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { PhotoPreparationError } from '@/prepare-photo';
import { discardUploadFiles, failedPhotoTransfers, PhotoProcessingError, prepareUpload, prepareUploadFromFiles, RoundPhotoTransfers,
  signalUploadSuccess, stopPhotoTransfer, uploadPending } from '@/photo-uploads';
import { clearPendingRoundUpload, clearRoundDraft, draftPhoto, readRoundDraft, roundReceiptStorageKey, roundUploadStorageKey, saveRoundDraft, type RoundDraft } from '@/features/rounds/round-draft';
import { encryptedStorage } from '@/secure-local-storage';
import { audienceChanged, deliveryOutcome, deliveryUnconfirmed, requiresAudienceReview, type RoundDeliveryOutcome } from '@/features/rounds/round-delivery';
import { readPendingRoundUpload, type PendingRoundUpload, type SendReceipt } from '@/features/rounds/round-upload-journal';
import { uploadProgress, type RoundUploadProgress } from '@/features/rounds/round-upload-progress';
import { useSession } from '@/state';

type Pending = PendingRoundUpload;
type Progress = RoundUploadProgress;
export type { SendReceipt } from '@/features/rounds/round-upload-journal';
export { roundPhotoProgress } from '@/features/rounds/round-upload-progress';

const Context = createContext<ReturnType<typeof useRoundUploadState> | undefined>(undefined);
const { preparing, transferring, confirming, processing, cancelling: cancellingSend } = uploadProgress;

function useRoundUploadState() {
  const { user, sessionId, demoMode } = useSession();
  const accountId = user?.id;
  const rounds = useMemo(() => new RoundsApi(createApiConfiguration({ sessionId })), [sessionId]);
  const { begin } = useProductAnalytics();
  const failedUpload = useRef<{ key: string; record: ReturnType<typeof begin> }>(undefined);
  const storageKey = accountId && roundUploadStorageKey(accountId);
  const receiptKey = accountId && roundReceiptStorageKey(accountId);
  const [readAttempt, setReadAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; attempt: number }>();
  const loading = Boolean(storageKey && (loaded?.key !== storageKey || loaded.attempt !== readAttempt));
  const [job, setJob] = useState<Pending>();
  const current = useRef<Pending>(undefined);
  const [progress, setProgress] = useState<Progress>();
  const [receipt, setReceipt] = useState<SendReceipt & { visible?: boolean }>();
  const dismissReceipt = useCallback(() => setReceipt(value => value?.visible ? { ...value, visible: false } : value), []);
  const starting = useRef(false);
  const cancelling = useRef(false);
  const pendingWrite = useRef<Promise<void>>(undefined);
  const retryAfter = useRef(0);

  // Keep the journal replayable until proof of publication is safely stored.
  const finish = useCallback(async (active: () => boolean, published?: SendReceipt, pending?: Pending) => {
    if (!accountId || !storageKey || !receiptKey || !active()) return;
    const sent = published && { id: published.id, title: published.title };
    if (sent) {
      await encryptedStorage.setItem(receiptKey, JSON.stringify(sent));
      if (!active()) return;
      await clearRoundDraft(accountId);
      if (!active()) return;
    }
    await encryptedStorage.removeItem(storageKey);
    if (pending) discardUploadFiles(pending.key);
    if (!active()) return;
    current.current = undefined;
    setJob(undefined);
    setProgress(undefined);
    if (sent) {
      setReceipt({ ...sent, visible: true });
      if (pending && failedUpload.current?.key === pending.key) failedUpload.current.record('RETRY_SUCCEEDED');
    }
    failedUpload.current = undefined;
    return true;
  }, [accountId, receiptKey, storageKey]);

  useEffect(() => {
    if (!accountId || !storageKey || !receiptKey) return;
    let active = true;
    let checkingDelivery = false;
    void Promise.all([
      demoMode ? clearPendingRoundUpload(accountId).then(() => null) : encryptedStorage.getItem(storageKey),
      encryptedStorage.getItem(receiptKey).then(value => value ? JSON.parse(value) as SendReceipt : undefined).catch(() => undefined),
    ]).then(async ([saved, savedReceipt]) => {
      if (!active) return;
      const pending = saved === null ? undefined : readPendingRoundUpload(saved);
      setReceipt(savedReceipt);
      if (saved !== null && !pending) {
        // The draft is independent of the upload journal. A lost response may hide a successful send.
        const draft = await readRoundDraft(accountId);
        if (!active || !sessionId || !isApiSessionCurrent(sessionId)) return;
        const currentSession = () => active && isApiSessionCurrent(sessionId);
        let sent: SendReceipt | undefined;
        if (draft?.idempotencyKey) {
          checkingDelivery = true;
          sent = await rounds.getPublishedRound({ idempotencyKey: draft.idempotencyKey }).catch(cause => {
            if (accessDenialStatus(cause) !== 404) throw cause;
            return undefined;
          });
          checkingDelivery = false;
        }
        if (!await finish(currentSession, sent)) return;
      } else {
        current.current = pending;
        setJob(pending);
        setProgress(undefined);
      }
      setLoaded({ key: storageKey, attempt: readAttempt });
    }).catch(() => {
      if (active) setProgress({ message: '', error: checkingDelivery
        ? 'Couldn’t check whether your round was sent. Your draft is saved.' : 'Couldn’t open the saved upload.' });
    });
    return () => { active = false; };
  }, [accountId, demoMode, finish, readAttempt, rounds, storageKey, receiptKey, sessionId]);

  useEffect(() => {
    if (!accountId || !storageKey || !sessionId || !job) return;
    let stopped = false;
    let running = false;
    const media = new MediaApi(createApiConfiguration({ sessionId }));
    const transfers = new RoundPhotoTransfers();
    let transferInterrupted = false;
    let byteSample: { id: string; input: MediaUploadInput } | undefined;
    let sampling = false;
    let checkedFullTransfer = false;
    let progressTimer: ReturnType<typeof setInterval> | undefined;
    const startedAt = Date.now();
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
        if (!active() || byteSample !== sample || AppState.currentState !== 'active') return;
        // Move one scheduled check forward. Only the server can confirm publication.
        if (percent === 100 && !checkedFullTransfer && !running) {
          checkedFullTransfer = true;
          clearTimeout(timer);
          void reconcile();
        }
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
      if (!active() || running) return;
      if (Date.now() < retryAfter.current) {
        schedule();
        return;
      }
      running = true;
      const diagnostic = beginDiagnostic('ROUND_RECONCILIATION');
      let reservationTraceId: string | undefined;
      let phase: 'prepare' | 'check' | 'reserve' = 'prepare';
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
        phase = 'check';
        let status = pending.id ? await media.getMediaUpload({ id: pending.id }) : undefined;
        if (!active()) return;
        reservationTraceId = status?.reservationTraceId;
        const nativeFailures = status && !pending.cancelRequested ? await failedPhotoTransfers(status, !!prepared.thumbnail) : [];
        if (!active()) return;
        const failedVariants = new Set(transfers.started ? [...transfers.failedVariants, ...nativeFailures] : []);
        if (!status || (!pending.cancelRequested && !transferInterrupted && status.status === 'UPLOADING'
          && (failedVariants.size || transfers.needsReservation(status)))) {
          phase = 'reserve';
          status = await media.reserveMediaUpload({ idempotencyKey: pending.key, mediaUploadInput: prepared });
          phase = 'check';
          if (!active()) return;
          if (!pending.id) {
            pending = { ...pending, id: status.id };
            await save(pending);
          }
          if (!pending.cancelRequested && status.status === 'UPLOADING' && active()) {
            transferInterrupted = Boolean(status.transfers?.some(({ variant }) => failedVariants.has(variant)));
            if (!transferInterrupted) transfers.sendMissing(status, pending.key);
          }
        }
        if (!active()) return;
        reservationTraceId = status.reservationTraceId;
        if ((status.status === 'SUCCEEDED' && status.roundId) || pending.cancelRequested) {
          stopMeasuring();
          if (pending.cancelRequested && uploadPending(status)) {
            await media.cancelMediaUpload({ id: status.id });
          }
          if (!active()) return;
          const sent = status.roundId ? { id: status.roundId, title: pending.round.title } : undefined;
          if (await finish(active, sent, pending)) {
            diagnostic?.finish({ outcome: 'SUCCESS', traceId: reservationTraceId });
            if (sent && !pending.cancelRequested) signalUploadSuccess(status.id);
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
        // Check promptly while short uploads finish, then ease off for longer checks.
        delay = Date.now() - startedAt < 10_000 ? 1_000 : 2_500;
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
          || (!pending.id && phase === 'reserve' && problem.status !== undefined
            && ([400, 409, 413, 415, 422].includes(problem.status)
              || (problem.status === 403 && problem.code === 'TERMS_REQUIRED')));
        const audienceReviewRequired = permanent && requiresAudienceReview(problem.code);
        const outcome: RoundDeliveryOutcome = phase !== 'prepare' && !pending.cancelRequested
          ? deliveryOutcome(problem.status) : 'rejected';
        const unknownDelivery = outcome === 'unknown' && !problem.retryAfterSeconds;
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
  }, [accountId, begin, finish, job, sessionId, storageKey]);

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
      if (!sessionId || !isApiSessionCurrent(sessionId)) return;
      await saveRoundDraft(accountId, draft);
      if (!isApiSessionCurrent(sessionId)) return;
      await encryptedStorage.setItem(storageKey, JSON.stringify(next));
      if (!isApiSessionCurrent(sessionId)) return;
      current.current = next;
      dismissReceipt();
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
      const active = () => current.current === next && isApiSessionCurrent(sessionId);
      await pendingWrite.current?.catch(() => {});
      if (!active()) return;
      if (!progress?.terminal && !pending.audienceReviewRequired && pending.prepared) {
        // A lost reservation or cancellation response must never resume the send on relaunch.
        if (next.id) void stopPhotoTransfer(next.id).catch(() => {});
        setProgress(cancellingSend);
        await encryptedStorage.setItem(storageKey, JSON.stringify(next));
        if (active()) setJob(next);
        return;
      }
      const sent = progress?.code === 'IDEMPOTENCY_MISMATCH'
        ? await rounds.getPublishedRound({ idempotencyKey: pending.round.publishKey }) : undefined;
      await finish(active, sent, pending);
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t cancel. Check the round status and try again.');
      if (current.current === next && isApiSessionCurrent(sessionId)) setProgress({ message: '', error: problem.message, terminal: progress?.terminal, code: progress?.code,
        cancelling: !progress?.terminal });
      throw cause;
    } finally {
      cancelling.current = false;
    }
  }

  return {
    loading, pending: Boolean(job), progress, roundId: receipt?.id, roundTitle: receipt?.title, showReceipt: Boolean(receipt?.visible), dismissReceipt, start, cancel,
    rememberResult: async (sent: SendReceipt) => {
      if (demoMode) { setReceipt(sent); return; }
      if (!receiptKey || !sessionId || !isApiSessionCurrent(sessionId)) return;
      await encryptedStorage.setItem(receiptKey, JSON.stringify(sent));
      if (isApiSessionCurrent(sessionId)) setReceipt(sent);
    },
    retry: () => {
      if (Date.now() < retryAfter.current) return;
      if (progress?.cancelling && !job?.cancelRequested) {
        void cancel().catch(() => {});
        return;
      }
      if (loading) setReadAttempt((value) => value + 1);
      if (job) setProgress(job.cancelRequested ? cancellingSend : { message: 'Checking delivery…' });
      if (current.current) setJob({ ...current.current });
    },
    clearResult: () => {
      setReceipt(undefined);
      if (receiptKey) void encryptedStorage.removeItem(receiptKey).catch(() => {});
    },
  };
}

export function RoundUploadProvider({ children }: PropsWithChildren) {
  return <Context.Provider value={useRoundUploadState()}>{children}</Context.Provider>;
}

export function useRoundUpload() {
  const upload = useContext(Context);
  if (!upload) throw new Error('RoundUploadProvider is missing');
  return upload;
}
