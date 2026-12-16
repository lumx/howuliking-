import { useCallback } from 'react';
import type { Round } from '@howuliking/api-client';
import { readPendingBallot } from '@/features/voting/pending-ballot';
import { invitations } from './model';
import type { RoundSession } from './use-round-session';

export function useRoundRecovery(state: RoundSession) {
  const { id, accountId, busyNowRef, setInviteAttempt, setInviting, setActionError, ballotAttemptRef,
    clearBallotAttempt, setBallotReadFailed, setReviewing, rememberBallot, setScores } = state;
  return useCallback(async (value: Pick<Round, 'role' | 'voted' | 'status'>, signal: AbortSignal) => {
    if (value.role === 'HOST' && !busyNowRef.current) {
      try {
        const saved = await invitations.read(accountId, id);
        if (signal.aborted) return;
        if (!busyNowRef.current) {
          setInviteAttempt(saved);
          if (saved) setInviting(true);
        }
      } catch {
        if (signal.aborted) return;
        setActionError('Couldn’t check saved invites on this device. Try again before sending.');
      }
    }
    let recoveredVote = false;
    if (value.role === 'VOTER' && !busyNowRef.current) {
      if (value.voted || value.status === 'CLOSED') {
        recoveredVote = Boolean(value.voted && ballotAttemptRef.current);
        if (ballotAttemptRef.current) setActionError('');
        clearBallotAttempt();
        setBallotReadFailed(false);
        setReviewing(false);
      } else if (!ballotAttemptRef.current) {
        try {
          const pending = await readPendingBallot(accountId, id);
          if (signal.aborted) return;
          if (!busyNowRef.current) {
            setBallotReadFailed(false);
            if (pending) {
              rememberBallot(pending);
              setScores(Object.fromEntries(pending.map(({ questionId, score }) => [questionId, score])));
              setReviewing(true);
            }
          }
        } catch {
          if (signal.aborted) return;
          if (!busyNowRef.current) setBallotReadFailed(true);
        }
      }
    }
    return recoveredVote;
  }, [id, accountId, busyNowRef, setInviteAttempt, setInviting, setActionError, ballotAttemptRef,
    clearBallotAttempt, setBallotReadFailed, setReviewing, rememberBallot, setScores]);
}
