import { useRoundObservation } from './use-round-observation';
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, BackHandler, Platform, ScrollView, Text, AppState } from 'react-native';
import { invitations, type InviteAttempt } from '@/features/rounds/pending-invites';
import { RoundsApi, VotingApi, type Round, type RoundResults, type Score, ResponseError, type BallotReceipt } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { RoundAccess } from '@/features/rounds/round-access';
import { demoRoundResults } from '@/demo-data';
import { clearPendingBallot, readPendingBallot, savePendingBallot } from '@/features/voting/pending-ballot';
import { useMarkActivityAfterLoad } from '@/activity-read';
import { playHaptic } from '@/haptics';
import { type RoundDetailProps, unknownSubmission } from './model';
import { onRetryDue, privateViewTiming, writeOutcomeUncertain } from '@/client-policy';
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { useFocusedReload } from '@/use-focused-reload';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { foregroundPush } from '@/foreground-notifications';
import { celebrateRound, onRoundCelebrated } from '@/local-round-celebrations';
import { allVotesIn, justReceivedAllVotes } from '@/features/voting/round-celebration';
import { useFocusEffect } from 'expo-router';
import { maxScore } from '@/design-system/ui';

export function useRoundDetail(props: RoundDetailProps) {
  const { id, sessionId, accountId, pushInvite, readNotificationId, demo } = props;
  const [remoteRound, setRound] = useState<Round>();
  const [remoteResults, setResults] = useState<RoundResults>();
  const [savedBallot, setSavedBallot] = useState<RoundResults['ownBallotDetails']>();
  const round = demo?.entry.round ?? remoteRound;
  const entry = demo?.entry;
  const results = useMemo(() => entry ? demoRoundResults(entry) : remoteResults, [entry, remoteResults]);
  const ownBallot = demo ? results?.ownBallotDetails : savedBallot;
  const [celebrate, setCelebrate] = useState(false);
  const clearCelebration = useCallback(() => setCelebrate(false), []);
  const [scores, renderScores] = useState<Record<string, number>>({});
  const latestScores = useRef(scores);
  // Several taps can arrive before React renders the next ballot.
  const setScores = useCallback((next: Record<string, number>) => {
    latestScores.current = next;
    renderScores(next);
  }, []);
  const questions = round?.questions;
  const selectScore = useCallback((id: string, score: number) => {
    if (latestScores.current[id] === score) return;
    setScores({ ...latestScores.current, [id]: score });
    if (Platform.OS === 'android') {
      const question = questions?.find(question => question.id === id);
      if (question) AccessibilityInfo.announceForAccessibility(`Selected ${score} out of ${maxScore} for ${question.label}`);
    }
  }, [questions, setScores]);
  const [reviewing, setReviewing] = useState(false);
  const [showBallots, setShowBallots] = useState(false);
  const [ballotsError, setBallotsError] = useState('');
  const reloadResultsRef = useRef<(includeBallots?: boolean) => void>(undefined);
  const [denial, setDenial] = useState<number>();
  const [inviting, setInviting] = useState(false);
  const [inviteMessage, setInviteMessage] = useState('');
  const [inviteAttempt, setInviteAttempt] = useState<InviteAttempt>();
  // Keep the submitted payload frozen while its outcome is unknown.
  const attempt = useRef<{ scores: Score[]; grant?: string }>(undefined);
  const [submission, setSubmission] = useState<'editing' | 'unreadable' | 'pending' | 'retry'>('editing');
  const submissionPending = submission === 'pending' || submission === 'retry';
  const [writeRetryAt, setWriteRetryAt] = useState<number>();
  useEffect(() => onRetryDue(writeRetryAt, () => setWriteRetryAt(undefined)), [writeRetryAt]);
  const busyNowRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [shareError, setShareError] = useState('');
  const [reportSent, setReportSent] = useState(false);
  const [dialog, setDialog] = useState<'menu' | 'report' | 'reportPhoto' | 'photo'>();
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const ballotHeading = useRef<ComponentRef<typeof Text>>(null);
  const focusBallotHeading = useRef(false);
  const { currentGrant, ballotOutcome } = useRoundObservation(id, pushInvite, round, results);
  const currentReadRef = useRef<AbortController>(undefined);
  const readRetryAtRef = useRef(0);
  const [access] = useState(() => new RoundAccess());
  const watchingRef = useRef(false);
  const confirmVote = useCallback(() => {
    if (!watchingRef.current || !access.valid || !sessionId || !isApiSessionCurrent(sessionId)) return;
    playHaptic('vote');
    AccessibilityInfo.announceForAccessibility('Your ratings are saved.');
  }, [access, sessionId]);
  useMarkActivityAfterLoad(readNotificationId, Boolean(round && access.valid));
  const reviewBallot = useCallback((next: boolean) => {
    focusBallotHeading.current = true;
    setReviewing(next);
    list.current?.scrollTo({ y: 0, animated: false });
  }, []);
  const isHost = round?.role === 'HOST';
  const canSeeResults = isHost || Boolean(round?.voted);
  const closed = round?.status === 'CLOSED' || results?.status === 'CLOSED';
  const canVote = Boolean(round && !canSeeResults && !closed && !round.declined);
  const canEditReview = canVote && (demo || access.valid) && reviewing && !submissionPending && !busy;
  useFocusEffect(useCallback(() => {
    if (!canEditReview) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      reviewBallot(false);
      return true;
    });
    return () => back.remove();
  }, [canEditReview, reviewBallot]));
  const clients = useMemo(() => {
    const configuration = createApiConfiguration({ sessionId });
    return { rounds: new RoundsApi(configuration), voting: new VotingApi(configuration) };
  }, [sessionId]);

  const clearBallotAttempt = useCallback(() => {
    attempt.current = undefined;
    setSubmission('editing');
    setWriteRetryAt(undefined);
    void clearPendingBallot(accountId, id).catch(() => {});
  }, [accountId, id]);

  const clearSnapshot = useCallback(() => {
    setRound(undefined);
    setCelebrate(false);
    setShowBallots(false);
    reloadResultsRef.current = undefined;
    setResults(undefined);
    setSavedBallot(undefined);
    setDialog(undefined);
  }, []);

  const clearPrivateRound = useCallback((status?: number) => {
    clearSnapshot();
    setBallotsError('');
    setActionError('');
    setShareError('');
    setReportSent(false);
    setInviteMessage('');
    if (status) setDenial(status);
    if (status && status !== 401) {
      setInviteAttempt(undefined);
      setInviting(false);
      void invitations.discard(accountId, id).catch(() => {});
      setScores({});
      setReviewing(false);
      clearBallotAttempt();
    }
  }, [accountId, clearBallotAttempt, clearSnapshot, id, setScores]);

  const denyAccess = useCallback((status: number) => {
    currentReadRef.current?.abort();
    access.clear();
    clearPrivateRound(status);
  }, [access, clearPrivateRound]);

  useEffect(() => {
    if (!focusBallotHeading.current) return;
    focusBallotHeading.current = false;
    const frame = requestAnimationFrame(() => {
      if (ballotHeading.current) AccessibilityInfo.sendAccessibilityEvent(ballotHeading.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [reviewing]);

  const retry = useFocusedReload(useCallback(() => {
    if (!id || !sessionId || denial) return;
    const session = sessionId;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let etag: string | undefined;
    let active = true;
    let closed = false;
    let named = false;
    let offline = false;
    let host = false;
    let hostSummary: RoundResults['summary'] | undefined;
    let pushRead: Promise<boolean | undefined> | undefined;
    let viewRevision = 0;
    const isForeground = () => AppState.currentState === 'active' || AppState.currentState === null;
    watchingRef.current = isForeground();

    function pause() {
      clearTimeout(timer);
      currentReadRef.current?.abort();
    }

    function hideRound() {
      pause();
      etag = undefined;
      named = host = false;
      hostSummary = undefined;
      viewRevision++;
      access.clear();
      clearPrivateRound();
    }

    function hideExpired() {
      hideRound();
      setError('Couldn’t refresh this round.');
      schedule('round', privateViewTiming.retryMs);
    }

    type Read = 'round' | 'results';
    function schedule(target: Read, delay: number) {
      const wait = Math.max(delay, readRetryAtRef.current - Date.now());
      timer = setTimeout(() => void read(target), Math.min(2_147_483_647, wait));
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

    async function recoverAttempts(value: Round, signal: AbortSignal) {
      if (busyNowRef.current) return false;
      const host = value.role === 'HOST';
      if (!host && (value.voted || value.status === 'CLOSED')) {
        const recovered = Boolean(value.voted && attempt.current);
        if (attempt.current) setActionError('');
        clearBallotAttempt();
        setReviewing(false);
        return recovered;
      }
      if (!host && attempt.current) return false;
      try {
        if (host) {
          const saved = await invitations.read(accountId, id);
          if (signal.aborted || busyNowRef.current) return false;
          setInviteAttempt(saved);
          if (saved) setInviting(true);
        } else {
          const scores = await readPendingBallot(accountId, id);
          if (signal.aborted || busyNowRef.current) return false;
          setSubmission(scores ? 'pending' : 'editing');
          if (scores) {
            attempt.current = { scores };
            setScores(Object.fromEntries(scores.map(({ questionId, score }) => [questionId, score])));
            setReviewing(true);
          }
        }
      } catch {
        if (signal.aborted || busyNowRef.current) return false;
        if (host) setActionError('Couldn’t check saved invites on this device. Try again before sending.');
        else setSubmission('unreadable');
      }
      return false;
    }

    async function read(target: Read): Promise<boolean | undefined> {
      if (!active || !isForeground()) return;
      pause();
      if (readRetryAtRef.current > Date.now()) {
        schedule(target, 0);
        return;
      }
      const request = new AbortController();
      currentReadRef.current = request;
      const { signal } = request;
      const start = performance.now();
      let completed = false;
      try {
        if (target === 'round') {
          const { initialResults, ...value } = await clients.rounds.getRound({ id, includeInitialResults: !named }, { signal });
          if (signal.aborted) return;
          if (value.declined) { denyAccess(404); return; }
          const recoveredVote = await recoverAttempts(value, signal);
          if (signal.aborted || !access.renew(start, hideExpired)) return;
          closed = value.status === 'CLOSED';
          host = value.role === 'HOST';
          etag = undefined;
          setRound(value);
          setError('');
          if (recoveredVote) {
            confirmVote();
            list.current?.scrollTo({ y: 0, animated: false });
          }
          if (host || !value.voted) setSavedBallot(undefined);
          reloadResultsRef.current = include => {
            if (!active || !isForeground() || !access.valid) return;
            if (include !== undefined) {
              if (!host) return;
              named = include;
              etag = undefined;
            }
            void read('results');
          };
          if (host || value.voted) {
            if (initialResults && !named) applyResults(initialResults);
            else {
              setResults(undefined);
              return read('results');
            }
            target = 'results';
          } else setResults(undefined);
        } else {
          const response = await clients.voting.getRoundResultsRaw({
            id, ifNoneMatch: etag, includeBallots: named, compactOwnBallot: true,
          }, { signal });
          const value = await response.value();
          if (signal.aborted || !access.renew(start, hideExpired)) return;
          closed = value.status === 'CLOSED';
          etag = response.raw.headers.get('ETag') ?? undefined;
          completed = applyResults(value);
        }
      } catch (cause) {
        if (signal.aborted) return;
        if (target === 'results' && cause instanceof ResponseError && cause.response.status === 304) {
          if (!access.renew(start, hideExpired)) return;
          setError('');
          if (named) setBallotsError('');
        } else {
          const status = accessDenialStatus(cause);
          if (status) { denyAccess(status); return; }
          if (target === 'round') ballotOutcome(true);
          const failure = await describeApiError(cause, target === 'round' ? 'Couldn’t load this round.' : 'Could not refresh results.');
          if (signal.aborted) return;
          if (failure.retryAfterSeconds) readRetryAtRef.current = Date.now() + failure.retryAfterSeconds * 1_000;
          if (target === 'results' && named) setBallotsError(failure.message);
          else setError(failure.message);
          schedule(target, privateViewTiming.retryMs);
          return false;
        }
      }
      schedule(target, host && !closed ? privateViewTiming.openHostPollMs : privateViewTiming.roundPollMs);
      return completed;
    }

    const removeCelebrationListener = onRoundCelebrated(accountId, id, () => { setCelebrate(true); });
    void read('round');
    const appState = AppState.addEventListener('change', (state) => {
      watchingRef.current = state === 'active';
      if (watchingRef.current) void read('round');
      else hideRound();
    });
    const removePushListener = foregroundPush.subscribe(session, async ({ destinationId, notificationKind }) => {
      if (destinationId !== id || !host || !isForeground() || !access.valid
        || (notificationKind !== 'FIRST_BALLOT' && notificationKind !== 'ALL_VOTES_IN' && notificationKind !== 'ROUND_CLOSED')) return;
      pushRead ??= read('results').finally(() => { pushRead = undefined; });
      const completed = await pushRead;
      return completed || (notificationKind === 'FIRST_BALLOT' && hostSummary?.invitedCount === 1 && allVotesIn(hostSummary));
    });
    function updateNetwork(state: NetworkState) {
      if (!active || state.isConnected === undefined) return;
      if (offline && state.isConnected && isForeground()) void read('round');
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
      clearSnapshot();
      pause();
      appState.remove();
    };
  }, [id, sessionId, accountId, denial, setScores, ballotOutcome, access,
    confirmVote, clients, clearBallotAttempt, clearPrivateRound, clearSnapshot, denyAccess]));

  async function run(
    action: () => Promise<unknown>, failure: string,
    onFailure?: (problem: Awaited<ReturnType<typeof describeApiError>>) => string | void,
  ) {
    if (busyNowRef.current) return;
    busyNowRef.current = true;
    setBusy(true);
    setActionError('');
    try {
      await action();
    } catch (cause) {
      const denial = accessDenialStatus(cause);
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

  async function sendReminder() {
    setInviteMessage('');
    try {
      const { remindedCount } = await clients.rounds.sendRoundReminder({ id });
      if (sessionId && isApiSessionCurrent(sessionId)) showReminderResult(remindedCount);
    } catch (cause) {
      await reconcileReminder(cause);
    }
  }

  async function reconcileReminder(cause: unknown) {
    const denial = accessDenialStatus(cause);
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

  const unanswered = round?.questions.filter(question => scores[question.id] === undefined) ?? [];
  const answered = Boolean(round?.questions.length && !unanswered.length);

  function submit() {
    if (!round || !canVote || submission === 'unreadable' || writeRetryAt !== undefined
        || (attempt.current ? submission !== 'retry' : !answered)) return;
    const ratings = attempt.current?.scores ?? round.questions.map(({ id: questionId }) => ({ questionId, score: scores[questionId] }));
    if (demo) {
      void run(async () => {
        await demo.vote(ratings);
        setReviewing(false);
        list.current?.scrollTo({ y: 0, animated: false });
        playHaptic('vote');
        AccessibilityInfo.announceForAccessibility('Your ratings are saved.');
      }, 'Couldn’t save your ratings on this device. Try again.');
      return;
    }
    void run(async () => {
      if (!attempt.current) {
        const grant = currentGrant();
        try {
          await savePendingBallot(accountId, id, ratings);
        } catch {
          setActionError('Couldn’t save your ratings on this device. Keep this screen open and try again.');
          return;
        }
        attempt.current = { scores: ratings, grant };
      }
      setSubmission('pending');
      const grant = currentGrant();
      const attribution = pushInvite && grant && grant === attempt.current.grant
        ? { dispatchId: pushInvite, revision: grant } : undefined;
      const receipt = await clients.voting.submitBallot({ id, ballotInput: { scores: ratings, notificationAttribution: attribution } });
      finishBallot(true, receipt, round.status);
    }, 'Couldn’t submit ratings. Try again.', problem => {
      if (problem.status === 503 && problem.code === 'API_BUSY') {
        setSubmission('retry');
        setWriteRetryAt(Date.now() + (problem.retryAfterSeconds ?? 1) * 1_000);
      } else if (problem.status === 400 && problem.code === 'INCOMPLETE_BALLOT') {
        clearBallotAttempt();
      }
    });
  }

  function finishBallot(voted: boolean, receipt?: BallotReceipt, status?: Round['status']) {
    if (!sessionId || !isApiSessionCurrent(sessionId)) return;
    currentReadRef.current?.abort();
    clearBallotAttempt();
    setReviewing(false);
    if (!watchingRef.current) return;
    if (!access.valid) { retry(); return; }
    setRound((current) => current ? { ...current, voted, status: voted ? current.status : 'CLOSED' } : current);
    list.current?.scrollTo({ y: 0, animated: false });
    if (voted) {
      if (receipt && status) {
        setSavedBallot({ scores: receipt.scores, submittedAt: receipt.submittedAt });
        setResults({ role: 'VOTER', status, summary: receipt.summary });
      }
      confirmVote();
      reloadResultsRef.current?.();
    } else retry();
  }

  function checkSubmission() {
    if (!attempt.current) return;
    void run(async () => {
      // The primary round read reports the voter’s ballot and the deadline in one snapshot.
      const current = await clients.rounds.getRound({ id });
      if (current.declined || current.role !== 'VOTER') {
        denyAccess(404);
      } else if (current.voted || current.status === 'CLOSED') {
        finishBallot(current.voted);
      } else {
        setSubmission('retry');
      }
    }, unknownSubmission);
  }

  function showNamedBallots(include: boolean) {
    setShowBallots(include);
    if (!include) {
      setBallotsError('');
      setResults(last => last && { ...last, ballots: undefined });
    }
    reloadResultsRef.current?.(include);
  }

  return {
    round, results, ownBallot, celebrate, clearCelebration, scores, selectScore, reviewing,
    showBallots, showNamedBallots, ballotsError, reloadResults: () => reloadResultsRef.current?.(),
    denial, inviting, setInviting, inviteMessage, setInviteMessage, inviteAttempt, setInviteAttempt,
    submission, submissionPending, writeRetryAt, busy, offline, error,
    actionError, setActionError, shareError, setShareError, reportSent, setReportSent, dialog, setDialog,
    list, ballotHeading, ballotOutcome, watchingRef, access, reviewBallot, isHost, canSeeResults,
    closed, canVote, canEditReview, clients, denyAccess, retry, run,
    sendReminder, submit, checkSubmission, unanswered, answered,
  };
}

export type RoundDetailState = ReturnType<typeof useRoundDetail>;
