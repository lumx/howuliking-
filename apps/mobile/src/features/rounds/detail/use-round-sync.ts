import { privateViewTiming } from '@/client-policy';
import { useCallback } from 'react';
import { AppState } from 'react-native';
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { useFocusedReload } from '@/use-focused-reload';
import { ResponseError, type RoundResults } from '@howuliking/api-client';
import { isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { readPendingBallot } from '@/features/voting/pending-ballot';
import { foregroundPush } from '@/foreground-notifications';
import { celebrateRound, onRoundCelebrated } from '@/local-round-celebrations';
import { allVotesIn, justReceivedAllVotes } from '@/features/voting/round-celebration';
import { invitations } from './model';
import { type RoundSession } from './use-round-session';

export function useRoundSync(sessionState: RoundSession) {
  const {
    id, sessionId, accountId, setRound, setResults, setSavedBallot, setCelebrate, setScores,
    setReviewing, setShowBallots, setBallotsError, requestBallotsRef, reloadResultsRef, unavailable,
    signInRequired, setInviting, setInviteAttempt, ballotAttemptRef, rememberBallot, setBallotReadFailed,
    busyNowRef, setOffline, setError, setActionError, setDialog, list, ballotOutcome,
    currentReadRef, readRetryAtRef, access, watchingRef, confirmVote, clients, clearBallotAttempt,
    clearPrivateRound, denyAccess,
  } = sessionState;

  return useFocusedReload(useCallback(() => {
    if (!id || !sessionId || unavailable || signInRequired) return;
    const session = sessionId;
    let request: AbortController;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let etag: string | undefined;
    let interval = privateViewTiming.roundPollMs;
    let active = true;
    let closed = false;
    let named = false;
    let offline = false;
    let host = false;
    let hostSummary: RoundResults['summary'] | undefined;
    let pushRead: ReturnType<typeof checkResults> | undefined;
    let viewRevision = 0;
    const isForeground = () => AppState.currentState === 'active' || AppState.currentState === null;
    watchingRef.current = isForeground();

    function resetCelebration() {
      host = false;
      hostSummary = undefined;
      viewRevision++;
    }

    function hideExpired() {
      pause();
      etag = undefined;
      named = false;
      resetCelebration();
      access.clear();
      clearPrivateRound(false);
      setError('Couldn’t refresh this round.');
      scheduleRead(() => void load(), privateViewTiming.retryMs);
    }

    function verified(start: number, ended: boolean) {
      closed = ended;
      return access.renew(start, hideExpired);
    }

    function pause() {
      clearTimeout(timer);
      request?.abort();
    }

    function scheduleRead(read: () => void, delay = 0) {
      timer = setTimeout(read, Math.min(2_147_483_647, Math.max(delay, readRetryAtRef.current - Date.now())));
    }

    function rememberRetry(retryAfterSeconds?: number) {
      if (retryAfterSeconds) readRetryAtRef.current = Date.now() + retryAfterSeconds * 1_000;
    }

    function applyResults(value: RoundResults) {
      let completed = false;
      if (value.role === 'HOST') {
        completed = justReceivedAllVotes(hostSummary, value.summary);
        hostSummary = value.summary;
        if (completed) {
          const revision = viewRevision;
          const stillWatching = () => active && isForeground() && isApiSessionCurrent(session)
            && access.valid && viewRevision === revision && allVotesIn(hostSummary);
          void celebrateRound(accountId, id, value.summary.votedCount === 1, stillWatching);
        }
      }
      setResults(value);
      const receipt = value.ownBallotDetails ?? value.ownBallot;
      setSavedBallot(receipt && { scores: receipt.scores, submittedAt: receipt.submittedAt });
      setError('');
      if (named) setBallotsError('');
      return completed;
    }

    async function checkResults(signal: AbortSignal) {
      if (signal.aborted) return;
      if (readRetryAtRef.current > Date.now()) {
        scheduleRead(() => void checkResults(signal));
        return;
      }
      const start = performance.now();
      let nextCheck: number | undefined;
      let completed = false;
      try {
        const response = await clients.voting.getRoundResultsRaw({
          id, ifNoneMatch: etag, includeBallots: named, compactOwnBallot: true,
        }, { signal });
        const value = await response.value();
        if (signal.aborted) return;
        if (!verified(start, value.status === 'CLOSED')) return;
        etag = response.raw.headers.get('ETag') ?? undefined;
        completed = applyResults(value);
        nextCheck = closed ? privateViewTiming.roundPollMs : interval;
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof ResponseError && cause.response.status === 304) {
          if (!verified(start, closed)) return;
          setError('');
          if (named) setBallotsError('');
          nextCheck = closed ? privateViewTiming.roundPollMs : interval;
        } else {
          const denial = accessDenialStatus(cause);
          if (denial) {
            denyAccess(denial);
            return;
          }
          const failure = await describeApiError(cause, 'Could not refresh results.');
          if (signal.aborted) return;
          rememberRetry(failure.retryAfterSeconds);
          if (named) setBallotsError(failure.message);
          else setError(failure.message);
          nextCheck = privateViewTiming.retryMs;
        }
      }
      if (nextCheck !== undefined) {
        scheduleRead(() => void checkResults(signal), nextCheck);
      }
      return completed;
    }

    function refreshResults() {
      pause();
      request = new AbortController();
      currentReadRef.current = request;
      return checkResults(request.signal);
    }

    function readNamed(include: boolean) {
      if (!active || !isForeground()) return;
      named = include;
      etag = undefined;
      void refreshResults();
    }

    async function load() {
      pause();
      if (!active || !isForeground()) return;
      if (readRetryAtRef.current > Date.now()) {
        scheduleRead(() => void load());
        return;
      }
      request = new AbortController();
      currentReadRef.current = request;
      const { signal } = request;
      const start = performance.now();
      try {
        const { initialResults, ...value } = await clients.rounds.getRound({ id, includeInitialResults: !named }, { signal });
        if (signal.aborted) return;
        if (value.declined) {
          denyAccess(404);
          return;
        }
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
        closed = value.status === 'CLOSED';
        const canReadResults = value.role === 'HOST' || value.voted;
        const bundledResults = canReadResults && !named ? initialResults : undefined;
        if (!bundledResults) setResults(undefined);
        if (value.role !== 'VOTER' || !value.voted) setSavedBallot(undefined);
        etag = undefined;
        if (!verified(start, closed)) return;
        if (recoveredVote) {
          confirmVote();
          list.current?.scrollTo({ y: 0, animated: false });
        }
        setRound(value);
        setError('');
        host = value.role === 'HOST';
        interval = host ? privateViewTiming.openHostPollMs : privateViewTiming.roundPollMs;
        if (host) requestBallotsRef.current = readNamed;
        reloadResultsRef.current = () => {
          if (active && isForeground() && access.valid) void refreshResults();
        };
        if (canReadResults) {
          if (bundledResults) {
            applyResults(bundledResults);
            scheduleRead(() => void checkResults(signal), closed ? privateViewTiming.roundPollMs : interval);
          } else {
            void checkResults(signal);
          }
        } else {
          scheduleRead(() => void load(), closed ? privateViewTiming.roundPollMs : interval);
        }
      } catch (cause) {
        if (signal.aborted) return;
        const denial = accessDenialStatus(cause);
        if (denial) {
          denyAccess(denial);
          return;
        }
        ballotOutcome(true);
        const failure = await describeApiError(cause, 'Couldn’t load this round.');
        if (signal.aborted) return;
        rememberRetry(failure.retryAfterSeconds);
        setError(failure.message);
        scheduleRead(() => void load(), privateViewTiming.retryMs);
      }
    }

    const removeCelebrationListener = onRoundCelebrated(accountId, id, () => { setCelebrate(true); });
    void load();
    const appState = AppState.addEventListener('change', (state) => {
      watchingRef.current = state === 'active';
      if (watchingRef.current) void load();
      else {
        pause();
        named = false;
        resetCelebration();
        access.clear();
        clearPrivateRound(false);
      }
    });
    const removePushListener = foregroundPush.subscribe(session, async ({ destinationId, notificationKind }) => {
      if (destinationId !== id || !host || !isForeground() || !access.valid
        || (notificationKind !== 'FIRST_BALLOT' && notificationKind !== 'ALL_VOTES_IN' && notificationKind !== 'ROUND_CLOSED')) return;
      pushRead ??= refreshResults().finally(() => { pushRead = undefined; });
      const completed = await pushRead;
      return completed || (notificationKind === 'FIRST_BALLOT' && hostSummary?.invitedCount === 1 && allVotesIn(hostSummary));
    });
    function updateNetwork(state: NetworkState) {
      if (!active || state.isConnected === undefined) return;
      if (offline && state.isConnected && isForeground()) void load();
      offline = !state.isConnected;
      setOffline(offline);
    }

    const network = addNetworkStateListener(updateNetwork);
    void getNetworkStateAsync().then(updateNetwork).catch(() => {});
    return () => {
      active = false;
      watchingRef.current = false;
      network.remove();
      removePushListener();
      removeCelebrationListener();
      access.clear();
      setRound(undefined);
      setCelebrate(false);
      setShowBallots(false);
      requestBallotsRef.current = undefined;
      reloadResultsRef.current = undefined;
      setResults(undefined);
      setSavedBallot(undefined);
      setDialog(undefined);
      pause();
      appState.remove();
    };
  }, [
    id, sessionId, accountId, setRound, setResults, setSavedBallot, setCelebrate, setScores,
    setReviewing, setShowBallots, setBallotsError, requestBallotsRef, reloadResultsRef, unavailable,
    signInRequired, setInviting, setInviteAttempt, ballotAttemptRef, rememberBallot,
    setBallotReadFailed, busyNowRef, setOffline, setError, setActionError, setDialog, list,
    ballotOutcome, currentReadRef, readRetryAtRef, access, watchingRef, confirmVote, clients,
    clearBallotAttempt, clearPrivateRound, denyAccess,
  ]));
}
