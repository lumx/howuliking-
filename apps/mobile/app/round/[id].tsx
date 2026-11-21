import { useCallback, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, FlatList, Pressable, Share, Text, View, useWindowDimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { pendingInvites, type InviteAttempt } from '@/pending-invites';
import { Ionicons } from '@expo/vector-icons';
import { Redirect, useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ResponseError, RoundsApi, VotingApi, type Round, type RoundResults, type Score } from '@howuliking/api-client';
import { api, createApiConfiguration, newIdempotencyKey } from '@/api';
import { describeApiError } from '@/api-errors';
import { AuthenticatedImage } from '@/media';
import { clearPendingBallot, readPendingBallot, savePendingBallot } from '@/pending-ballot';
import { DoneButton, exitScreen } from '@/components/done-button';
import { IndividualRating, RatingSummary, RoundBallot } from '@/components/round-ratings';
import { Button, Card, ErrorState, Header, KeyboardLayout, Notice, Screen, ScrollScreen } from '@/components/ui';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { RecipientPicker, useAudience } from '@/components/recipient-picker';
import { useSession } from '@/state';
import { themedStyles, spacing, typography, useColors } from '@/theme';

const invitations = pendingInvites(AsyncStorage);
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const emptyBallots: NonNullable<RoundResults['ballots']> = [];
type Confirmation = { label: string; message: string; action: () => Promise<unknown> };

export default function RoundScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, loading, sessionId } = useSession();
  if (loading) return <Screen />;
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect: '/r/' + id } }} />;
  if (!user.username) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/r/' + id } }} />;
  return <RoundDetail key={sessionId + ':' + id} id={id} sessionId={sessionId} accountId={user.id} />;
}

function RoundDetail({ id, sessionId, accountId }: { id: string; sessionId?: string; accountId: string }) {
  const router = useRouter();
  const styles = useStyles();
  const [round, setRound] = useState<Round>();
  const [results, setResults] = useState<RoundResults>();
  const [scores, setScores] = useState<Record<string, number>>({});
  const [reviewing, setReviewing] = useState(false);
  const [showBallots, setShowBallots] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [inviteMessage, setInviteMessage] = useState('');
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const audience = useAudience({ friendIds, groupIds });
  const [inviteAttempt, setInviteAttempt] = useState<InviteAttempt>();
  const ballotAttempt = useRef<Score[]>(undefined);
  const busyNow = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [shareError, setShareError] = useState('');
  const [reportSent, setReportSent] = useState(false);
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<'menu' | 'report' | 'photo' | Confirmation>();
  const list = useRef<FlatList<NonNullable<RoundResults['ballots']>[number]>>(null);
  const ballotOffset = useRef(0);
  const clients = useMemo(() => {
    const configuration = createApiConfiguration({ sessionId });
    return { rounds: new RoundsApi(configuration), voting: new VotingApi(configuration) };
  }, [sessionId]);

  const clearBallotAttempt = useCallback(() => {
    ballotAttempt.current = undefined;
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

  useFocusEffect(useCallback(() => {
    if (!id || !sessionId || unavailable) return;
    let request: AbortController;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let etag: string | undefined;
    let interval = 30_000;
    let active = true;

    function pause() {
      clearTimeout(timer);
      request?.abort();
    }

    async function checkResults(signal: AbortSignal) {
      let nextCheck: number | undefined;
      try {
        const response = await clients.voting.getRoundResultsRaw({ id, ifNoneMatch: etag, includeBallots: showBallots }, { signal });
        const value = await response.value();
        if (signal.aborted) return;
        etag = response.raw.headers.get('ETag') ?? undefined;
        setResults(value);
        setError('');
        if (value.status === 'OPEN') nextCheck = interval;
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof ResponseError && cause.response.status === 304) {
          setError('');
          nextCheck = interval;
        } else if (cause instanceof ResponseError && [401, 403, 404].includes(cause.response.status)) {
          clearPrivateRound(cause.response.status !== 401);
          setError('This round is no longer available.');
        } else {
          const failure = await describeApiError(cause, 'Could not refresh results.');
          if (signal.aborted) return;
          setError(failure.message);
          nextCheck = 60_000;
        }
      }
      if (nextCheck !== undefined) {
        timer = setTimeout(() => void checkResults(signal), nextCheck);
      }
    }

    async function load() {
      pause();
      if (!active || AppState.currentState === 'background') return;
      request = new AbortController();
      const { signal } = request;
      try {
        const value = await clients.rounds.getRound({ id }, { signal });
        if (signal.aborted) return;
        if (value.declined) {
          clearPrivateRound(true);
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
              setActionError('Check submission to see whether your ratings were saved.');
            }
          }
        }
        setRound(value);
        setError('');
        interval = value.role === 'HOST' ? 10_000 : 30_000;
        if (value.role === 'HOST' || value.voted) {
          void checkResults(signal);
        } else if (value.status === 'OPEN') {
          timer = setTimeout(() => void load(), interval);
        }
      } catch (cause) {
        if (signal.aborted) return;
        const failure = await describeApiError(cause, 'Could not load this round.');
        if (signal.aborted) return;
        if (failure.status !== undefined && [401, 403, 404].includes(failure.status)) {
          clearPrivateRound(failure.status !== 401);
        }
        setError(failure.message);
      }
    }

    void load();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void load();
      else pause();
    });
    return () => {
      active = false;
      pause();
      appState.remove();
    };
  }, [accountId, clearBallotAttempt, clearPrivateRound, clients, id, revision, sessionId, showBallots, unavailable]));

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
      const problem = await describeApiError(cause, failure);
      if (problem.code === 'ROUND_UNAVAILABLE' || problem.code === 'BALLOT_UNAVAILABLE' || problem.status === 401 || problem.status === 404) {
        clearPrivateRound(problem.status !== 401);
        setError(problem.message);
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
      <Header title="Round unavailable" />
      <Text style={styles.note}>Check that you’re signed in to the invited account.</Text>
      <Button label="Back to Home" onPress={() => router.replace('/(tabs)')} />
    </ScrollScreen>
  );

  if (!round || round.id !== id) {
    return (
      <ScrollScreen>
        <Header title="Round" right={<DoneButton />} />
        {error ? <ErrorState message={error} action={{ label: 'Try again', onPress: retry }} />
          : <Text style={styles.note}>Loading round…</Text>}
      </ScrollScreen>
    );
  }

  const isHost = round.role === 'HOST';
  const canSeeResults = isHost || round.voted;
  const closed = round.status === 'CLOSED' || results?.status === 'CLOSED';
  const canVote = !canSeeResults && !closed && !round.declined;
  const missedVoting = !canSeeResults && closed;
  const answered = round.questions.every((question) => scores[question.id] !== undefined);
  const summary = results?.summary;
  const ballots = isHost && summary ? results?.ballots : undefined;
  const photo = <RoundPhoto assetId={round.assetId} sessionId={sessionId} onOpen={() => setDialog('photo')} />;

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
    setReviewing(next);
    list.current?.scrollToOffset({ offset: ballotOffset.current, animated: false });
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
    if (!round || !canVote || !answered) return;
    void run(async () => {
      const previous = ballotAttempt.current;
      const ratings = previous ?? round.questions.map(({ id: questionId }) => ({ questionId, score: scores[questionId] }));
      if (!previous) {
        try {
          await savePendingBallot(accountId, id, ratings);
        } catch {
          setActionError('Couldn’t save your ratings on this device. Keep this screen open and try again.');
          return;
        }
        ballotAttempt.current = ratings;
      }
      if (previous && (await clients.rounds.getRound({ id })).voted) {
        const saved = await clients.voting.getRoundResults({ id });
        clearBallotAttempt();
        setRound({ ...round, voted: true });
        setResults(saved);
        setReviewing(false);
        list.current?.scrollToOffset({ offset: 0, animated: false });
        AccessibilityInfo.announceForAccessibility('Your ratings are saved.');
        retry();
        return;
      }
      const ownBallot = await clients.voting.submitBallot({
        id, ballotInput: { scores: ratings },
      });
      clearBallotAttempt();
      setRound({ ...round, voted: true });
      setResults({ role: 'VOTER', status: round.status, ownBallot, summary: ownBallot.summary });
      setReviewing(false);
      list.current?.scrollToOffset({ offset: 0, animated: false });
      AccessibilityInfo.announceForAccessibility('Your ratings are saved.');
      retry();
    }, 'Could not submit ratings. Try again.', ({ status, code }) => {
      if (code === 'VOTING_ENDED') {
        setRound((current) => current ? { ...current, status: 'CLOSED' } : current);
        setReviewing(false);
      }
      if (code === 'BALLOT_ALREADY_SUBMITTED' || (status !== undefined && status >= 400 && status < 500
        && ![401, 408, 429].includes(status))) {
        clearBallotAttempt();
      }
      if (ballotAttempt.current && (status === undefined || status === 408 || status >= 500)) {
        return 'Couldn’t confirm your ratings were saved. Check submission to keep going.';
      }
    });
  }

  const hostSharing = isHost && (!closed || inviteAttempt) ? <>
    {!closed && round.shareUrl ? <>
      <Notice message={shareError} />
      <Button label="Share invite link" icon="share-outline" onPress={shareInviteLink}
        variant={inviting ? 'secondary' : 'primary'} />
    </> : null}
    {inviting ? <Card>
      <Text style={styles.heading}>Invite more friends</Text>
      {inviteAttempt ? <Text style={styles.note}>Check delivery for the original {inviteAttempt.friendIds.length === 1
        ? 'friend' : `${inviteAttempt.friendIds.length} friends`}.</Text> : <>
        <RecipientPicker friendIds={friendIds} groupIds={groupIds} setFriendIds={setFriendIds} setGroupIds={setGroupIds}
          disabled={busy} />
        {audience ? <Text style={styles.note}>{audience.length} {audience.length === 1 ? 'friend' : 'friends'} selected</Text> : null}
      </>}
      <Notice message={actionError} />
      <Button label={busy ? 'Sending…' : inviteAttempt ? 'Check delivery' : 'Send invites'}
        disabled={busy || (!inviteAttempt && !audience?.length)} onPress={sendInvites} />
      {!inviteAttempt && <Button label="Cancel" variant="ghost" disabled={busy} onPress={cancelInvites} />}
    </Card> : null}
  </> : null;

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
                <DoneButton />
                <Button label="More" variant="ghost" onPress={() => setDialog('menu')} disabled={busy} />
              </View>
              <Text accessibilityRole="header" style={styles.title}>{round.title}</Text>
              <Text style={styles.note}>{isHost ? 'Private round' : `From ${round.host.displayName}`}{' · '}
                {closed ? 'Voting ended' : `Closes ${dateTime.format(round.closesAt)}`}</Text>
              {!canSeeResults ? photo : null}
              {error && !(canVote && reviewing && ballotAttempt.current && actionError) ? (canSeeResults && !summary
                ? <ErrorState message="Couldn’t load results." action={{ label: 'Retry', onPress: retry }} />
                : <Notice message="This round may be out of date." action={{ label: 'Retry', onPress: retry }} />) : null}
              {!inviting && !(canVote && reviewing) && !missedVoting && dialog !== 'report' && actionError
                ? <Notice message={actionError} /> : null}
              {reportSent ? <Notice message="Report sent." tone="success" /> : null}
              {inviteMessage ? <Notice message={inviteMessage} tone="success" /> : null}
              {missedVoting
                ? <Button label="Back" variant="secondary" onPress={() => exitScreen(router)} /> : null}
              {canSeeResults && summary ? (
                <RatingSummary questions={round.questions} summary={summary} ownBallot={results?.ownBallot}
                  isHost={isHost} closed={closed} afterParticipation={hostSharing} />
              ) : null}
              {!summary ? hostSharing : null}
              {canSeeResults && !summary && !error ? <Text style={styles.note}>Loading results…</Text> : null}
              {canSeeResults ? photo : null}
              {canVote ? <View onLayout={({ nativeEvent }) => { ballotOffset.current = nativeEvent.layout.y; }}>
                <RoundBallot questions={round.questions} scores={scores} reviewing={reviewing} busy={busy}
                  submissionPending={Boolean(ballotAttempt.current)} error={actionError}
                  onScore={selectScore} onReview={reviewBallot} onSubmit={submit} />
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
      </KeyboardLayout>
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

function RoundPhoto({ assetId, sessionId, onOpen }: { assetId: string; sessionId?: string; onOpen?: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const { height } = useWindowDimensions();
  const [viewerWidth, setViewerWidth] = useState(0);
  const [aspectRatio, setAspectRatio] = useState(0);
  const viewerHeight = Math.min(height * 0.62, viewerWidth && aspectRatio ? viewerWidth / aspectRatio : 240);
  const image = <AuthenticatedImage assetId={assetId} sessionId={sessionId}
    accessible={!onOpen}
    accessibilityLabel={onOpen ? undefined : 'Round photo'} accessibilityRole="image"
    resizeMode={onOpen ? 'cover' : 'contain'} style={[styles.photo, { height: onOpen ? 124 : viewerHeight }]}
    onLoad={onOpen ? undefined : ({ nativeEvent: { source } }) => {
      if (source.width > 0 && source.height > 0) setAspectRatio(source.width / source.height);
    }}
    fallback={(status, retry) => (
      <View style={[styles.photoPlaceholder, onOpen ? styles.previewPlaceholder : styles.fullPlaceholder]}>
        <Ionicons accessible={false} name="image-outline" color={colors.muted} size={24} />
        <Text accessibilityLiveRegion={onOpen ? 'none' : 'polite'} style={styles.note}>
          {status === 'loading' ? 'Loading photo…' : 'Photo unavailable'}
        </Text>
        {!onOpen && status === 'unavailable'
          ? <Button label="Retry photo" onPress={retry} variant="secondary" /> : null}
      </View>
    )} />;
  if (!onOpen) return <View onLayout={({ nativeEvent }) => setViewerWidth(nativeEvent.layout.width)}>{image}</View>;
  return (
    <Pressable style={styles.photoFrame} onPress={onOpen} accessibilityRole="button" accessibilityLabel="Open full-size photo">
      {image}
    </Pressable>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.sm },
  photo: { width: '100%' },
  photoFrame: { marginTop: spacing.xs, marginBottom: spacing.sm, borderRadius: 8, overflow: 'hidden', backgroundColor: colors.paper },
  photoPlaceholder: { justifyContent: 'center', alignItems: 'center', padding: spacing.sm },
  previewPlaceholder: { minHeight: 124 },
  fullPlaceholder: { minHeight: 160 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  title: { ...typography.title, color: colors.ink },
  heading: { ...typography.heading, color: colors.ink },
  note: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
}));
