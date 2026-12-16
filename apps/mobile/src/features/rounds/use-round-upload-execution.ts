import { useProductAnalytics } from '@/product-analytics';
import { addNetworkStateListener } from 'expo-network';
import { type RefObject, type Dispatch, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import type { MediaUploadInput } from '@howuliking/api-client';
import { api, isApiSessionCurrent } from '@/api';
import { beginDiagnostic } from '@/diagnostic-events';
import { describeApiError } from '@/api-errors';
import { PhotoPreparationError } from '@/prepare-photo';
import { discardUploadFiles, failedPhotoTransfers, PhotoProcessingError, prepareUpload, prepareUploadFromFiles, RoundPhotoTransfers, stopPhotoTransfer, uploadPending } from '@/photo-uploads';
import { clearRoundDraft, draftPhoto } from '@/features/rounds/round-draft';
import { encryptedStorage } from '@/secure-local-storage';
import { audienceChanged, deliveryOutcome, deliveryUnconfirmed, requiresAudienceReview, type RoundDeliveryOutcome } from '@/features/rounds/round-delivery';
import { type PendingRoundUpload as Pending } from '@/features/rounds/round-upload-journal';
import { uploadProgress } from '@/features/rounds/round-upload-progress';
import { type UploadProgressUpdate, type UploadViewAction } from '@/features/rounds/round-upload-state';

const { preparing, transferring, confirming, processing, cancelling: cancellingSend } = uploadProgress;

type Execution = {
  accountId?: string;
  sessionId?: string;
  storageKey?: string;
  receiptKey?: string;
  job?: Pending;
  revision: number;
  current: RefObject<Pending | undefined>;
  cancelling: RefObject<boolean>;
  pendingWrite: RefObject<Promise<void> | undefined>;
  retryAfter: RefObject<number>;
  setProgress: (progress: UploadProgressUpdate) => void;
  dispatchUploadView: Dispatch<UploadViewAction>;
};

export function useRoundUploadExecution({
  accountId, sessionId, storageKey, receiptKey, job, revision, current, cancelling, pendingWrite,
  retryAfter, setProgress, dispatchUploadView,
}: Execution) {
  const { begin } = useProductAnalytics();
  const failedUpload = useRef<{ key: string; record: ReturnType<typeof begin> }>(undefined);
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
            dispatchUploadView({ type: 'finish', sent });
            if (status.roundId && failedUpload.current?.key === pending.key) failedUpload.current.record('RETRY_SUCCEEDED');
            failedUpload.current = undefined;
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
          if (!byteSample && AppState.currentState === 'active') {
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
      else stopMeasuring();
    });
    let disconnected = false;
    const network = addNetworkStateListener(({ isConnected }) => {
      if (isConnected === undefined) return;
      const reconnected = disconnected && isConnected;
      disconnected = !isConnected;
      // Check the original job. Only an explicit retry can restart an interrupted transfer.
      if (reconnected && AppState.currentState === 'active') void reconcile();
    });
    return () => { stopped = true; clearTimeout(timer); stopMeasuring(); listener.remove(); network.remove(); };
  }, [setProgress, accountId, begin, job, receiptKey, revision, sessionId, storageKey,
    current, cancelling, pendingWrite, retryAfter, dispatchUploadView]);
}
