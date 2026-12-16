import { useRoundUploadExecution } from '@/features/rounds/use-round-upload-execution';
import { randomUUID } from 'expo-crypto';
import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useReducer, useRef, useState } from 'react';
import { api, isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { discardUploadFiles, stopPhotoTransfer } from '@/photo-uploads';
import { clearPendingRoundUpload, clearRoundDraft, readRoundDraft, roundReceiptStorageKey, roundUploadStorageKey, saveRoundDraft, type RoundDraft } from '@/features/rounds/round-draft';
import { encryptedStorage } from '@/secure-local-storage';
import { readSendReceipt, readPendingRoundUpload, type PendingRoundUpload, type SendReceipt } from '@/features/rounds/round-upload-journal';
import { uploadProgress, type RoundUploadProgress } from '@/features/rounds/round-upload-progress';
import { initialUploadViewState, reduceUploadView, type UploadProgressUpdate } from '@/features/rounds/round-upload-state';
import { useSession } from '@/state';

type Pending = PendingRoundUpload;
type Progress = RoundUploadProgress;
export type { SendReceipt } from '@/features/rounds/round-upload-journal';
export { roundPhotoProgress } from '@/features/rounds/round-upload-progress';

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
const cancellingSend = uploadProgress.cancelling;

export function RoundUploadProvider({ children }: PropsWithChildren) {
  const { user, sessionId, demoMode } = useSession();
  const accountId = user?.id;
  const storageKey = accountId && roundUploadStorageKey(accountId);
  const receiptKey = accountId && roundReceiptStorageKey(accountId);
  const [readAttempt, setReadAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; attempt: number }>();
  const loading = Boolean(storageKey && (loaded?.key !== storageKey || loaded.attempt !== readAttempt));
  const [revision, setRevision] = useState(0);
  const [uploadView, dispatchUploadView] = useReducer(reduceUploadView, initialUploadViewState);
  const { job, progress, receipt, showReceipt } = uploadView;
  const setProgress = useCallback((value: UploadProgressUpdate) => dispatchUploadView({ type: 'progress', value }), []);
  const current = useRef<Pending>(undefined);
  const dismissReceipt = useCallback(() => dispatchUploadView({ type: 'dismiss' }), []);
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
      encryptedStorage.getItem(receiptKey).then(readSendReceipt).catch(() => undefined),
    ]).then(async ([saved, savedReceipt]) => {
      if (!active) return;
      const pending = saved === null ? undefined : readPendingRoundUpload(saved);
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
      dispatchUploadView({ type: 'restore', job: pending, receipt: savedReceipt, recovered });
      setLoaded({ key: storageKey, attempt: readAttempt });
    }).catch(() => {
      if (active) setProgress({ message: '', error: checkingDelivery
        ? 'Couldn’t check whether your round was sent. Your draft is saved.' : 'Couldn’t open the saved upload.' });
    });
    return () => { active = false; };
  }, [setProgress, accountId, demoMode, readAttempt, storageKey, receiptKey, sessionId]);

  useRoundUploadExecution({
    accountId, sessionId, storageKey, receiptKey, job, revision, current, cancelling,
    pendingWrite, retryAfter, setProgress, dispatchUploadView,
  });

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
      dispatchUploadView({ type: 'start', job: next });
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
        dispatchUploadView({ type: 'cancel', job: next });
        return;
      }
      await encryptedStorage.removeItem(storageKey);
      current.current = undefined;
      discardUploadFiles(pending.key);
      dispatchUploadView({ type: 'finish' });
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
      if (demoMode) { dispatchUploadView({ type: 'remember', receipt: sent }); return; }
      if (!receiptKey || !sessionId || !isApiSessionCurrent(sessionId)) return;
      dispatchUploadView({ type: 'remember', receipt: sent });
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
      dispatchUploadView({ type: 'clear' });
      if (receiptKey) void encryptedStorage.removeItem(receiptKey).catch(() => {});
    },
  }}>{children}</Context.Provider>;
}

export function useRoundUpload() {
  const upload = useContext(Context);
  if (!upload) throw new Error('RoundUploadProvider is missing');
  return upload;
}
