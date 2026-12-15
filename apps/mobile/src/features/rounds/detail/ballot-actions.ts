import { AccessibilityInfo, Share } from 'react-native';
import { ResponseError, type BallotReceipt } from '@howuliking/api-client';
import { api, isApiSessionCurrent, newIdempotencyKey } from '@/api';
import { formatVotingDeadline } from '@/features/rounds/round-deadline';
import { savePendingBallot } from '@/features/voting/pending-ballot';
import { playHaptic } from '@/haptics';
import { invitations, unknownSubmission } from './model';
import { type RoundDetailState } from './use-round-detail';

export function ballotActions(round: NonNullable<RoundDetailState['round']>, state: RoundDetailState) {
  const {
    id, sessionId, accountId, pushInvite, demo, setRound, setResults, setSavedBallot, results,
    scores, setReviewing, setShowInviteError, reloadResultsRef, setInviting,
    setInviteMessage, setFriendIds, setGroupIds, audience, checkAudience, inviteAttempt,
    setInviteAttempt, ballotAttemptRef, rememberBallot, ballotReadFailed, resubmitReady, setResubmitReady,
    writeRetryAt, setWriteRetryAt, attemptGrant, setActionError, setShareError, setReportSent,
    setDialog, list, currentGrant, currentReadRef, access, watchingRef, confirmVote, isHost,
    canSeeResults, closed, canVote, clients, clearBallotAttempt, denyAccess, retry, run,
  } = state;

  const missedVoting = !canSeeResults && closed;
  const unanswered = round.questions.filter(question => scores[question.id] === undefined).length;
  const answered = round.questions.length > 0 && unanswered === 0;
  const hostName = round.host.displayName;
  const summary = results?.summary;
  const ballots = isHost && summary ? results?.ballots : undefined;
  const deadline = closed ? 'Voting ended' : round.closesAt ? `Closes ${formatVotingDeadline(round.closesAt)}` : 'No voting deadline';

  function openReport(form: 'report' | 'reportPhoto') {
    setActionError('');
    setReportSent(false);
    setDialog(form);
  }

  function shareInviteLink() {
    const url = round.shareUrl;
    setShareError('');
    if (url) void Share.share({ message: `Vote in my how u liking? round using the account I invited.\n${url}` }).catch(() => setShareError('Couldn’t open sharing. Try again.'));
  }

  function cancelInvites() {
    setShowInviteError(false);
    setActionError('');
    setInviting(false);
  }

  function sendInvites() {
    if (!sessionId) return;
    if (!inviteAttempt && !audience?.length) {
      setShowInviteError(true);
      return;
    }
    void run(async () => {
      const attempt = inviteAttempt ?? await invitations.begin(accountId, id, () => ({
        key: newIdempotencyKey(), friendIds: (audience ?? []).map((friend) => friend.id),
      }));
      setInviteAttempt(attempt);
      let receipt;
      try {
        receipt = await api.sendRoundInvites(id, attempt.friendIds, [], sessionId, attempt.key);
      } catch (cause) {
        if (cause instanceof ResponseError && [400, 403, 404, 409, 413, 422].includes(cause.response.status)) {
          await invitations.finish(accountId, id, attempt.key);
          setInviteAttempt(undefined);
          if (cause.response.status === 422) checkAudience();
        }
        throw cause;
      }
      await invitations.finish(accountId, id, attempt.key);
      setInviteAttempt(undefined);
      const { addedCount } = receipt;
      if (addedCount === 0) {
        if (closed) {
          cancelInvites();
          setInviteMessage('No new invites were sent.');
        } else {
          setActionError('No new invites sent. Choose friends who are eligible and haven’t been invited yet.');
        }
        return;
      }
      cancelInvites();
      setFriendIds([]);
      setGroupIds([]);
      setInviteMessage(addedCount === 1 ? '1 new invite sent.' : `${addedCount} new invites sent.`);
      retry();
    }, 'Couldn’t confirm delivery. Try again with the original selection.');
  }

  function submit() {
    if (!canVote || ballotReadFailed || writeRetryAt !== undefined
        || (ballotAttemptRef.current ? !resubmitReady : !answered)) return;
    if (demo) {
      void run(async () => {
        await demo.vote(round.questions.map(({ id: questionId }) => ({ questionId, score: scores[questionId] })));
        setReviewing(false);
        list.current?.scrollTo({ y: 0, animated: false });
        playHaptic('vote');
        AccessibilityInfo.announceForAccessibility('Your ratings are saved.');
      }, 'Couldn’t save your ratings on this device. Try again.');
      return;
    }
    void run(async () => {
      const previous = ballotAttemptRef.current;
      const ratings = previous ?? round.questions.map(({ id: questionId }) => ({ questionId, score: scores[questionId] }));
      setResubmitReady(false);
      if (!previous) {
        attemptGrant.current = currentGrant();
        try {
          await savePendingBallot(accountId, id, ratings);
        } catch {
          setActionError('Couldn’t save your ratings on this device. Keep this screen open and try again.');
          return;
        }
        rememberBallot(ratings);
      }
      const grant = currentGrant();
      const attribution = pushInvite && grant && grant === attemptGrant.current
        ? { dispatchId: pushInvite, revision: grant } : undefined;
      const receipt = await clients.voting.submitBallot({ id, ballotInput: { scores: ratings, notificationAttribution: attribution } });
      finishBallot(true, receipt);
    }, 'Couldn’t submit ratings. Try again.', problem => {
      if (problem.status === 503 && problem.code === 'API_BUSY') {
        setResubmitReady(true);
        setWriteRetryAt(Date.now() + (problem.retryAfterSeconds ?? 1) * 1_000);
      } else if (problem.status === 400 && problem.code === 'INCOMPLETE_BALLOT') {
        clearBallotAttempt();
      }
    });
  }

  function finishBallot(voted: boolean, receipt?: BallotReceipt) {
    if (!sessionId || !isApiSessionCurrent(sessionId)) return;
    currentReadRef.current?.abort();
    clearBallotAttempt();
    setReviewing(false);
    if (!watchingRef.current) return;
    if (!access.valid) { retry(); return; }
    setRound((current) => current ? { ...current, voted, status: voted ? current.status : 'CLOSED' } : current);
    list.current?.scrollTo({ y: 0, animated: false });
    if (voted) {
      if (receipt) {
        setSavedBallot({ scores: receipt.scores, submittedAt: receipt.submittedAt });
        setResults({ role: 'VOTER', status: round.status, summary: receipt.summary });
      }
      confirmVote();
      reloadResultsRef.current?.();
    } else retry();
  }

  function checkSubmission() {
    if (!ballotAttemptRef.current) return;
    void run(async () => {
      // The primary round read reports the voter’s ballot and the deadline in one snapshot.
      const current = await clients.rounds.getRound({ id });
      if (current.declined || current.role !== 'VOTER') {
        denyAccess(404);
      } else if (current.voted || current.status === 'CLOSED') {
        finishBallot(current.voted);
      } else {
        setResubmitReady(true);
      }
    }, unknownSubmission);
  }

  return {
    missedVoting, unanswered, answered, hostName, summary, ballots, deadline,
    openReport, shareInviteLink, cancelInvites, sendInvites, submit,
    checkSubmission,
  };
}
