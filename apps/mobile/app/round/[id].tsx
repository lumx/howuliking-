import { GalleryIcon } from '@/components/gallery-icon';
import { nativeNotificationVisits } from '@/push-open';
import { useProductAnalytics } from '@/product-analytics';
import { randomUUID as analyticsVisitId } from 'expo-crypto';
import { privateViewTiming, writeOutcomeUncertain } from '@/client-policy';
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, BackHandler, Image, Platform, ScrollView, Pressable, Share, Text, View, useWindowDimensions, type ImageProps } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { pendingInvites, type InviteAttempt } from '@/pending-invites';
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { Redirect, useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useFocusedReload } from '@/use-focused-reload';
import { ResponseError, RoundsApi, VotingApi, type BallotReceipt, type Round, type RoundResults, type Score } from '@howuliking/api-client';
import { api, createApiConfiguration, isApiSessionCurrent, newIdempotencyKey } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { RoundAccess, roundRouteId } from '@/round-access';
import { formatVotingDeadline } from '@/round-deadline';
import { roundNotificationParams, roundReturnPath } from '@/auth-return';
import { demoRoundResults, type DemoRoundEntry } from '@/demo-data';
import { demoRoundPhoto } from '@/demo-photos';
import { AuthenticatedImage } from '@/media';
import { clearPendingBallot, readPendingBallot, savePendingBallot } from '@/pending-ballot';
import { exitScreen } from '@/components/done-button';
import { SubmittedBallots } from '@/components/submitted-ballots';
import { RatingScoreboard, RatingSummary, RoundBallot, RoundHighlight } from '@/components/round-ratings';
import { maxScore } from '@/components/star-score';
import { AllVotesSticker } from '@/components/all-votes-sticker';
import { RoundUnavailable } from '@/components/round-unavailable';
import { ActionFooter, Button, Divider, ErrorState, FieldError, Header, IconButton, KeyboardLayout, Notice, OptionsButton, Screen, ScreenHeader, ScreenToolbar, ScrollScreen } from '@/components/ui';
import { Dialog } from '@/components/dialog';
import { SafetyReportDialog } from '@/components/safety-report-dialog';
import { AudienceCount, RecipientPicker, useAudience } from '@/components/recipient-picker';
import { useData, useSession } from '@/state';
import { testIds } from '@/test-ids';
import { useMarkActivityAfterLoad } from '@/activity-read';
import { foregroundPush } from '@/foreground-notifications';
import { playHaptic } from '@/haptics';
import { celebrateRound, onRoundCelebrated } from '@/local-round-celebrations';
import { allVotesIn, justReceivedAllVotes } from '@/round-celebration';
import { radius, themedStyles, spacing, typography, useColors } from '@/theme';

const invitations = pendingInvites(AsyncStorage);
const unknownSubmission = 'We couldn’t confirm whether your ratings were saved.';
type Confirmation = {
  label: string; message: string; variant?: 'primary'; action: () => Promise<unknown>; reminder?: boolean;
};

export default function RoundScreen() {
  const { id: routeId, ...route } = useLocalSearchParams<{
    id: string; pushInvite?: string; readNotificationId?: string; source?: string;
  }>();
  const id = roundRouteId(routeId);
  const { user, loading, sessionId, sessionError, demoMode } = useSession();
  const context = roundNotificationParams(route);
  const fromNotification = context.source === 'notification';
  if (!id) return <RoundUnavailable fromNotification={fromNotification} />;
  const pushInvite = nativeNotificationVisits.invite(context.pushInvite, id);
  const returnPath = roundReturnPath(id, context);
  if (loading) return <LoadingRound />;
  if (!sessionId && !sessionError && !demoMode) return <Redirect href={{ pathname: '/r/[id]',
    params: { id, ...context } }} />;
  if (sessionError || !user?.username) return <Redirect href={{ pathname: '/(auth)/profile-setup',
    params: { redirect: returnPath } }} />;
  if (demoMode) return <DemoRoundScreen key={id} id={id} accountId={user.id} returnPath={returnPath} />;
  return <RoundDetail key={sessionId + ':' + id + ':' + (pushInvite ?? '')} id={id} pushInvite={pushInvite}
    readNotificationId={context.readNotificationId} returnPath={returnPath}
    sessionId={sessionId} accountId={user.id} fromNotification={fromNotification} />;
}

function DemoRoundScreen({ id, accountId, returnPath }: { id: string; accountId: string; returnPath: string }) {
  const { demoRounds, voteInDemoRound } = useData();
  const entry = demoRounds.find(({ round }) => round.id === id);
  if (!entry) return <RoundUnavailable fromNotification={false} />;
  return <RoundDetail id={id} accountId={accountId} returnPath={returnPath} fromNotification={false}
    demo={{ entry, vote: scores => voteInDemoRound(id, scores) }} />;
}

function LoadingRound() {
  const router = useRouter();
  const styles = useStyles();
  return <ScrollScreen accent="round">
    <ScreenHeader banner="round" title="Round" back={{ onPress: () => exitScreen(router) }} />
    <Text accessibilityLiveRegion="polite" style={styles.note}>Loading round…</Text>
  </ScrollScreen>;
}

function RoundDetail({ id, sessionId, accountId, pushInvite, readNotificationId, fromNotification, returnPath, demo }: {
  id: string; pushInvite?: string; sessionId?: string; accountId: string; readNotificationId?: string; fromNotification: boolean; returnPath: string;
  demo?: { entry: DemoRoundEntry; vote: (scores: Score[]) => Promise<void> };
}) {
  const router = useRouter();
  const { signOut } = useSession();
  const styles = useStyles();
  const [remoteRound, setRound] = useState<Round>();
  const [remoteResults, setResults] = useState<RoundResults>();
  const [savedBallot, setSavedBallot] = useState<RoundResults['ownBallotDetails']>();
  const round = demo?.entry.round ?? remoteRound;
  const results = demo ? demoRoundResults(demo.entry) : remoteResults;
  const ownBallot = demo ? results?.ownBallotDetails : savedBallot;
  const [celebrate, setCelebrate] = useState(false);
  const clearCelebration = useCallback(() => setCelebrate(false), []);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [reviewing, setReviewing] = useState(false);
  const [showRatingErrors, setShowRatingErrors] = useState(false);
  const [showInviteError, setShowInviteError] = useState(false);
  const [showBallots, setShowBallots] = useState(false);
  const [ballotsError, setBallotsError] = useState('');
  const requestBallots = useRef<(include: boolean) => void>(undefined);
  const reloadResults = useRef<() => void>(undefined);
  const [unavailable, setUnavailable] = useState(false);
  const [signInRequired, setSignInRequired] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [inviteMessage, setInviteMessage] = useState('');
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const { audience, remaining, state: audienceState, issue: audienceIssue, retry: checkAudience } = useAudience({ friendIds, groupIds }, id, inviting);
  const [inviteAttempt, setInviteAttempt] = useState<InviteAttempt>();
  const ballotAttempt = useRef<Score[]>(undefined);
  const [ballotReadFailed, setBallotReadFailed] = useState(false);
  const [resubmitReady, setResubmitReady] = useState(false);
  const [writeRetryAt, setWriteRetryAt] = useState<number>();
  useEffect(() => {
    if (writeRetryAt === undefined) return;
    const timer = setTimeout(() => setWriteRetryAt(undefined), Math.max(0, writeRetryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [writeRetryAt]);
  const attemptGrant = useRef<string>(undefined);
  const busyNow = useRef(false);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [shareError, setShareError] = useState('');
  const [reportSent, setReportSent] = useState(false);
  const [dialog, setDialog] = useState<'menu' | 'report' | 'reportPhoto' | 'photo' | Confirmation>();
  const reporting = dialog === 'report' || dialog === 'reportPhoto';
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const ballotHeading = useRef<ComponentRef<typeof Text>>(null);
  const focusBallotHeading = useRef(false);
  const { begin, record, currentGrant, choice, pending: withdrawing, busy: changingChoice } = useProductAnalytics();
  const [pushReadyAt, setPushReadyAt] = useState<Date>();
  const handledPushReadyAt = useRef<Date>(undefined);
  useEffect(() => {
    if (!pushReadyAt || pushReadyAt === handledPushReadyAt.current || !choice || !pushInvite) return;
    handledPushReadyAt.current = pushReadyAt;
    if (choice.available && choice.enabled && !withdrawing && !changingChoice) {
      record('PUSH_BALLOT_READY', undefined, undefined,
        { dispatchId: pushInvite, notificationKind: 'ROUND_INVITE', destinationId: id }, pushReadyAt);
    }
  }, [pushReadyAt, choice, pushInvite, withdrawing, changingChoice, record, id]);
  const observation = useRef<{ record: ReturnType<typeof begin>; visit: string; start: number; ended: boolean; results: boolean }>(undefined);
  useFocusEffect(useCallback(() => {
    const visit = analyticsVisitId();
    const record = begin();
    observation.current = { record, visit, start: performance.now(), ended: false, results: false };
    record('BALLOT_OPEN', id, visit);
    return () => { observation.current = undefined; };
  }, [id, begin]));
  const ballotOutcome = useCallback((failed: boolean) => {
    const open = observation.current;
    if (!open || open.ended) return;
    open.ended = true;
    if (!failed && pushInvite) setPushReadyAt(new Date());
    open.record(failed ? 'BALLOT_LOAD_FAILED' : performance.now()-open.start <= 3000
      ? 'BALLOT_READY_FAST' : 'BALLOT_READY_SLOW', id, open.visit);
  }, [id, pushInvite]);
  useEffect(() => {
    const open = observation.current;
    if (round?.role === 'HOST' && results?.summary && open && !open.results) {
      open.results = true;
      open.record('RESULTS_OPEN', id);
    }
  }, [id, results, round?.role]);
  const currentRead = useRef<AbortController>(undefined);
  const readRetryAt = useRef(0);
  const [access] = useState(() => new RoundAccess());
  const watching = useRef(false);
  const confirmVote = useCallback(() => {
    if (!watching.current || !access.valid || !sessionId || !isApiSessionCurrent(sessionId)) return;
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
  const canEditReview = canVote && (demo || access.valid) && reviewing && !ballotAttempt.current && !busy;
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
    ballotAttempt.current = undefined;
    attemptGrant.current = undefined;
    setResubmitReady(false);
    setWriteRetryAt(undefined);
    void clearPendingBallot(accountId, id).catch(() => {});
  }, [accountId, id]);

  const clearPrivateRound = useCallback((unavailable: boolean) => {
    setRound(undefined);
    setCelebrate(false);
    setShowBallots(false);
    setBallotsError('');
    requestBallots.current = undefined;
    reloadResults.current = undefined;
    setResults(undefined);
    setSavedBallot(undefined);
    setDialog(undefined);
    setActionError('');
    setShareError('');
    setReportSent(false);
    setInviteMessage('');
    if (unavailable) {
      setInviteAttempt(undefined);
      setInviting(false);
      void invitations.discard(accountId, id).catch(() => {});
      setScores({});
      setReviewing(false);
      clearBallotAttempt();
    }
    setUnavailable(unavailable);
  }, [accountId, clearBallotAttempt, id]);

  const denyAccess = useCallback((status: number) => {
    access.clear();
    clearPrivateRound(status !== 401);
    setSignInRequired(status === 401);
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
    if (!id || !sessionId || unavailable) return;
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
    watching.current = isForeground();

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
      timer = setTimeout(read, Math.min(2_147_483_647, Math.max(delay, readRetryAt.current - Date.now())));
    }

    function rememberRetry(retryAfterSeconds?: number) {
      if (retryAfterSeconds) readRetryAt.current = Date.now() + retryAfterSeconds * 1_000;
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
      if (readRetryAt.current > Date.now()) {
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
      currentRead.current = request;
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
      if (readRetryAt.current > Date.now()) {
        scheduleRead(() => void load());
        return;
      }
      request = new AbortController();
      currentRead.current = request;
      const { signal } = request;
      const start = performance.now();
      try {
        const { initialResults, ...value } = await clients.rounds.getRound({ id, includeInitialResults: !named }, { signal });
        if (signal.aborted) return;
        if (value.declined) {
          denyAccess(404);
          return;
        }
        if (value.role === 'HOST' && !busyNow.current) {
          try {
            const saved = await invitations.read(accountId, id);
            if (signal.aborted) return;
            if (!busyNow.current) {
              setInviteAttempt(saved);
              if (saved) setInviting(true);
            }
          } catch {
            if (signal.aborted) return;
            setActionError('Couldn’t check saved invites on this device. Try again before sending.');
          }
        }
        let recoveredVote = false;
        if (value.role === 'VOTER' && !busyNow.current) {
          if (value.voted || value.status === 'CLOSED') {
            recoveredVote = Boolean(value.voted && ballotAttempt.current);
            if (ballotAttempt.current) setActionError('');
            clearBallotAttempt();
            setBallotReadFailed(false);
            setReviewing(false);
          } else if (!ballotAttempt.current) {
            try {
              const pending = await readPendingBallot(accountId, id);
              if (signal.aborted) return;
              if (!busyNow.current) {
                setBallotReadFailed(false);
                if (pending) {
                  ballotAttempt.current = pending;
                  setScores(Object.fromEntries(pending.map(({ questionId, score }) => [questionId, score])));
                  setReviewing(true);
                }
              }
            } catch {
              if (signal.aborted) return;
              if (!busyNow.current) setBallotReadFailed(true);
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
        setSignInRequired(false);
        host = value.role === 'HOST';
        interval = host ? privateViewTiming.openHostPollMs : privateViewTiming.roundPollMs;
        if (host) requestBallots.current = readNamed;
        reloadResults.current = () => {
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
        if (!accessDenialStatus(cause)) ballotOutcome(true);
        const denial = accessDenialStatus(cause);
        if (denial) {
          denyAccess(denial);
          return;
        }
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
      watching.current = state === 'active';
      if (watching.current) void load();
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
      watching.current = false;
      network.remove();
      removePushListener();
      removeCelebrationListener();
      access.clear();
      setRound(undefined);
      setCelebrate(false);
      setShowBallots(false);
      requestBallots.current = undefined;
      reloadResults.current = undefined;
      setResults(undefined);
      setSavedBallot(undefined);
      setDialog(undefined);
      pause();
      appState.remove();
    };
  }, [access, accountId, ballotOutcome, clearBallotAttempt, clearPrivateRound, clients, confirmVote, denyAccess, id, sessionId, unavailable]));

  async function run(
    action: () => Promise<unknown>, failure: string,
    onFailure?: (problem: Awaited<ReturnType<typeof describeApiError>>) => string | void,
    verifyReminder = false,
  ) {
    if (busyNow.current) return;
    busyNow.current = true;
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
        currentRead.current?.abort();
        denyAccess(denial);
        return;
      }
      const problem = await describeApiError(cause, failure);
      if (problem.code === 'ROUND_UNAVAILABLE' || problem.code === 'BALLOT_UNAVAILABLE') {
        currentRead.current?.abort();
        denyAccess(404);
        return;
      }
      const message = onFailure?.(problem) ?? problem.message;
      if (problem.status === 409) retry();
      setActionError(message);
    } finally {
      busyNow.current = false;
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
          currentRead.current?.abort();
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
          currentRead.current?.abort();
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

  if (unavailable) return <RoundUnavailable fromNotification={fromNotification} />;

  if (!round || round.id !== id || (!demo && !access.valid)) {
    return (
      <ScrollScreen accent="round">
        <ScreenHeader banner="round" title="Round" back={{ onPress: () => exitScreen(router) }} />
        {signInRequired ? <ErrorState message={actionError || 'Sign in again to continue.'} action={{ label: 'Sign in', disabled: busy,
          onPress: () => { void run(async () => {
            try {
              await signOut();
            } finally {
              // Sign in offers a storage retry when the saved session could not be cleared.
              router.replace({ pathname: '/(auth)/sign-in', params: { redirect: returnPath } });
            }
          }, 'Couldn’t open sign-in. Try again.'); } }} /> : error ? <ErrorState message={offline ? 'You’re offline. Reconnect to load this round.' : error}
          action={{ label: 'Try again', onPress: retry }} />
          : <Text accessibilityLiveRegion="polite" style={styles.note}>Loading round…</Text>}
      </ScrollScreen>
    );
  }

  const missedVoting = !canSeeResults && closed;
  const unanswered = round.questions.filter(question => scores[question.id] === undefined).length;
  const answered = round.questions.length > 0 && unanswered === 0;
  const submissionPending = Boolean(ballotAttempt.current);
  const hostName = round.host.displayName;
  const summary = results?.summary;
  const ballots = isHost && summary ? results?.ballots : undefined;
  const deadline = closed ? 'Voting ended' : round.closesAt ? `Closes ${formatVotingDeadline(round.closesAt)}` : 'No voting deadline';

  function openReport(form: 'report' | 'reportPhoto') {
    setActionError('');
    setReportSent(false);
    setDialog(form);
  }

  function roundOptions() {
    if (isHost) return <>
      {(!closed || inviteAttempt) && <Button label={inviteAttempt ? 'Check invite delivery' : 'Invite more friends'}
        variant="secondary" onPress={() => {
          setDialog(undefined);
          setActionError('');
          setInviteMessage('');
          setInviting(true);
        }} />}
      {canShareLink && <Button label="Share round link" variant="secondary" onPress={() => {
        setDialog(undefined);
        shareInviteLink();
      }} />}
      {!closed && sessionId && round?.remindedCount === 0 && <Button label="Remind friends to vote" variant="secondary"
        onPress={() => setDialog({
          label: 'Send reminder',
          variant: 'primary',
          reminder: true,
          message: 'Friends who can still vote will get one reminder. You can send one reminder per round.',
          action: async () => {
            setInviteMessage('');
            const { remindedCount } = await clients.rounds.sendRoundReminder({ id });
            if (sessionId && isApiSessionCurrent(sessionId)) showReminderResult(remindedCount);
          },
        })} />}
      {!closed && (
        <Button label="End voting" variant="danger" onPress={() => setDialog({
          label: 'End voting',
          message: 'Friends who already voted can still see the results.',
          action: async () => {
            await clients.rounds.closeRound({ id });
            retry();
          },
        })} />
      )}
      <Button label="Delete round" variant="danger" onPress={() => setDialog({
        label: 'Delete round',
        message: 'This removes the photo and ratings for everyone.',
        action: async () => {
          await clients.rounds.deleteRound({ id });
          await invitations.discard(accountId, id).catch(() => {});
          if (watching.current && sessionId && isApiSessionCurrent(sessionId)) exitScreen(router);
        },
      })} />
    </>;
    return <>
      {canVote && <Button label="Decline invite" variant="danger" onPress={() => setDialog({
        label: 'Decline invite',
        message: 'You’ll lose access to the round and its photo.',
        action: async () => {
          try {
            await clients.rounds.declineRound({ id });
          } catch (cause) {
            if (!(cause instanceof ResponseError && cause.response.status === 404)) throw cause;
          }
          clearPrivateRound(true);
          if (watching.current && sessionId && isApiSessionCurrent(sessionId)) exitScreen(router);
        },
      })} />}
      <Button label="Report this round" variant="secondary" onPress={() => openReport('report')} />
    </>;
  }

  function selectScore(id: string, score: number) {
    if (scores[id] === score) return;
    setScores((current) => ({ ...current, [id]: score }));
    if (Platform.OS === 'android') {
      const question = round?.questions.find(question => question.id === id);
      if (question) AccessibilityInfo.announceForAccessibility(`Selected ${score} out of ${maxScore} for ${question.label}`);
    }
  }

  function shareInviteLink() {
    const url = round?.shareUrl;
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
    if (!round || !canVote || ballotReadFailed || writeRetryAt !== undefined
        || (ballotAttempt.current ? !resubmitReady : !answered)) return;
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
      const previous = ballotAttempt.current;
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
        ballotAttempt.current = ratings;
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
    currentRead.current?.abort();
    clearBallotAttempt();
    setReviewing(false);
    if (!watching.current) return;
    if (!access.valid) { retry(); return; }
    setRound((current) => current ? { ...current, voted, status: voted ? current.status : 'CLOSED' } : current);
    list.current?.scrollTo({ y: 0, animated: false });
    if (voted) {
      if (receipt) {
        setSavedBallot({ scores: receipt.scores, submittedAt: receipt.submittedAt });
        setResults({ role: 'VOTER', status: round?.status ?? 'OPEN', summary: receipt.summary });
      }
      confirmVote();
      reloadResults.current?.();
    } else retry();
  }

  function checkSubmission() {
    if (!ballotAttempt.current) return;
    void run(async () => {
      // The primary round read reports the voter’s ballot and the deadline in one snapshot.
      const current = await clients.rounds.getRound({ id });
      if (current.declined || current.role !== 'VOTER') {
        currentRead.current?.abort();
        denyAccess(404);
      } else if (current.voted || current.status === 'CLOSED') {
        finishBallot(current.voted);
      } else {
        setResubmitReady(true);
      }
    }, unknownSubmission);
  }

  const canShareLink = isHost && !closed && Boolean(round.shareUrl);
  const demoPhoto = demo ? demoRoundPhoto(round.assetId) : undefined;
  const demoThumbnail = demo ? demoRoundPhoto(round.assetId, true) : undefined;
  const checkingSubmission = submissionPending && !resubmitReady;
  const submitLabel = checkingSubmission ? 'Check submission' : resubmitReady ? 'Submit ratings again' : 'Submit ratings';
  const showInviteDialog = isHost && (!closed || Boolean(inviteAttempt)) && inviting;
  const inviteDialog = showInviteDialog ? (
    <Dialog title="Invite more friends" scroll={false} closeLabel="Done" onClose={cancelInvites}>
      {inviteAttempt ? <Text style={styles.note}>Check delivery for the original {inviteAttempt.friendIds.length === 1
        ? 'friend' : `${inviteAttempt.friendIds.length} friends`}.</Text> : (
        <RecipientPicker friendIds={friendIds} groupIds={groupIds} setFriendIds={setFriendIds} setGroupIds={setGroupIds}
          disabled={busy} header={audienceIssue ? <Notice message={audienceIssue}
            action={audienceState === 'failed' ? { label: 'Check audience', onPress: checkAudience } : undefined} /> : undefined} />
      )}
      <ActionFooter>
        {!inviteAttempt && (audience ? <AudienceCount count={audience.length} remaining={remaining} />
          : audienceState === 'checking' ? <Text style={styles.note} accessibilityLiveRegion="polite">Checking audience…</Text> : null)}
        <Notice message={actionError} />
        {showInviteError && !inviteAttempt && !audienceIssue && !audience?.length && <FieldError message="Choose at least one friend." />}
        <Button label={busy ? 'Sending…' : inviteAttempt ? 'Check delivery' : 'Send invites'}
          disabled={busy || (!inviteAttempt && (audienceState === 'checking' || Boolean(audienceIssue)))} onPress={sendInvites} />
      </ActionFooter>
    </Dialog>
  ) : null;

  return (
    <Screen accent={canSeeResults ? 'results' : 'round'}>
      <KeyboardLayout>
        <ScrollView ref={list} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={!canSeeResults && styles.roundIntro}>
            <ScreenToolbar back={{ onPress: () => {
              if (canEditReview) reviewBallot(false);
              else exitScreen(router);
            } }} actions={demo ? undefined : <>
              {!isHost && <Button label="Report" accessibilityLabel="Report this round" variant="ghost"
                disabled={busy} onPress={() => openReport('report')} />}
              {canShareLink && <IconButton label="Share round link" icon="share-outline" onPress={shareInviteLink} />}
              <OptionsButton label="Round options" onPress={() => setDialog('menu')} disabled={busy} />
            </>} />
            {canSeeResults && <Header banner="results" title={isHost ? 'Host results' : 'Round results'} />}
            {canShareLink && <Notice transient message={shareError} />}
            {canVote ? <View style={styles.ballotIntro}>
              <Text ref={ballotHeading} accessible accessibilityRole="header" dynamicTypeRamp="title1" style={styles.title}>
                {reviewing ? 'Review your ratings' : round.title}
              </Text>
              <View style={styles.ballotContext}>
                <RoundPhoto assetId={round.assetId} sessionId={sessionId} demoPhoto={demoThumbnail} compact onOpen={() => setDialog('photo')} />
                <View style={styles.contextText}>
                  <Text style={styles.deadline}>{reviewing ? `${round.title} · ` : ''}Hosted by <Text style={styles.byline}>{hostName}</Text></Text>
                  {!reviewing && <Text style={styles.deadline}>{deadline}</Text>}
                </View>
              </View>
            </View> : missedVoting ? <Header banner="round" title="Voting ended" /> : (
              <View style={styles.receipt}>
                <View style={styles.resultPhoto}>
                  <RoundPhoto assetId={round.assetId} sessionId={sessionId} demoPhoto={demoPhoto} onOpen={() => setDialog('photo')} />
                  {isHost && allVotesIn(summary) ? <AllVotesSticker celebrate={celebrate} onPulse={clearCelebration} /> : null}
                </View>
                <View style={styles.metadata}>
                  <Text style={styles.byline}>{isHost ? 'Hosted by you' : `Hosted by ${hostName}`}</Text>
                  <Text accessibilityRole="header" dynamicTypeRamp="title1" style={styles.occasion}>{round.title}</Text>
                  <Text style={styles.deadline}>{deadline}</Text>
                </View>
                {summary ? <RatingScoreboard summary={summary} isHost={isHost} closed={closed} /> : null}
                {isHost && summary && summary.votedCount > 0 ? (
                  <Button label="View ballots" variant="secondary"
                    onPress={() => { setShowBallots(true); requestBallots.current?.(true); }} />
                ) : null}
                {isHost && summary && (closed || allVotesIn(summary))
                  ? <RoundHighlight questions={round.questions} summary={summary} /> : null}
              </View>
            )}
          </View>
          {round.voted && !summary ? <Notice message="Your ratings are saved." tone="success" persistent /> : null}
          {error && !showBallots && !(canVote && submissionPending) ? (isHost && !summary
            ? <ErrorState message={offline ? 'You’re offline. Reconnect to load results.' : 'Couldn’t load results.'}
                action={{ label: 'Try again', onPress: () => reloadResults.current?.() }} />
            : <Notice message={offline ? 'You’re offline. This round may be out of date.' : 'This round may be out of date.'}
                tone="info" action={{ label: 'Try again', onPress: canSeeResults ? () => reloadResults.current?.() : retry }} />) : null}
          {!showInviteDialog && !(canVote && reviewing) && !missedVoting && !reporting && actionError
            ? <Notice message={actionError} /> : null}
          {reportSent ? <Notice message="Report sent." tone="success" /> : null}
          {inviteMessage ? <Notice message={inviteMessage} tone="success" /> : null}
          {missedVoting
            ? <View style={styles.ballotBody}>
                <Text style={styles.note}>This round closed before you voted.</Text>
                <Button label="Back to Home" onPress={() => router.dismissTo('/(tabs)')} />
              </View> : null}
          {canSeeResults && (summary || ownBallot) ? (
            <RatingSummary questions={round.questions} summary={summary}
              ownBallot={ownBallot}
              hostName={hostName} isHost={isHost} closed={closed} />
          ) : null}
          {canSeeResults && !summary && !error ? <Text accessibilityLiveRegion="polite" style={styles.note}>Loading results…</Text> : null}
          {canVote ? <View style={styles.ballotBody} onLayout={() => { if (!busy && !reviewing) ballotOutcome(false); }}>
            <Divider />
            <RoundBallot questions={round.questions} scores={scores} reviewing={reviewing} disabled={busy} onScore={selectScore} />
          </View> : null}
          {canVote ? (
            <ActionFooter>
              {ballotReadFailed ? <Notice message="Couldn’t check for a saved submission on this device."
                action={{ label: 'Check saved submission', onPress: retry, disabled: busy }} /> : null}
              {reviewing && submissionPending ? <Notice persistent tone="info" message={resubmitReady
                ? 'You can submit the same ratings again.' : unknownSubmission} /> : null}
              {reviewing && actionError && actionError !== unknownSubmission ? <Notice message={actionError} /> : null}
              {showRatingErrors && !reviewing && !answered && <FieldError
                message={unanswered <= 1 ? 'Rate the remaining question.' : `Rate the remaining ${unanswered} questions.`} />}
              {reviewing ? <Text style={styles.disclosure}><Text style={styles.host}>{hostName}</Text> can see your name and scores.</Text>
                : <Text style={styles.progress}>{round.questions.length - unanswered} of {round.questions.length} rated</Text>}
              <Button label={reviewing ? submitLabel : 'Review ratings'} variant={!reviewing && !answered ? 'secondary' : 'primary'}
                testID={reviewing ? testIds.ballot.submit : testIds.ballot.review}
                onPress={reviewing ? checkingSubmission ? checkSubmission : submit : () => {
                  if (!answered) { setShowRatingErrors(true); return; }
                  setShowRatingErrors(false);
                  reviewBallot(true);
                }}
                disabled={busy || (reviewing && (writeRetryAt !== undefined || ballotReadFailed || (!submissionPending && !answered)))} busy={busy && reviewing} />
              {reviewing && !submissionPending ? <Button label="Edit ratings" testID={testIds.ballot.edit}
                variant="secondary" onPress={() => reviewBallot(false)} disabled={busy} /> : null}
            </ActionFooter>
          ) : round.voted && !isHost ? (
            <ActionFooter>
              <Button label="Start your own round" variant="secondary" onPress={() => router.push('/new-round')} />
            </ActionFooter>
          ) : null}
        </ScrollView>
      </KeyboardLayout>
      {showBallots && isHost && <SubmittedBallots round={round} ballots={ballots} error={ballotsError || error}
        onRetry={() => requestBallots.current?.(true)} onClose={() => {
          setShowBallots(false);
          setBallotsError('');
          setResults(last => last && { ...last, ballots: undefined });
          requestBallots.current?.(false);
        }} />}
      {inviteDialog}
      {reporting && <SafetyReportDialog type={dialog === 'reportPhoto' ? 'PHOTO' : 'ROUND'} target={id} onClose={() => setDialog(undefined)}
        onUnavailable={denyAccess} onSent={() => { setDialog(undefined); setReportSent(true); }} />}
      {dialog && !reporting && <Dialog title={dialog === 'menu' ? 'Round options' : dialog === 'photo' ? round.title : dialog.label}
        closeLabel={dialog === 'photo' ? 'Close photo' : undefined} onClose={() => setDialog(undefined)}>
        {dialog === 'photo' ? <>
          <RoundPhoto assetId={round.assetId} sessionId={sessionId} demoPhoto={demoPhoto} />
          {!demo && !isHost && <Button label="Report this photo" variant="secondary" onPress={() => openReport('reportPhoto')} />}
        </> : dialog === 'menu' ? roundOptions() : <>
          <Text style={styles.note}>{dialog.message}</Text>
          <Button label={dialog.label} variant={dialog.variant ?? "danger"}
            disabled={Boolean(dialog.reminder) && writeRetryAt !== undefined} onPress={() => {
              if (dialog.reminder && writeRetryAt !== undefined) return;
              setDialog(undefined);
              void run(dialog.action, 'Could not update this round', undefined, dialog.reminder);
            }} />
        </>}
      </Dialog>}
    </Screen>
  );
}

function RoundPhoto({ assetId, sessionId, compact, onOpen, demoPhoto }: {
  assetId: string;
  sessionId?: string;
  compact?: boolean;
  onOpen?: () => void;
  demoPhoto?: ImageProps['source'];
}) {
  const styles = useStyles();
  const colors = useColors();
  const { height } = useWindowDimensions();
  const [viewerWidth, setViewerWidth] = useState(0);
  const [aspectRatio, setAspectRatio] = useState(0);
  const viewerHeight = Math.min(height * 0.62, viewerWidth && aspectRatio ? viewerWidth / aspectRatio : 240);
  const previewStyle = compact ? styles.compactPreview : styles.preview;
  const imageProps: ImageProps = {
    accessible: !onOpen, accessibilityLabel: onOpen ? undefined : 'Round photo', accessibilityRole: 'image',
    resizeMode: onOpen ? 'cover' : 'contain', style: [styles.photo, onOpen ? previewStyle : { height: viewerHeight }],
    onLoad: onOpen ? undefined : ({ nativeEvent: { source } }) => {
      if (source.width > 0 && source.height > 0) setAspectRatio(source.width / source.height);
    },
  };
  const image = demoPhoto ? <Image {...imageProps} source={demoPhoto} /> : <AuthenticatedImage {...imageProps}
    assetId={assetId} sessionId={sessionId} variant={compact ? 'THUMBNAIL' : undefined}
    fallback={(status, retry) => (
      <View style={[styles.photoPlaceholder, onOpen ? previewStyle : styles.fullPlaceholder]}>
        <GalleryIcon name="image-outline" color={colors.muted} size={compact ? 20 : 24} />
        {!compact ? <Text accessibilityLiveRegion={onOpen ? 'none' : 'polite'} style={styles.note}>
          {status === 'loading' ? 'Loading photo…' : 'Couldn’t load this photo.'}
        </Text> : null}
        {!onOpen && status === 'unavailable'
          ? <Button label="Retry photo" onPress={retry} variant="secondary" /> : null}
      </View>
    )} />;
  if (!onOpen) return <View onLayout={({ nativeEvent }) => setViewerWidth(nativeEvent.layout.width)}>{image}</View>;
  return (
    <Pressable style={compact ? styles.compactPhotoFrame : styles.photoFrame} onPress={onOpen}
      accessibilityRole="button" accessibilityLabel="Open full-size photo">
      {image}
      <View style={styles.viewPhoto}><GalleryIcon name="eye-outline" size={16} color="#fff" /></View>
    </Pressable>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { gap: spacing.lg, paddingBottom: spacing.lg },
  roundIntro: { gap: spacing.lg },
  ballotIntro: { gap: spacing.md },
  ballotBody: { gap: spacing.md },
  ballotContext: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  contextText: { flex: 1, gap: spacing.xs },
  receipt: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.surface, backgroundColor: colors.paper,
    padding: spacing.md, gap: spacing.md },
  metadata: { gap: spacing.xs },
  resultPhoto: { position: 'relative' },
  occasion: { ...typography.title, fontSize: 27, lineHeight: 30, letterSpacing: Platform.OS === 'android' ? 0 : -1.5, color: colors.ink, fontWeight: '800' },
  byline: { ...typography.caption, fontSize: 12, fontWeight: '700', color: colors.ink },
  deadline: { ...typography.caption, color: colors.muted },
  host: { fontWeight: '700' },
  disclosure: { ...typography.body, color: colors.ink, marginBottom: spacing.sm },
  progress: { ...typography.caption, color: colors.ink, fontWeight: '600', textAlign: 'center' },
  preview: { width: '100%', height: 156 },
  compactPreview: { width: 84, height: 72 },
  photo: { width: '100%' },
  photoFrame: { borderRadius: 6, overflow: 'hidden', backgroundColor: colors.inset },
  viewPhoto: { position: 'absolute', right: 3, bottom: 3, borderRadius: 6, backgroundColor: 'rgba(0,0,0,0.68)', padding: 3 },
  compactPhotoFrame: { borderRadius: radius.control - spacing.xs, overflow: 'hidden', backgroundColor: colors.inset },
  photoPlaceholder: { justifyContent: 'center', alignItems: 'center', padding: spacing.sm, backgroundColor: colors.inset },
  fullPlaceholder: { minHeight: 160 },
  title: { ...typography.title, fontSize: 32, lineHeight: 37, letterSpacing: Platform.OS === 'android' ? 0 : -1.1, fontWeight: '800', color: colors.ink },
  note: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
}));
