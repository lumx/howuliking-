import { Keyboard } from 'react-native';
import { ResponseError, type Round } from '@howuliking/api-client';
import { randomUUID } from 'expo-crypto';
import { api, isApiSessionCurrent, newIdempotencyKey } from '@/api';
import { describeApiError } from '@/api-errors';
import { appendPendingQuestion, questionDraftError } from '@/features/rounds/question-draft';
import { clearRoundDraft, saveRoundDraft, type RoundDraft } from '@/features/rounds/round-draft';
import { deliveryOutcome, deliveryUnconfirmed, recipientsForRoundSend, requiresAudienceReview, sendRoundDraft, type RoundDeliveryStage } from '@/features/rounds/round-delivery';
import { deadlineIssue, deadlinePassedMessage } from '@/features/rounds/round-deadline';
import { type ComposerState } from './use-round-composer';
import { type DraftReview } from './draft-review';

export function roundActions(draft: RoundDraft, state: ComposerState, review: DraftReview) {
  const {
    router, publishDemoRound, sessionId, demoMode, background, record, currentGrant,
    setChoosingAudience, setShowMomentErrors, deadlineError, setDeadlineError,
    setShowQuestionErrors, setReviewingFriends, editor, titleField, audience, checkAudience,
    setSaveFailed, setStage, setSendError, setSent, getCurrentDraft, finished,
    publishingNow, pickingPhoto, returnFromQuestions, photoBusy, templateUnresolved,
    saveEdits, commitDraft, update, accountId,
  } = state;
  const {
    step, sourcePhoto, detail, thumb, questionIssue, pendingIssue, photoIssue, titleIssue,
    closingIssue, momentIssue, canPreview, replacePhoto,
  } = review;

  function validateQuestions(issue: string | undefined) {
    if (!issue) return true;
    setShowQuestionErrors(true);
    editor.current?.focusInvalid();
    return false;
  }

  function validateMoment() {
    setShowMomentErrors(true);
    if (!momentIssue) {
      if (questionIssue && step === 'send') editQuestions('send');
      return validateQuestions(questionIssue);
    }
    if (questionIssue) setShowQuestionErrors(true);
    if (closingIssue && !photoIssue && !titleIssue) setDeadlineError(closingIssue);
    if (step === 'moment') {
      if (photoIssue || titleIssue) {
        editor.current?.revealHeader();
        if (!photoIssue && titleIssue) requestAnimationFrame(() => titleField.current?.focus());
      } else if (deadlineError) editor.current?.revealFooter();
    } else update({ step: 'moment' });
    return false;
  }

  function editQuestions(from: 'moment' | 'send') {
    returnFromQuestions.current = from;
    update({ step: 'questions' });
  }

  function finishEditingQuestions(step: 'moment' | 'send') {
    if (!validateQuestions(step === 'send' ? questionIssue : pendingIssue)) return;
    const current = getCurrentDraft();
    const ready = current && appendPendingQuestion(current, randomUUID);
    if (ready) update({ ...ready, step });
  }

  async function editAsTemplate() {
    const current = getCurrentDraft();
    if (!current || !validateQuestions(questionDraftError(current))) return;
    const ready = appendPendingQuestion(current, randomUUID);
    if (!ready) return;
    try {
      await commitDraft({ ...current, ...ready });
      router.push({ pathname: '/templates', params: { fromDraft: '1' } });
    } catch { setSaveFailed(true); }
  }

  async function showPublished(round: Round) {
    finished.current = true;
    await background.rememberResult({ id: round.id, title: round.title });
    await clearRoundDraft(accountId).catch(() => {});
    if (sessionId && isApiSessionCurrent(sessionId)) setSent(true);
  }

  function openAudience() {
    const current = getCurrentDraft() ?? draft;
    setReviewingFriends(!current.publishPending && Boolean(current.audienceReviewRequired || current.friendIds.length || current.groupIds.length));
    checkAudience();
    setChoosingAudience(true);
  }

  async function publish(reviewedAudience = false) {
    const current = getCurrentDraft();
    const attempt = current && { ...current };
    if (!sessionId || !attempt || background.pending || attempt.photoRejected || attempt.textRejected || photoBusy || pickingPhoto.current || publishingNow.current || finished.current) return;
    if (attempt.audienceReviewRequired && !attempt.publishPending && !reviewedAudience) {
      openAudience();
      return;
    }
    const recipients = recipientsForRoundSend(attempt, audience);
    if (!recipients || (!attempt.publishPending && (replacePhoto || !canPreview || Boolean(questionIssue) || templateUnresolved))) return;
    if (!attempt.publishPending && deadlineIssue(attempt.closesAt)) {
      setDeadlineError(deadlinePassedMessage);
      update({ step: 'moment' });
      return;
    }
    if (!attempt.publishPending) attempt.measurementRevision = attempt.sourceEditionId ? currentGrant() : undefined;
    record('SEND_ATTEMPT');
    publishingNow.current = true;
    Keyboard.dismiss();
    setSendError(undefined);
    let phase: RoundDeliveryStage = 'saving';
    try {
      if (demoMode) {
        setStage('saving');
        await saveRoundDraft(accountId, attempt);
        phase = 'sending';
        setStage(phase);
        const saved = await publishDemoRound(attempt, recipients.friendIds);
        finished.current = true;
        await clearRoundDraft(accountId).catch(() => {});
        await background.rememberResult({ id: saved.round.id, title: saved.round.title });
        setSent(true);
        return;
      }
      if (!attempt.assetId && !attempt.publishPending) {
        setStage('saving');
        await background.start(attempt, recipients.friendIds);
        return;
      }
      const result = await sendRoundDraft(attempt, {
        checkDelivery: async () => {
          try {
            return await api.publishedRound(attempt.idempotencyKey, sessionId);
          } catch (cause) {
            if (cause instanceof ResponseError && cause.response.status === 404) return undefined;
            throw cause;
          }
        },
        save: (fields) => commitDraft({ ...attempt, ...fields, audienceReviewRequired: false,
          publishRecipientIds: attempt.publishPending ? attempt.publishRecipientIds : recipients.friendIds }),
        publish: (assetId) => api.createRound({
          title: attempt.title.trim(), assetId, questions: attempt.questions, closesAt: attempt.closesAt,
          votingDurationMinutes: attempt.votingDurationMinutes,
          sourceEditionId: attempt.sourceEditionId, measurementRevision: attempt.measurementRevision,
          audienceConfirmed: recipients.groupIds.length === 0 ? true : undefined,
          ...recipients, idempotencyKey: attempt.idempotencyKey,
        }, sessionId),
        setStage: (value) => {
          phase = value;
          setStage(value);
        },
      });
      await showPublished(result.round);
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
        await showSendError(cause, phase);
      }
    } finally {
      publishingNow.current = false;
      setStage(undefined);
    }
  }

  async function showSendError(cause: unknown, phase: RoundDeliveryStage) {
    if (phase === 'saving') {
      setSendError({ message: 'Couldn’t save the draft on this device. Keep this screen open and try again.', next: 'send' });
      return;
    }
    const problem = await describeApiError(cause, 'Couldn’t send the round. Try again.');
    const current = getCurrentDraft();
    if (!current) return;
    const editable = { ...current, publishPending: false, publishRecipientIds: undefined };
    if (phase === 'sending' && problem.code === 'ROUND_DEADLINE_PASSED') {
      const next = { ...editable,
        step: 'moment' as const, idempotencyKey: newIdempotencyKey() };
      await saveEdits(next);
      setDeadlineError(deadlinePassedMessage);
      return;
    }
    if (phase === 'sending' && requiresAudienceReview(problem.code)) {
      await saveEdits({ ...editable, audienceReviewRequired: true });
      return;
    }
    if (phase === 'sending' && problem.code === 'TEXT_FLAGGED') {
      await saveEdits({ ...editable, textRejected: true });
      return;
    }

    if (phase === 'sending' && problem.code === 'PHOTO_FLAGGED') {
      await saveEdits({ ...editable, assetId: undefined, photoRejected: true });
      return;
    }
    if (phase === 'sending' && (problem.code === 'PHOTO_NOT_FOUND' || problem.code === 'PHOTO_REUPLOAD_REQUIRED')) {
      await saveEdits({ ...editable, assetId: undefined });
      const stillAvailable = Boolean(sourcePhoto || (detail && thumb));
      setSendError({
        message: problem.code === 'PHOTO_REUPLOAD_REQUIRED'
          ? stillAvailable ? 'Upload your saved photo again for safety checks.' : 'Choose a photo for safety checks.'
          : stillAvailable ? 'The upload expired. Retry using the saved photo.'
          : 'The upload expired and the photo is no longer on this device. Choose a replacement below.',
        next: stillAvailable ? 'upload' : 'replace',
      });
      return;
    }
    const outcome = deliveryOutcome(problem.status);
    if (phase === 'sending' && outcome === 'rejected' && problem.code !== 'IDEMPOTENCY_MISMATCH'
      && problem.status !== undefined && problem.status >= 400 && problem.status < 500
      && ![401, 403, 429].includes(problem.status)) {
      if (problem.code === 'ROUND_UNAVAILABLE') editable.idempotencyKey = newIdempotencyKey();
      await saveEdits(editable);
    }
    setSendError({ message: problem.code === 'IDEMPOTENCY_MISMATCH'
      ? 'An earlier version was already sent. Check delivery to open that round.'
      : getCurrentDraft()?.publishPending && outcome === 'unknown' && !problem.retryAfterSeconds
        ? deliveryUnconfirmed
      : problem.message, next: 'send', outcome: problem.code === 'IDEMPOTENCY_MISMATCH' ? 'unknown' : outcome });
  }

  async function finishBackgroundDraft() {
    setSendError(undefined);
    const code = background.progress?.code;
    const reviewRequired = requiresAudienceReview(code);
    let sent: Round | undefined;
    try {
      if (reviewRequired) await commitDraft({ ...draft, audienceReviewRequired: true });
      if (code === 'ROUND_DEADLINE_PASSED') {
        await commitDraft({ ...draft, step: 'moment', idempotencyKey: newIdempotencyKey() });
        setDeadlineError(deadlinePassedMessage);
      }
      if (code === 'TEXT_FLAGGED') await commitDraft({ ...draft, textRejected: true });
      if (code === 'PHOTO_FLAGGED' || code === 'INVALID_PHOTO' || code === 'IMAGE_TOO_LARGE') {
        await commitDraft({ ...draft, photoRejected: true });
      }
      if (code === 'IDEMPOTENCY_MISMATCH' && sessionId) {
        sent = await api.publishedRound(draft.idempotencyKey, sessionId);
      }
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t update the saved send. Try again.');
      setSendError({ message: problem.message, next: 'send' });
      return;
    }
    // The upload provider publishes cancellation failures through its progress state.
    try { await background.cancel(); } catch { return; }
    if (reviewRequired) openAudience();
    else if (sent) await showPublished(sent);
  }

  return {
    validateMoment, editQuestions, finishEditingQuestions, editAsTemplate, openAudience, publish,
    finishBackgroundDraft,
  };
}
