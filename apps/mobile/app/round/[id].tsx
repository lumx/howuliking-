import { GalleryIcon } from '@/components/gallery-icon';
import { nativeNotificationVisits } from '@/push-open';
import { useProductAnalytics } from '@/product-analytics';
import { randomUUID as analyticsVisitId } from 'expo-crypto';
import { privateViewTiming } from '@/client-policy';
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, BackHandler, Platform, ScrollView, Pressable, Share, Text, View, useWindowDimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { pendingInvites, type InviteAttempt } from '@/pending-invites';
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { Redirect, useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ResponseError, RoundsApi, VotingApi, type Round, type RoundResults, type Score } from '@howuliking/api-client';
import { api, createApiConfiguration, newIdempotencyKey } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { RoundAccess, roundRouteId } from '@/round-access';
import { AuthenticatedImage } from '@/media';
import { clearPendingBallot, readPendingBallot, savePendingBallot } from '@/pending-ballot';
import { DoneButton, exitScreen } from '@/components/done-button';
import { GalleryBack, Sticker } from '@/components/gallery-art';
import { SubmittedBallots } from '@/components/submitted-ballots';
import { RatingScoreboard, RatingSummary, RoundBallot } from '@/components/round-ratings';
import { RoundUnavailable } from '@/components/round-unavailable';
import { Button, ErrorState, Header, IconButton, KeyboardLayout, Notice, Screen, ScrollScreen } from '@/components/ui';
import { Dialog } from '@/components/dialog';
import { SafetyReportDialog } from '@/components/safety-report-dialog';
import { RecipientPicker, useAudience } from '@/components/recipient-picker';
import { useSession } from '@/state';
import { testIds } from '@/test-ids';
import { radius, themedStyles, spacing, typography, useColors } from '@/theme';

const invitations = pendingInvites(AsyncStorage);
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const receiptTeeth = Array.from({ length: 56 }, (_, index) => index);
const unknownSubmission = 'We couldn’t confirm whether your ratings were saved.';
type Confirmation = { label: string; message: string; action: () => Promise<unknown> };

export default function RoundScreen() {
  const { id: routeId, pushInvite: routeInvite } = useLocalSearchParams<{ id: string; pushInvite?: string }>();
  const id = roundRouteId(routeId);
  const { user, loading, sessionId, sessionError, demoMode } = useSession();
  if (!id) return <RoundUnavailable />;
  const pushInvite = nativeNotificationVisits.invite(routeInvite, id);
  if (loading) return <LoadingRound />;
  if (!sessionId && !sessionError && !demoMode) return <Redirect href={{ pathname: '/r/[id]', params: { id } }} />;
  if (sessionError || !user?.username) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/r/' + id } }} />;
  return <RoundDetail key={sessionId + ':' + id + ':' + (pushInvite ?? '')} id={id} pushInvite={pushInvite} sessionId={sessionId} accountId={user.id} />;
}

function LoadingRound() {
  const styles = useStyles();
  return <ScrollScreen>
    <Header title="Round" right={<DoneButton label="Back" />} />
    <Text accessibilityLiveRegion="polite" style={styles.note}>Loading round…</Text>
  </ScrollScreen>;
}

function RoundDetail({ id, sessionId, accountId, pushInvite }: { id: string; pushInvite?: string; sessionId?: string; accountId: string }) {
  const router = useRouter();
  const styles = useStyles();
  const [round, setRound] = useState<Round>();
  const [results, setResults] = useState<RoundResults>();
  const [scores, setScores] = useState<Record<string, number>>({});
  const [reviewing, setReviewing] = useState(false);
  const [showBallots, setShowBallots] = useState(false);
  const requestBallots = useRef<(include: boolean) => void>(undefined);
  const [unavailable, setUnavailable] = useState(false);
  const [signInRequired, setSignInRequired] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [inviteMessage, setInviteMessage] = useState('');
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const { audience, remaining, issue: audienceIssue, retry: checkAudience } = useAudience({ friendIds, groupIds }, id, inviting);
  const [inviteAttempt, setInviteAttempt] = useState<InviteAttempt>();
  const ballotAttempt = useRef<Score[]>(undefined);
  const [resubmitReady, setResubmitReady] = useState(false);
  const attemptGrant = useRef<string>(undefined);
  const busyNow = useRef(false);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [shareError, setShareError] = useState('');
  const [reportSent, setReportSent] = useState(false);
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<'menu' | 'report' | 'reportPhoto' | 'photo' | Confirmation>();
  const reporting = dialog === 'report' || dialog === 'reportPhoto';
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const ballotHeading = useRef<ComponentRef<typeof Text>>(null);
  const focusBallotHeading = useRef(false);
  const { begin, record, currentGrant, choice, pending: withdrawing, busy: changingChoice } = useProductAnalytics();
  const [pushReadyAt, setPushReadyAt] = useState<Date>();
  useEffect(() => {
    if (!pushReadyAt || !choice || !pushInvite) return;
    if (choice.available && choice.enabled && !withdrawing && !changingChoice) {
      record('PUSH_BALLOT_READY', undefined, undefined,
        { dispatchId: pushInvite, notificationKind: 'ROUND_INVITE', destinationId: id }, pushReadyAt);
    }
    setPushReadyAt(undefined);
  }, [pushReadyAt, choice, pushInvite, withdrawing, changingChoice, record, id]);
  const observation = useRef<{ record: ReturnType<typeof begin>; visit: string; start: number; ended: boolean; results: boolean }>(undefined);
  useFocusEffect(useCallback(() => {
    const visit = analyticsVisitId();
    const record = begin();
    observation.current = { record, visit, start: performance.now(), ended: false, results: false };
    record('BALLOT_OPEN', id, visit);
    return () => { observation.current = undefined; };
  }, [id, begin]));
  function ballotOutcome(failed: boolean) {
    const open = observation.current;
    if (!open || open.ended) return;
    open.ended = true;
    if (!failed && pushInvite) setPushReadyAt(new Date());
    open.record(failed ? 'BALLOT_LOAD_FAILED' : performance.now()-open.start <= 3000
      ? 'BALLOT_READY_FAST' : 'BALLOT_READY_SLOW', id, open.visit);
  }
  useEffect(() => {
    const open = observation.current;
    if (round?.role === 'HOST' && results?.summary && open && !open.results) {
      open.results = true;
      open.record('RESULTS_OPEN', id);
    }
  }, [id, results, round?.role]);
  const currentRead = useRef<AbortController>(undefined);
  const [access] = useState(() => new RoundAccess());
  const reviewBallot = useCallback((next: boolean) => {
    focusBallotHeading.current = true;
    setReviewing(next);
    list.current?.scrollTo({ y: 0, animated: false });
  }, []);
  const isHost = round?.role === 'HOST';
  const canSeeResults = isHost || Boolean(round?.voted);
  const closed = round?.status === 'CLOSED' || results?.status === 'CLOSED';
  const canVote = Boolean(round && !canSeeResults && !closed && !round.declined);
  const canEditReview = canVote && access.valid && reviewing && !ballotAttempt.current && !busy;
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
    void clearPendingBallot(accountId, id).catch(() => {});
  }, [accountId, id]);

  const clearPrivateRound = useCallback((unavailable: boolean) => {
    setRound(undefined);
    setShowBallots(false);
    requestBallots.current = undefined;
    setResults(undefined);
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

  useFocusEffect(useCallback(() => {
    if (!id || !sessionId || unavailable) return;
    let request: AbortController;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let etag: string | undefined;
    let interval = privateViewTiming.roundPollMs;
    let active = true;
    let closed = false;
    let named = false;
    let offline = false;
    const isForeground = () => AppState.currentState === 'active' || AppState.currentState === null;

    function hideExpired() {
      pause();
      etag = undefined;
      named = false;
      access.clear();
      clearPrivateRound(false);
      setError('Couldn’t refresh this round.');
      timer = setTimeout(() => void load(), privateViewTiming.retryMs);
    }

    function verified(start: number, ended: boolean) {
      closed = ended;
      return access.renew(start, hideExpired);
    }

    function pause() {
      clearTimeout(timer);
      request?.abort();
    }

    async function checkResults(signal: AbortSignal) {
      const start = performance.now();
      let nextCheck: number | undefined;
      try {
        const response = await clients.voting.getRoundResultsRaw({ id, ifNoneMatch: etag, includeBallots: named }, { signal });
        const value = await response.value();
        if (signal.aborted) return;
        if (!verified(start, value.status === 'CLOSED')) return;
        etag = response.raw.headers.get('ETag') ?? undefined;
        setResults(value);
        setError('');
        nextCheck = closed ? privateViewTiming.roundPollMs : interval;
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof ResponseError && cause.response.status === 304) {
          if (!verified(start, closed)) return;
          setError('');
          nextCheck = closed ? privateViewTiming.roundPollMs : interval;
        } else {
          const denial = accessDenialStatus(cause);
          if (denial) {
            denyAccess(denial);
            return;
          }
          const failure = await describeApiError(cause, 'Could not refresh results.');
          if (signal.aborted) return;
          setError(failure.message);
          nextCheck = privateViewTiming.retryMs;
        }
      }
      if (nextCheck !== undefined) {
        timer = setTimeout(() => void checkResults(signal), nextCheck);
      }
    }

    function readNamed(include: boolean) {
      if (!active || !isForeground()) return;
      pause();
      named = include;
      etag = undefined;
      request = new AbortController();
      currentRead.current = request;
      void checkResults(request.signal);
    }

    async function load() {
      pause();
      if (!active || !isForeground()) return;
      request = new AbortController();
      currentRead.current = request;
      const { signal } = request;
      const start = performance.now();
      try {
        const value = await clients.rounds.getRound({ id }, { signal });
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
        if (value.role === 'VOTER' && !busyNow.current) {
          if (value.voted || value.status === 'CLOSED') {
            if (value.voted && ballotAttempt.current) {
              AccessibilityInfo.announceForAccessibility('Your ratings are saved.');
              list.current?.scrollTo({ y: 0, animated: false });
            }
            if (ballotAttempt.current) setActionError('');
            clearBallotAttempt();
            setReviewing(false);
          } else if (!ballotAttempt.current) {
            const pending = await readPendingBallot(accountId, id);
            if (signal.aborted) return;
            if (!busyNow.current && pending) {
              ballotAttempt.current = pending;
              setScores(Object.fromEntries(pending.map(({ questionId, score }) => [questionId, score])));
              setReviewing(true);
            }
          }
        }
        closed = value.status === 'CLOSED';
        // A detail read cannot renew previously displayed averages.
        setResults(undefined);
        etag = undefined;
        if (!verified(start, closed)) return;
        setRound(value);
        setError('');
        setSignInRequired(false);
        interval = value.role === 'HOST' ? privateViewTiming.openHostPollMs : privateViewTiming.roundPollMs;
        if (value.role === 'HOST') requestBallots.current = readNamed;
        if (value.role === 'HOST' || value.voted) {
          void checkResults(signal);
        } else {
          timer = setTimeout(() => void load(), closed ? privateViewTiming.roundPollMs : interval);
        }
      } catch (cause) {
        if (signal.aborted) return;
        if (!accessDenialStatus(cause)) ballotOutcome(true);
        const denial = accessDenialStatus(cause);
        if (denial) {
          denyAccess(denial);
          return;
        }
        timer = setTimeout(() => void load(), privateViewTiming.retryMs);
        const failure = await describeApiError(cause, 'Couldn’t load this round.');
        if (!signal.aborted) setError(failure.message);
      }
    }

    void load();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void load();
      else {
        pause();
        named = false;
        access.clear();
        clearPrivateRound(false);
      }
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
      network.remove();
      access.clear();
      setRound(undefined);
      setShowBallots(false);
      requestBallots.current = undefined;
      setResults(undefined);
      setDialog(undefined);
      pause();
      appState.remove();
    };
  }, [access, accountId, clearBallotAttempt, clearPrivateRound, clients, denyAccess, id, revision, sessionId, unavailable]));

  function retry() {
    setRevision((value) => value + 1);
  }

  async function run(
    action: () => Promise<unknown>, failure: string,
    onFailure?: (problem: Awaited<ReturnType<typeof describeApiError>>) => string | void,
  ) {
    if (busyNow.current) return;
    busyNow.current = true;
    setBusy(true);
    setActionError('');
    try {
      await action();
    } catch (cause) {
      const denial = accessDenialStatus(cause);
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

  if (unavailable) return <RoundUnavailable />;

  if (!round || round.id !== id || !access.valid) {
    return (
      <ScrollScreen>
        <Header title="Round" right={<DoneButton label="Back" />} />
        {signInRequired ? <ErrorState message="Sign in again to continue." action={{ label: 'Sign in', onPress: () => {
          router.replace({ pathname: '/(auth)/sign-in', params: { redirect: `/r/${id}` } });
        } }} /> : error ? <ErrorState message={offline ? 'You’re offline. Reconnect to load this round.' : error}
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
  const deadline = closed ? 'Voting ended' : `Closes ${dateTime.format(round.closesAt)}`;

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
          exitScreen(router);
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
          exitScreen(router);
        },
      })} />}
      <Button label="Report this round" variant="secondary" onPress={() => openReport('report')} />
    </>;
  }

  function selectScore(id: string, score: number) {
    setScores((current) => ({ ...current, [id]: score }));
  }

  function shareInviteLink() {
    const url = round?.shareUrl;
    setShareError('');
    if (url) void Share.share({ message: url }).catch(() => setShareError('Couldn’t open sharing. Try again.'));
  }

  function cancelInvites() {
    setActionError('');
    setInviting(false);
  }

  function sendInvites() {
    if (!sessionId) return;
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
    if (!round || !canVote || (ballotAttempt.current ? !resubmitReady : !answered)) return;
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
      await clients.voting.submitBallot({ id, ballotInput: { scores: ratings, notificationAttribution: attribution } });
      finishBallot(true);
    }, 'Couldn’t submit ratings. Try again.', ({ status, code }) => {
      if (status === 400 && code === 'INCOMPLETE_BALLOT') {
        clearBallotAttempt();
      }
    });
  }

  function finishBallot(voted: boolean) {
    currentRead.current?.abort();
    clearBallotAttempt();
    setReviewing(false);
    setRound((current) => current ? { ...current, voted, status: voted ? current.status : 'CLOSED' } : current);
    list.current?.scrollTo({ y: 0, animated: false });
    if (voted && access.valid) AccessibilityInfo.announceForAccessibility('Your ratings are saved.');
    retry();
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
  const checkingSubmission = submissionPending && !resubmitReady;
  const submitLabel = checkingSubmission ? 'Check submission' : resubmitReady ? 'Submit ratings again' : 'Submit ratings';
  const showInviteDialog = isHost && (!closed || Boolean(inviteAttempt)) && inviting;
  const inviteDialog = showInviteDialog ? (
    <Dialog title="Invite more friends" scroll={false} closeLabel="Done" onClose={cancelInvites}>
      {inviteAttempt ? <Text style={styles.note}>Check delivery for the original {inviteAttempt.friendIds.length === 1
        ? 'friend' : `${inviteAttempt.friendIds.length} friends`}.</Text> : <>
        <RecipientPicker friendIds={friendIds} groupIds={groupIds} setFriendIds={setFriendIds} setGroupIds={setGroupIds}
          disabled={busy} />
        {audienceIssue && <Notice message={audienceIssue} action={{ label: 'Check audience', onPress: checkAudience }} />}
        {audience && remaining !== undefined ? <Text style={styles.note} accessibilityLiveRegion="polite">
          {audience.length} selected · Room for {remaining - audience.length} more
        </Text> : null}
      </>}
      <Notice message={actionError} />
      <Button label={busy ? 'Sending…' : inviteAttempt ? 'Check delivery' : 'Send invites'}
        disabled={busy || (!inviteAttempt && !audience?.length)} onPress={sendInvites} />
    </Dialog>
  ) : null;

  return (
    <Screen>
      <KeyboardLayout>
        <ScrollView ref={list} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.actions}>
            <GalleryBack onPress={() => {
              if (canEditReview) reviewBallot(false);
              else exitScreen(router);
            }} />
            {canSeeResults && <Text accessibilityRole="header" style={styles.screenName}>{isHost ? 'Host results' : 'Round results'}</Text>}
            <View style={styles.roundActions}>
              {!isHost && <Button label="Report" accessibilityLabel="Report this round" variant="ghost"
                disabled={busy} onPress={() => openReport('report')} />}
              {canShareLink && <IconButton label="Share invite link" icon="share-outline" onPress={shareInviteLink} />}
              <IconButton label="Round options" icon="ellipsis-horizontal" onPress={() => setDialog('menu')} disabled={busy} />
            </View>
          </View>
          {canShareLink && <Notice message={shareError} />}
          {canVote ? <>
            <Text ref={ballotHeading} accessible accessibilityRole="header" dynamicTypeRamp="title1" style={styles.title}>
              {reviewing ? 'Review your ratings' : round.title}
            </Text>
            <View style={styles.ballotContext}>
              <RoundPhoto assetId={round.assetId} sessionId={sessionId} compact onOpen={() => setDialog('photo')} />
              <View style={styles.contextText}>
                <Text style={styles.deadline}>{reviewing ? `${round.title} · ` : ''}Hosted by <Text style={styles.byline}>{hostName}</Text></Text>
                {!reviewing && <Text style={styles.deadline}>{deadline}</Text>}
              </View>
            </View>
          </> : missedVoting ? <Text accessibilityRole="header" dynamicTypeRamp="title1" style={styles.title}>Voting ended</Text> : (
            <View style={styles.receipt}>
              <View style={styles.resultPhoto}>
                <RoundPhoto assetId={round.assetId} sessionId={sessionId} onOpen={() => setDialog('photo')} />
                <Sticker kind="tape" size={56} style={styles.receiptTape} />
              </View>
              <View style={styles.metadata}>
                <Text style={styles.byline}>{isHost ? 'Hosted by you' : `Hosted by ${hostName}`}</Text>
                <Text accessibilityRole="header" dynamicTypeRamp="title1" style={styles.occasion}>{round.title}</Text>
                <Text style={styles.deadline}>{deadline}</Text>
              </View>
              {summary ? <RatingScoreboard summary={summary} isHost={isHost} /> : null}
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.receiptEdge}>
                {receiptTeeth.map(tooth => <View key={tooth} style={styles.receiptTooth} />)}
              </View>
            </View>
          )}
          {error && !(canVote && submissionPending) ? (canSeeResults && !summary
            ? <ErrorState message={offline ? 'You’re offline. Reconnect to load results.' : 'Couldn’t load results.'}
                action={{ label: 'Try again', onPress: retry }} />
            : <Notice message={offline ? 'You’re offline. This round may be out of date.' : 'This round may be out of date.'}
                tone="info" action={{ label: 'Try again', onPress: retry }} />) : null}
          {!showInviteDialog && !(canVote && reviewing) && !missedVoting && !reporting && actionError
            ? <Notice message={actionError} /> : null}
          {reportSent ? <Notice message="Report sent." tone="success" /> : null}
          {inviteMessage ? <Notice message={inviteMessage} tone="success" /> : null}
          {missedVoting
            ? <ErrorState message="Voting ended before you submitted your ratings."
                action={{ label: 'Back to Home', onPress: () => router.dismissTo('/(tabs)') }} /> : null}
          {canSeeResults && summary ? (
            <RatingSummary questions={round.questions} summary={summary} ownBallot={results?.ownBallot}
              hostName={hostName} isHost={isHost} closed={closed} />
          ) : null}
          {canSeeResults && !summary && !error ? <Text accessibilityLiveRegion="polite" style={styles.note}>Loading results…</Text> : null}
          {canVote ? <View onLayout={() => { if (!busy && !reviewing) ballotOutcome(false); }}>
            <RoundBallot questions={round.questions} scores={scores} reviewing={reviewing} disabled={busy} onScore={selectScore} />
            {reviewing ? <View style={styles.ballotNote}>
              <Text style={styles.deadline}>{hostName} can see your name and scores.</Text>
            </View> : null}
          </View> : null}
          {isHost && summary && summary.votedCount > 0 ? <Button label="View ballots" variant="secondary"
            onPress={() => { setShowBallots(true); requestBallots.current?.(true); }} /> : null}
          {canVote ? (
            <View style={styles.ballotActions}>
              {reviewing && submissionPending ? <Notice tone="info" message={resubmitReady
                ? 'No saved ratings were found. You can submit the same ratings again.' : unknownSubmission} /> : null}
              {reviewing && actionError && actionError !== unknownSubmission ? <Notice message={actionError} /> : null}
              <Button label={reviewing ? submitLabel : 'Review ratings'}
                testID={reviewing ? testIds.ballot.submit : testIds.ballot.review}
                onPress={reviewing ? checkingSubmission ? checkSubmission : submit : () => reviewBallot(true)}
                disabled={(!submissionPending && !answered) || busy} busy={busy && reviewing} />
              {reviewing && !submissionPending ? <Button label="Edit ratings" testID={testIds.ballot.edit}
                variant="secondary" onPress={() => reviewBallot(false)} disabled={busy} /> : null}
            </View>
          ) : round.voted && !isHost ? (
            <Button label="Start your own round" variant="secondary" onPress={() => router.push('/new-round')} />
          ) : null}
        </ScrollView>
      </KeyboardLayout>
      {showBallots && isHost && <SubmittedBallots round={round} ballots={ballots} error={error}
        onRetry={() => requestBallots.current?.(true)} onClose={() => {
          setShowBallots(false);
          setResults(last => last && { ...last, ballots: undefined });
          requestBallots.current?.(false);
        }} />}
      {inviteDialog}
      {reporting && <SafetyReportDialog type={dialog === 'reportPhoto' ? 'PHOTO' : 'ROUND'} target={id} onClose={() => setDialog(undefined)}
        onUnavailable={denyAccess} onSent={() => { setDialog(undefined); setReportSent(true); }} />}
      {dialog && !reporting && <Dialog title={dialog === 'menu' ? 'Round options' : dialog === 'photo' ? round.title : dialog.label}
        closeLabel={dialog === 'photo' ? 'Close photo' : undefined} onClose={() => setDialog(undefined)}>
        {dialog === 'photo' ? <>
          <RoundPhoto assetId={round.assetId} sessionId={sessionId} />
          {!isHost && <Button label="Report this photo" variant="secondary" onPress={() => openReport('reportPhoto')} />}
        </> : dialog === 'menu' ? roundOptions() : <>
          <Text style={styles.note}>{dialog.message}</Text>
          <Button label={dialog.label} variant="danger" onPress={() => {
            setDialog(undefined);
            void run(dialog.action, 'Could not update this round');
          }} />
        </>}
      </Dialog>}
    </Screen>
  );
}

function RoundPhoto({ assetId, sessionId, compact, onOpen }: {
  assetId: string;
  sessionId?: string;
  compact?: boolean;
  onOpen?: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const { height } = useWindowDimensions();
  const [viewerWidth, setViewerWidth] = useState(0);
  const [aspectRatio, setAspectRatio] = useState(0);
  const viewerHeight = Math.min(height * 0.62, viewerWidth && aspectRatio ? viewerWidth / aspectRatio : 240);
  const previewStyle = compact ? styles.compactPreview : styles.preview;
  const image = <AuthenticatedImage assetId={assetId} sessionId={sessionId} variant={compact ? 'THUMBNAIL' : undefined}
    accessible={!onOpen}
    accessibilityLabel={onOpen ? undefined : 'Round photo'} accessibilityRole="image"
    resizeMode={onOpen ? 'cover' : 'contain'} style={[styles.photo, onOpen ? previewStyle : { height: viewerHeight }]}
    onLoad={onOpen ? undefined : ({ nativeEvent: { source } }) => {
      if (source.width > 0 && source.height > 0) setAspectRatio(source.width / source.height);
    }}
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
    </Pressable>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.lg },
  ballotContext: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: spacing.md, marginBottom: spacing.sm },
  contextText: { flex: 1, gap: spacing.xs },
  receipt: { borderWidth: 1, borderColor: colors.line, borderRadius: 6, backgroundColor: colors.paper,
    padding: 14, gap: 12, marginEnd: 2, marginBottom: spacing.lg, boxShadow: `2px 3px 0px ${colors.line}` },
  receiptEdge: { position: 'absolute', left: 0, right: 0, bottom: -5, height: 6, overflow: 'hidden', flexDirection: 'row' },
  receiptTooth: { flexShrink: 0, width: 0, height: 0, borderRightWidth: 5, borderLeftWidth: 5,
    borderTopWidth: 6, borderRightColor: 'transparent', borderLeftColor: 'transparent', borderTopColor: colors.paper },
  metadata: { gap: 3 },
  resultPhoto: { position: 'relative' },
  receiptTape: { position: 'absolute', bottom: -9, right: 3, transform: [{ rotate: '10deg' }] },
  occasion: { ...typography.title, fontSize: 27, lineHeight: 30, letterSpacing: -1.5, color: colors.ink, fontWeight: '800' },
  byline: { ...typography.caption, fontSize: 12, fontWeight: '700', color: colors.ink },
  deadline: { ...typography.caption, color: colors.muted },
  ballotNote: { padding: 12, backgroundColor: colors.paper, borderRadius: 9, borderWidth: 1, borderColor: colors.line, marginVertical: spacing.sm },
  ballotActions: { gap: spacing.xs, marginTop: spacing.sm },
  preview: { width: '100%', height: 102 },
  compactPreview: { width: 48, height: 48 },
  photo: { width: '100%' },
  photoFrame: { borderRadius: 6, overflow: 'hidden', backgroundColor: colors.inset },
  compactPhotoFrame: { borderRadius: radius.control - spacing.xs, overflow: 'hidden', backgroundColor: colors.inset },
  photoPlaceholder: { justifyContent: 'center', alignItems: 'center', padding: spacing.sm, backgroundColor: colors.inset },
  fullPlaceholder: { minHeight: 160 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  screenName: { ...typography.item, fontSize: 16, letterSpacing: -0.5, color: colors.ink, flex: 1, marginEnd: spacing.sm },
  roundActions: { flexDirection: 'row', alignItems: 'center' },
  title: { ...typography.title, fontSize: 39, lineHeight: 43, letterSpacing: Platform.OS === 'android' ? 0 : -2.5, fontWeight: '800', color: colors.ink },
  note: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
}));
