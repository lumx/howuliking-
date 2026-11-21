import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { createContext, type PropsWithChildren, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { MediaUploadInput, QueuedRoundInput } from '@howuliking/api-client';
import { api, isApiSessionCurrent } from '@/api';
import { beginDiagnostic } from '@/diagnostic-events';
import { describeApiError } from '@/api-errors';
import { PhotoPreparationError } from '@/prepare-photo';
import { discardUploadFiles, PhotoProcessingError, photoTransferFailed, prepareUpload, stopPhotoTransfer,
  transferPhoto, uploadPending } from '@/photo-uploads';
import { clearRoundDraft, draftPhoto, roundUploadStorageKey, saveRoundDraft, type RoundDraft } from '@/round-draft';
import { useSession } from '@/state';

type Pending = {
  key: string;
  photoName: string;
  round: QueuedRoundInput;
  prepared?: MediaUploadInput;
  id?: string;
};

type Progress = {
  message: string;
  error?: string;
  code?: string;
  terminal?: boolean;
};

type RoundUpload = {
  loading: boolean;
  pending: boolean;
  progress?: Progress;
  roundId?: string;
  start(draft: RoundDraft): Promise<void>;
  cancel(): Promise<void>;
  retry(): void;
  clearResult(): void;
};

const Context = createContext<RoundUpload | undefined>(undefined);
const preparing = { message: 'Preparing photo…' };
const transferring = { message: 'Uploading photo…' };
const processing = { message: 'Processing photo and sending round…' };
const syncMessage = 'Couldn’t check the upload. Your draft is saved.';

export function RoundUploadProvider({ children }: PropsWithChildren) {
  const { user, sessionId } = useSession();
  const accountId = user?.id;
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
    let scheduled = false;
    let attempted = false;
    let delay = 1_500;
    let timer: ReturnType<typeof setTimeout>;
    const active = () => !stopped && !cancelling.current
      && current.current?.key === job.key && isApiSessionCurrent(sessionId);
    const schedule = () => {
      clearTimeout(timer);
      if (active() && AppState.currentState === 'active') {
        timer = setTimeout(() => void reconcile(), delay);
      }
    };
    const save = async (next: Pending) => {
      await AsyncStorage.setItem(storageKey, JSON.stringify(next));
      if (active()) current.current = next;
    };

    async function reconcile() {
      if (!active() || running || cancelling.current) return;
      running = true;
      const diagnostic = beginDiagnostic('ROUND_RECONCILIATION');
      let reservationTraceId: string | undefined;
      let pending = current.current!;
      try {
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
        if (!status || (status.status === 'UPLOADING' && !scheduled && status.uploadUntil.getTime() > Date.now())) {
          attempted = true;
          status = await api.reserveMediaUpload(pending.key, prepared, sessionId!);
          if (!active()) return;
          if (!pending.id) {
            pending = { ...pending, id: status.id };
            await save(pending);
          }
          if (status.status === 'UPLOADING' && active()) {
            scheduled = true;
            setProgress(transferring);
            void transferPhoto(status, job!.key).catch(() => {
              if (active()) setProgress({ ...transferring, error: 'Couldn’t upload the photo. Your draft is saved.' });
            });
          }
        }
        if (!active()) return;
        reservationTraceId = status.reservationTraceId;
        const transferFailed = await photoTransferFailed(status, true);
        if (!active()) return;
        if (status.status === 'SUCCEEDED' && status.roundId) {
          await clearRoundDraft(accountId!);
          await AsyncStorage.removeItem(storageKey!);
          discardUploadFiles(job!.key);
          if (active()) {
            current.current = undefined;
            setJob(undefined);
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
        } else if (transferFailed) {
          setProgress({ ...transferring, error: 'Couldn’t upload the photo. Your draft is saved.' });
        } else {
          setProgress((previous) => previous?.message === transferring.message && previous.error ? previous : transferring);
        }
        delay = 2_500;
      } catch (cause) {
        if (!active()) return;
        const problem = await describeApiError(cause, syncMessage);
        if (!active()) return;
        diagnostic?.finish({ outcome: problem.status ? 'HTTP_ERROR' : 'UNEXPECTED',
          status: problem.status, traceId: reservationTraceId });
        const permanent = cause instanceof PhotoPreparationError
          || (!pending.id && attempted && problem.status !== undefined && [400, 409, 413, 415, 422].includes(problem.status));
        if (permanent) stopped = true;
        setProgress({
          message: '',
          error: cause instanceof PhotoPreparationError ? cause.message : problem.message,
          code: cause instanceof PhotoPreparationError ? 'INVALID_PHOTO' : problem.code,
          terminal: permanent,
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
  }, [accountId, job, revision, sessionId, storageKey]);

  async function start(draft: RoundDraft) {
    if (!accountId || !storageKey || !draft.photoName || starting.current || current.current) return;
    starting.current = true;
    try {
      const next: Pending = {
        key: randomUUID(), photoName: draft.photoName,
        round: {
          publishKey: draft.idempotencyKey, title: draft.title.trim(),
          questions: draft.questions.map(({ prompt }) => prompt.trim()),
          recipients: { friendIds: draft.friendIds, groupIds: draft.groupIds },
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
    try {
      if (!progress?.terminal) {
        setProgress({ message: 'Cancelling send…' });
        const prepared = pending.prepared;
        // A reservation response can be lost. Resolve the original key before giving up its send intent.
        if (prepared) {
          const id = pending.id ?? (await api.reserveMediaUpload(pending.key, prepared, sessionId)).id;
          await api.cancelMediaUpload(id, sessionId);
          await stopPhotoTransfer(id).catch(() => {});
        }
      }
      current.current = undefined;
      await AsyncStorage.removeItem(storageKey);
      discardUploadFiles(pending.key);
      setJob(undefined);
      setProgress(undefined);
    } catch (cause) {
      current.current = pending;
      const problem = await describeApiError(cause, 'Couldn’t cancel. Check the round status and try again.');
      setProgress({ message: '', error: problem.message, terminal: progress?.terminal, code: progress?.code });
      if (!progress?.terminal) setRevision((value) => value + 1);
      throw cause;
    } finally {
      cancelling.current = false;
    }
  }

  return <Context.Provider value={{
    loading, pending: Boolean(job), progress, roundId, start, cancel,
    retry: () => {
      if (loading) setReadAttempt((value) => value + 1);
      if (job) setProgress({ message: 'Checking upload…' });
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
