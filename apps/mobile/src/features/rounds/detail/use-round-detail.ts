import { writeOutcomeUncertain } from '@/client-policy';
import { isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { type RoundDetailProps } from './model';
import { useRoundSession } from './use-round-session';
import { useRoundSync } from './use-round-sync';

export function useRoundDetail(props: RoundDetailProps) {
  const session = useRoundSession(props);
  const retry = useRoundSync(session);
  const {
    id, sessionId, setInviteMessage, setWriteRetryAt, busyNowRef, setBusy, setActionError,
    clients, denyAccess,
  } = session;

  async function run(
    action: () => Promise<unknown>, failure: string,
    onFailure?: (problem: Awaited<ReturnType<typeof describeApiError>>) => string | void,
    verifyReminder = false,
  ) {
    if (busyNowRef.current) return;
    busyNowRef.current = true;
    setBusy(true);
    setActionError('');
    try {
      await action();
    } catch (cause) {
      const denial = accessDenialStatus(cause);
      if (verifyReminder) {
        await reconcileReminder(cause, denial);
        return;
      }
      if (denial) {
        denyAccess(denial);
        return;
      }
      const problem = await describeApiError(cause, failure);
      if (problem.code === 'ROUND_UNAVAILABLE' || problem.code === 'BALLOT_UNAVAILABLE') {
        denyAccess(404);
        return;
      }
      const message = onFailure?.(problem) ?? problem.message;
      if (problem.status === 409) retry();
      setActionError(message);
    } finally {
      busyNowRef.current = false;
      setBusy(false);
    }
  }

  function showReminderResult(remindedCount: number) {
    setInviteMessage(remindedCount === 0 ? 'No friends are waiting to vote.'
      : remindedCount === 1 ? 'One friend was reminded.' : `${remindedCount} friends were reminded.`);
    retry();
  }

  async function reconcileReminder(cause: unknown, denial?: number) {
    const problem = await describeApiError(cause, 'Couldn’t send the reminder.');
    if (!sessionId || !isApiSessionCurrent(sessionId)) return;
    if (problem.status === 503 && problem.code === 'API_BUSY') {
      setWriteRetryAt(Date.now() + (problem.retryAfterSeconds ?? 1) * 1_000);
      setActionError(problem.message);
      return;
    }
    if (denial || writeOutcomeUncertain(problem.status)) {
      try {
        const latest = await clients.rounds.getRound({ id });
        if (!isApiSessionCurrent(sessionId)) return;
        if (latest.role !== 'HOST') {
          denyAccess(404);
          return;
        }
        const remindedCount = latest.remindedCount ?? 0;
        if (remindedCount > 0 && writeOutcomeUncertain(problem.status)) {
          showReminderResult(remindedCount);
          return;
        }
        retry();
      } catch (checkFailure) {
        if (!isApiSessionCurrent(sessionId)) return;
        const verifiedDenial = accessDenialStatus(checkFailure);
        if (verifiedDenial) {
          denyAccess(verifiedDenial);
          return;
        }
      }
    } else if (problem.status === 409) retry();
    const summary = writeOutcomeUncertain(problem.status)
      ? 'Couldn’t confirm the reminder. You can try again from Round options.'
      : denial && (!problem.code || problem.code === 'ROUND_UNAVAILABLE')
        ? 'Couldn’t send the reminder. Try again from Round options.' : problem.message;
    setActionError(summary);
  }

  return { ...session, retry, run, showReminderResult };
}

export type RoundDetailState = ReturnType<typeof useRoundDetail>;
