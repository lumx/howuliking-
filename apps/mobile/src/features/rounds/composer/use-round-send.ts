import { useState } from 'react';
import { Keyboard } from 'react-native';
import { ResponseError, RoundsApi } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent, newIdempotencyKey } from '@/api';
import { describeApiError } from '@/api-errors';
import { useProductAnalytics } from '@/product-analytics';
import { useRoundUpload, type SendReceipt } from '@/round-upload';
import { useSession, publishDemoRound } from '@/state';
import { type RoundDraft, clearRoundDraft, saveRoundDraft } from '../round-draft';
import { deadlineIssue, deadlinePassedMessage } from '../round-deadline';
import {
  type RoundDeliveryOutcome, type RoundDeliveryStage, deliveryOutcome, deliveryUnconfirmed,
  requiresAudienceReview,
} from '../round-delivery';
import type { useRoundDraft } from './use-round-draft';

type SendError = { message: string; next: 'upload' | 'replace' | 'send'; outcome?: RoundDeliveryOutcome };

// A rejected send can be edited. A lost response must keep the original retry key.
function rejectedDraft(draft: RoundDraft, code?: string): RoundDraft | undefined {
  if (requiresAudienceReview(code)) return { ...draft, audienceReviewRequired: true };
  if (code === 'ROUND_DEADLINE_PASSED') return { ...draft, step: 'moment', idempotencyKey: newIdempotencyKey() };
  if (code === 'TEXT_FLAGGED') return { ...draft, textRejected: true };
  if (code === 'PHOTO_FLAGGED') return { ...draft, photoRejected: true };
}

export function useRoundSend(accountId: string, drafts: ReturnType<typeof useRoundDraft>,
  setDeadlineError: (message: string) => void) {
  const { operationRef, getCurrentDraft, saveEdits, commitDraft } = drafts;
  const { sessionId, demoMode, user } = useSession();
  const { record, currentGrant } = useProductAnalytics();
  const background = useRoundUpload();
  const [stage, setStage] = useState<RoundDeliveryStage>();
  const [sendError, setSendError] = useState<SendError>();
  const [sent, setSent] = useState(false);

  async function showPublished({ id, title }: SendReceipt) {
    if (!sessionId || (!demoMode && !isApiSessionCurrent(sessionId))) return;
    await background.rememberResult({ id, title });
    if (!demoMode && !isApiSessionCurrent(sessionId)) return;
    operationRef.current = 'sent';
    await clearRoundDraft(accountId).catch(() => {});
    if (demoMode || isApiSessionCurrent(sessionId)) setSent(true);
  }

  async function send(attempt: RoundDraft, recipients: { friendIds: string[]; groupIds: string[] }, stillAvailable: boolean) {
    if (!sessionId || background.pending || operationRef.current) return;
    if (!attempt.publishPending) attempt.measurementRevision = attempt.sourceEditionId ? currentGrant() : undefined;
    record('SEND_ATTEMPT');
    operationRef.current = 'publishing';
    Keyboard.dismiss();
    setSendError(undefined);
    let phase: RoundDeliveryStage = 'saving';
    try {
      if (demoMode) {
        setStage(phase);
        await saveRoundDraft(accountId, attempt);
        phase = 'sending';
        setStage(phase);
        const saved = await publishDemoRound(attempt, recipients.friendIds, user, sessionId);
        return await showPublished(saved.round);
      }
      if (!attempt.assetId && !attempt.publishPending) {
        setStage(phase);
        await background.start(attempt, recipients.friendIds);
        return;
      }
      const { idempotencyKey, assetId, measurementRevision } = attempt;
      const rounds = new RoundsApi(createApiConfiguration({ sessionId }));
      if (attempt.publishPending) {
        phase = 'checking';
        setStage(phase);
        const existing = await rounds.getPublishedRound({ idempotencyKey }).catch(cause => {
          if (cause instanceof ResponseError && cause.response.status === 404) return undefined;
          throw cause;
        });
        if (existing) return await showPublished(existing);
      }

      if (!assetId) throw new Error('A prepared photo is required.');
      phase = 'saving';
      setStage(phase);
      await commitDraft({ ...attempt, publishPending: true, audienceReviewRequired: false,
        publishRecipientIds: attempt.publishPending ? attempt.publishRecipientIds : recipients.friendIds });
      phase = 'sending';
      setStage(phase);
      const round = await rounds.publishRound({ idempotencyKey, publishRoundRequest: {
        title: attempt.title.trim(), assetId, recipients, questions: attempt.questions.map(q => q.prompt),
        closesAt: attempt.closesAt ? new Date(attempt.closesAt) : undefined,
        votingDurationMinutes: attempt.votingDurationMinutes,
        sourceEditionId: measurementRevision ? attempt.sourceEditionId : undefined, measurementRevision,
        audienceConfirmed: recipients.groupIds.length === 0 ? true : undefined,
      } });
      await showPublished(round);
    } catch (cause) {
      if (demoMode && phase === 'sending') {
        if (deadlineIssue(attempt.closesAt)) {
          setDeadlineError(deadlinePassedMessage);
          const next = { ...attempt, step: 'moment' as const };
          await saveEdits(next);
        } else {
          const problem = await describeApiError(cause, 'Couldn’t save this demo round. Try again.');
          setSendError({ message: problem.message, next: 'send' });
        }
      } else {
        await showSendError(cause, phase, stillAvailable);
      }
    } finally {
      if (operationRef.current === 'publishing') operationRef.current = undefined;
      setStage(undefined);
    }
  }

  async function showSendError(cause: unknown, phase: RoundDeliveryStage, stillAvailable: boolean) {
    if (phase === 'saving') {
      setSendError({ message: 'Couldn’t save the draft on this device. Keep this screen open and try again.', next: 'send' });
      return;
    }
    const problem = await describeApiError(cause, 'Couldn’t send the round. Try again.');
    const current = getCurrentDraft();
    if (!current) return;
    const editable = { ...current, publishPending: false, publishRecipientIds: undefined };
    const code = phase === 'sending' ? problem.code : undefined;
    const corrected = rejectedDraft(editable, code);
    if (corrected) {
      if (code === 'PHOTO_FLAGGED') corrected.assetId = undefined;
      await saveEdits(corrected);
      if (code === 'ROUND_DEADLINE_PASSED') setDeadlineError(deadlinePassedMessage);
      return;
    }
    if (code === 'PHOTO_NOT_FOUND' || code === 'PHOTO_REUPLOAD_REQUIRED') {
      await saveEdits({ ...editable, assetId: undefined });
      setSendError({
        message: problem.code === 'PHOTO_REUPLOAD_REQUIRED'
          ? stillAvailable ? 'Upload your saved photo again for safety checks.' : 'Choose a photo for safety checks.'
          : stillAvailable ? 'The upload expired. Retry using the saved photo.'
          : 'The upload expired and the photo is no longer on this device. Choose a replacement below.',
        next: stillAvailable ? 'upload' : 'replace',
      });
      return;
    }
    if (problem.code === 'IDEMPOTENCY_MISMATCH') {
      setSendError({ message: 'An earlier version was already sent. Check delivery to open that round.', next: 'send', outcome: 'unknown' });
      return;
    }
    const outcome = deliveryOutcome(problem.status);
    if (phase === 'sending' && outcome === 'rejected'
      && problem.status !== undefined && problem.status >= 400 && problem.status < 500
      && ![401, 403, 429].includes(problem.status)) {
      if (problem.code === 'ROUND_UNAVAILABLE') editable.idempotencyKey = newIdempotencyKey();
      await saveEdits(editable);
    }
    const uncertain = getCurrentDraft()?.publishPending && outcome === 'unknown' && !problem.retryAfterSeconds;
    setSendError({ message: uncertain ? deliveryUnconfirmed : problem.message, next: 'send', outcome });
  }

  async function finishBackgroundDraft(openAudience: () => void) {
    const draft = getCurrentDraft();
    if (!draft) return;
    setSendError(undefined);
    const code = background.progress?.code;
    const reviewRequired = requiresAudienceReview(code);
    try {
      const corrected = rejectedDraft(draft, code === 'INVALID_PHOTO' || code === 'IMAGE_TOO_LARGE' ? 'PHOTO_FLAGGED' : code);
      if (corrected) await commitDraft(corrected);
      if (code === 'ROUND_DEADLINE_PASSED') setDeadlineError(deadlinePassedMessage);
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t update the saved send. Try again.');
      setSendError({ message: problem.message, next: 'send' });
      return;
    }
    // The upload provider publishes cancellation failures through its progress state.
    try { await background.cancel(); } catch { return; }
    if (reviewRequired) openAudience();
  }

  return { background, stage, sendError, setSendError, sent, send, finishBackgroundDraft };
}
