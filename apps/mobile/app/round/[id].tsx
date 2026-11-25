import { nativeNotificationVisits } from '@/push-open';
import { useProductAnalytics } from '@/product-analytics';
import { randomUUID as analyticsVisitId } from 'expo-crypto';
import { privateViewTiming } from '@/client-policy';
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, FlatList, Pressable, Share, Text, View, useWindowDimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { pendingInvites, type InviteAttempt } from '@/pending-invites';
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { Ionicons } from '@expo/vector-icons';
import { Redirect, useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ResponseError, RoundsApi, VotingApi, type Round, type RoundResults, type Score } from '@howuliking/api-client';
import { api, createApiConfiguration, newIdempotencyKey } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { RoundAccess } from '@/round-access';
import { AuthenticatedImage } from '@/media';
import { clearPendingBallot, readPendingBallot, savePendingBallot } from '@/pending-ballot';
import { DoneButton, exitScreen } from '@/components/done-button';
import { IndividualRating, RatingScoreboard, RatingSummary, RoundBallot } from '@/components/round-ratings';
import { ActionFooter, Button, ErrorState, Header, IconButton, KeyboardLayout, Notice, Screen, ScrollScreen } from '@/components/ui';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { RecipientPicker, useAudience } from '@/components/recipient-picker';
import { useSession } from '@/state';
import { testIds } from '@/test-ids';
import { radius, roundPhotoAspectRatio, themedStyles, spacing, typography, useColors } from '@/theme';

const invitations = pendingInvites(AsyncStorage);
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const emptyBallots: NonNullable<RoundResults['ballots']> = [];
const unknownSubmission = 'We couldn’t confirm whether your ratings were saved.';
type Confirmation = { label: string; message: string; action: () => Promise<unknown> };

export default function RoundScreen() {
  const { id, pushInvite: routeInvite } = useLocalSearchParams<{ id: string; pushInvite?: string }>();
  const pushInvite = nativeNotificationVisits.invite(routeInvite, id);
  const { user, loading, sessionId, sessionError } = useSession();
  if (loading) return <LoadingRound />;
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
  const [dialog, setDialog] = useState<'menu' | 'report' | 'photo' | Confirmation>();
  const list = useRef<FlatList<NonNullable<RoundResults['ballots']>[number]>>(null);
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
    let offline = false;

    function hideExpired() {
      pause();
      etag = undefined;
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
        const response = await clients.voting.getRoundResultsRaw({ id, ifNoneMatch: etag, includeBallots: showBallots }, { signal });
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

    async function load() {
      pause();
      if (!active || AppState.currentState !== 'active') return;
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
              list.current?.scrollToOffset({ offset: 0, animated: false });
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
        access.clear();
        clearPrivateRound(false);
      }
    });
    function updateNetwork(state: NetworkState) {
      if (!active || state.isConnected === undefined) return;
      if (offline && state.isConnected && AppState.currentState === 'active') void load();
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
      setResults(undefined);
      setDialog(undefined);
      pause();
      appState.remove();
    };
  }, [access, accountId, clearBallotAttempt, clearPrivateRound, clients, denyAccess, id, revision, sessionId, showBallots, unavailable]));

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

  if (unavailable) return (
    <ScrollScreen>
      <Header title="Round unavailable" right={<DoneButton label="Back" />} />
      <ErrorState message="You can’t open this invitation with this account."
        action={{ label: 'Go to Home', onPress: () => router.replace('/(tabs)') }} />
    </ScrollScreen>
  );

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

  const isHost = round.role === 'HOST';
  const canSeeResults = isHost || round.voted;
  const closed = round.status === 'CLOSED' || results?.status === 'CLOSED';
  const canVote = !canSeeResults && !closed && !round.declined;
  const missedVoting = !canSeeResults && closed;
  const unanswered = round.questions.filter(question => scores[question.id] === undefined).length;
  const answered = round.questions.length > 0 && unanswered === 0;
  const submissionPending = Boolean(ballotAttempt.current);
  const hostName = round.host.displayName;
  const summary = results?.summary;
  const ballots = isHost && summary ? results?.ballots : undefined;
  const deadline = closed ? 'Voting ended' : `Closes ${dateTime.format(round.closesAt)}`;

  function report(reason: string) {
    if (!sessionId) return;
    void run(async () => {
      await api.report('ROUND', id, reason, sessionId);
      setDialog(undefined);
      setReportSent(true);
    }, 'Couldn’t send your report. Try again.');
  }

  function roundOptions() {
    if (isHost) return <>
      {!closed && <>
        <Button label="Invite more friends" variant="secondary" onPress={() => {
          setDialog(undefined);
          setActionError('');
          setInviteMessage('');
          setInviting(true);
          checkAudience();
        }} />
        <Button label="End voting" variant="danger" onPress={() => setDialog({
          label: 'End voting',
          message: 'Friends who already voted can still see the results.',
          action: async () => {
            await clients.rounds.closeRound({ id });
            retry();
          },
        })} />
      </>}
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
      <Button label="Report this round" variant="secondary" onPress={() => {
        setActionError('');
        setReportSent(false);
        setDialog('report');
      }} />
    </>;
  }

  function selectScore(id: string, score: number) {
    setScores((current) => ({ ...current, [id]: score }));
  }

  function reviewBallot(next: boolean) {
    focusBallotHeading.current = true;
    setReviewing(next);
    list.current?.scrollToOffset({ offset: 0, animated: false });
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
    list.current?.scrollToOffset({ offset: 0, animated: false });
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
  const allowEdit = reviewing && !submissionPending && !busy;
  const submitLabel = checkingSubmission ? 'Check submission' : resubmitReady ? 'Submit ratings again' : 'Submit ratings';
  const inviteDialog = isHost && (!closed || inviteAttempt) && inviting ? (
    <Dialog title="Invite more friends" scroll={false} closeLabel="Done" onClose={cancelInvites}>
      {inviteAttempt ? <Text style={styles.note}>Check delivery for the original {inviteAttempt.friendIds.length === 1
        ? 'friend' : `${inviteAttempt.friendIds.length} friends`}.</Text> : <>
        <RecipientPicker friendIds={friendIds} groupIds={groupIds} setFriendIds={setFriendIds} setGroupIds={setGroupIds}
          disabled={busy} />
        {audienceIssue && <Notice message={audienceIssue} action={{ label: 'Check audience', onPress: checkAudience }} />}
        {audience ? <Text style={styles.note}>{audience.length} selected · {remaining} invitations available</Text> : null}
      </>}
      <Notice message={actionError} />
      <Button label={busy ? 'Sending…' : inviteAttempt ? 'Check delivery' : 'Send invites'}
        disabled={busy || (!inviteAttempt && !audience?.length)} onPress={sendInvites} />
    </Dialog>
  ) : null;

  return (
    <Screen>
      <KeyboardLayout>
        <FlatList
          ref={list}
          data={showBallots && ballots ? ballots : emptyBallots}
          keyExtractor={({ voter }) => voter.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <View style={styles.actions}>
                <IconButton label="Back" icon="chevron-back" onPress={() => {
                  if (canVote && allowEdit) reviewBallot(false);
                  else exitScreen(router);
                }} />
                <View style={styles.roundActions}>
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
                    {reviewing ? <Text style={styles.contextTitle}>{round.title}</Text> : null}
                    <Text style={styles.byline}>Hosted by {hostName}</Text>
                    <Text style={styles.deadline}>{deadline}</Text>
                  </View>
                </View>
              </> : missedVoting ? <Text accessibilityRole="header" dynamicTypeRamp="title1" style={styles.title}>Voting ended</Text> : (
                <View style={styles.receipt}>
                  <RoundPhoto assetId={round.assetId} sessionId={sessionId} onOpen={() => setDialog('photo')} />
                  <View style={styles.metadata}>
                    <Text style={styles.byline}>{isHost ? 'Hosted by you' : `Hosted by ${hostName}`}</Text>
                    <Text accessibilityRole="header" dynamicTypeRamp="title1" style={styles.title}>{round.title}</Text>
                    <Text style={styles.deadline}>{deadline}</Text>
                  </View>
                  {summary ? <RatingScoreboard summary={summary} isHost={isHost} /> : null}
                </View>
              )}
              {error && !(canVote && submissionPending) ? (canSeeResults && !summary
                ? <ErrorState message={offline ? 'You’re offline. Reconnect to load results.' : 'Couldn’t load results.'}
                    action={{ label: 'Try again', onPress: retry }} />
                : <Notice message={offline ? 'You’re offline. This round may be out of date.' : 'This round may be out of date.'}
                    tone="info" action={{ label: 'Try again', onPress: retry }} />) : null}
              {!inviting && !(canVote && reviewing) && !missedVoting && dialog !== 'report' && actionError
                ? <Notice message={actionError} /> : null}
              {reportSent ? <Notice message="Report sent." tone="success" /> : null}
              {inviteMessage ? <Notice message={inviteMessage} tone="success" /> : null}
              {missedVoting
                ? <ErrorState message="Voting ended before you submitted your ratings."
                    action={{ label: 'Back to Home', onPress: () => router.replace('/(tabs)') }} /> : null}
              {canSeeResults && summary ? (
                <RatingSummary questions={round.questions} summary={summary} ownBallot={results?.ownBallot}
                  hostName={hostName} isHost={isHost} closed={closed} />
              ) : null}
              {canSeeResults && !summary && !error ? <Text accessibilityLiveRegion="polite" style={styles.note}>Loading results…</Text> : null}
              {canVote ? <View onLayout={() => { if (!busy && !reviewing) ballotOutcome(false); }}>
                <RoundBallot questions={round.questions} scores={scores} reviewing={reviewing} disabled={busy} onScore={selectScore} />
                {reviewing ? <Notice message={`${hostName} can see your name and scores.`} tone="info" /> : null}
              </View> : null}
              {isHost && summary && summary.votedCount > 0 ? <Button label={showBallots ? 'Hide ballots' : 'View ballots'} variant="secondary"
                onPress={() => setShowBallots((shown) => !shown)} /> : null}
            </>
          }
          renderItem={({ item }) => <IndividualRating ballot={item} questions={round.questions} />}
          ListFooterComponent={round.voted && !isHost ? (
            <Button label="Start your own round" variant="secondary" onPress={() => router.push('/new-round')} />
          ) : undefined}
        />
        {canVote && <ActionFooter>
          {!reviewing && <Text accessibilityLiveRegion="polite" style={styles.progress}>
            {unanswered ? 'Choose a rating from 0 to 5 for each question.' : 'All questions answered'}
          </Text>}
          {reviewing && submissionPending ? <Notice tone="info" message={resubmitReady
            ? 'No saved ratings were found. You can submit the same ratings again.' : unknownSubmission} />
            : reviewing && actionError ? <Notice message={actionError} /> : null}
          <Button label={reviewing ? submitLabel : 'Review ratings'}
            testID={reviewing ? testIds.ballot.submit : testIds.ballot.review}
            onPress={reviewing ? checkingSubmission ? checkSubmission : submit : () => reviewBallot(true)}
            disabled={(!submissionPending && !answered) || busy} busy={busy && reviewing} />
          {reviewing && !submissionPending ? <Button label="Edit ratings" testID={testIds.ballot.edit}
            variant="secondary" onPress={() => reviewBallot(false)} disabled={busy} /> : null}
        </ActionFooter>}
      </KeyboardLayout>
      {inviteDialog}
      {dialog && <Dialog title={dialog === 'menu' ? 'Round options' : dialog === 'report' ? 'Report this round' : dialog === 'photo' ? round.title : dialog.label}
        closeLabel={dialog === 'photo' ? 'Close photo' : undefined} onClose={() => {
          if (dialog === 'report') {
            if (busy) return;
            setActionError('');
          }
          setDialog(undefined);
        }}>
        {dialog === 'photo' ? <RoundPhoto assetId={round.assetId} sessionId={sessionId} /> : dialog === 'menu' ? roundOptions() : dialog === 'report' ? (
          <><Notice message={actionError} /><DialogPrompt label="Tell us what happened"
            submitLabel={busy ? 'Sending…' : 'Send report'} maxLength={400} multiline disabled={busy} onSubmit={report} /></>
        ) : <>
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
    resizeMode={compact ? 'cover' : 'contain'} style={[styles.photo, onOpen ? previewStyle : { height: viewerHeight }]}
    onLoad={onOpen ? undefined : ({ nativeEvent: { source } }) => {
      if (source.width > 0 && source.height > 0) setAspectRatio(source.width / source.height);
    }}
    fallback={(status, retry) => (
      <View style={[styles.photoPlaceholder, onOpen ? previewStyle : styles.fullPlaceholder]}>
        <Ionicons accessible={false} name="image-outline" color={colors.muted} size={compact ? 20 : 24} />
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
  ballotContext: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm, marginBottom: spacing.md },
  contextText: { flex: 1, gap: spacing.xs },
  contextTitle: { ...typography.item, color: colors.ink },
  receipt: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.surface, backgroundColor: colors.paper,
    padding: spacing.md, gap: spacing.sm, marginBottom: spacing.md },
  metadata: { gap: spacing.xs },
  byline: { ...typography.caption, color: colors.muted },
  deadline: { ...typography.caption, color: colors.muted },
  progress: { ...typography.caption, color: colors.muted, textAlign: 'center' },
  preview: { aspectRatio: roundPhotoAspectRatio, width: '100%' },
  compactPreview: { width: 48, height: 48 },
  photo: { width: '100%' },
  photoFrame: { borderRadius: radius.control, overflow: 'hidden', backgroundColor: colors.inset },
  compactPhotoFrame: { borderRadius: radius.control - spacing.xs, overflow: 'hidden', backgroundColor: colors.inset },
  photoPlaceholder: { justifyContent: 'center', alignItems: 'center', padding: spacing.sm, backgroundColor: colors.inset },
  fullPlaceholder: { minHeight: 160 },
  actions: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: spacing.sm },
  roundActions: { flexDirection: 'row', alignItems: 'center' },
  title: { ...typography.title, fontWeight: '800', color: colors.ink },
  note: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
}));
