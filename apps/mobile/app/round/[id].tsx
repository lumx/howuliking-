import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, AppState, FlatList, Share, Text, View } from 'react-native';
import { Redirect, useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ResponseError, RoundsApi, VotingApi, type Round, type RoundResults, type Score } from '@howuliking/api-client';
import { api, createApiConfiguration, newIdempotencyKey } from '@/api';
import { describeApiError } from '@/api-errors';
import { AuthenticatedImage } from '@/media';
import { DoneButton, exitScreen } from '@/components/done-button';
import { IndividualRating, RatingSummary, RoundBallot } from '@/components/round-ratings';
import { Button, Card, ErrorText, Header, KeyboardLayout, Screen, ScrollScreen } from '@/components/ui';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { RecipientPicker } from '@/components/recipient-picker';
import { useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const emptyBallots: NonNullable<RoundResults['ballots']> = [];
type Confirmation = { label: string; message: string; action: () => Promise<unknown> };

export default function RoundScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, loading, sessionId } = useSession();
  if (loading) return <Screen />;
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect: '/r/' + id } }} />;
  if (!user.username) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/r/' + id } }} />;
  return <RoundDetail key={sessionId + ':' + id} id={id} sessionId={sessionId} />;
}

function RoundDetail({ id, sessionId }: { id: string; sessionId?: string }) {
  const router = useRouter();
  const styles = useStyles();
  const [round, setRound] = useState<Round>();
  const [results, setResults] = useState<RoundResults>();
  const [scores, setScores] = useState<Record<string, number>>({});
  const [reviewing, setReviewing] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const inviteAttempt = useRef<{ key: string; friendIds: string[]; groupIds: string[] } | undefined>(undefined);
  const ballotAttempt = useRef<Score[]>(undefined);
  const busyNow = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<'menu' | 'report' | Confirmation>();
  const clients = useMemo(() => {
    const configuration = createApiConfiguration({ sessionId });
    return { rounds: new RoundsApi(configuration), voting: new VotingApi(configuration) };
  }, [sessionId]);

  useFocusEffect(useCallback(() => {
    if (!id || !sessionId) return;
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
        const response = await clients.voting.getRoundResultsRaw({ id, ifNoneMatch: etag }, { signal });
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
          setRound(undefined);
          setResults(undefined);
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
          setRound(undefined);
          setResults(undefined);
        }
        setError(failure.status === 404
          ? 'This round is unavailable. Check that you’re signed in to the invited account.' : failure.message);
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
  }, [clients, id, revision, sessionId]));

  function retry() {
    setRevision((value) => value + 1);
  }

  function selectInviteFriends(value: string[]) {
    if (!inviteAttempt.current) setFriendIds(value);
  }

  function selectInviteGroups(value: string[]) {
    if (!inviteAttempt.current) setGroupIds(value);
  }

  async function run(
    action: () => Promise<unknown>, failure: string,
    onFailure?: (problem: Awaited<ReturnType<typeof describeApiError>>) => void,
  ) {
    if (busyNow.current) return;
    busyNow.current = true;
    setBusy(true);
    setActionError('');
    try {
      await action();
    } catch (cause) {
      const problem = await describeApiError(cause, failure);
      onFailure?.(problem);
      if (problem.status === 409) retry();
      setActionError(problem.message);
    } finally {
      busyNow.current = false;
      setBusy(false);
    }
  }

  if (!round || round.id !== id) {
    return (
      <ScrollScreen>
        <Header title="Round" right={<DoneButton />} />
        {error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button label="Try again" variant="secondary" onPress={retry} />
          </>
        ) : <Text style={styles.note}>Loading round…</Text>}
      </ScrollScreen>
    );
  }

  const isHost = round.role === 'HOST';
  const canSeeResults = isHost || round.voted;
  const closed = round.status === 'CLOSED' || results?.status === 'CLOSED';
  const canVote = !canSeeResults && !closed && !round.declined;
  const answered = round.questions.every((question) => scores[question.id] !== undefined);
  const summary = results?.summary;
  const ballots = canSeeResults && summary ? results?.ballots : undefined;

  function report(reason: string) {
    if (!sessionId) return;
    setDialog(undefined);
    void run(async () => {
      await api.report('ROUND', id, reason, sessionId);
      Alert.alert('Report sent');
    }, 'Could not send your report');
  }

  function roundOptions() {
    if (isHost) return <>
      {!closed && <>
        <Button label="Invite more friends" variant="secondary" onPress={() => {
          setDialog(undefined);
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
          exitScreen(router);
        },
      })} />
    </>;
    return <>
      {canVote && <Button label="Decline invite" variant="danger" onPress={() => setDialog({
        label: 'Decline invite',
        message: 'This removes the round from your to-do list.',
        action: async () => {
          await clients.rounds.declineRound({ id });
          retry();
        },
      })} />}
      <Button label="Report this round" variant="secondary" onPress={() => setDialog('report')} />
    </>;
  }

  function selectScore(id: string, score: number) {
    setScores((current) => ({ ...current, [id]: score }));
  }

  function shareInviteLink() {
    const url = round?.shareUrl;
    if (url) void Share.share({ message: url }).catch(() => Alert.alert('Could not open sharing'));
  }

  function cancelInvites() {
    inviteAttempt.current = undefined;
    setInviting(false);
  }

  function sendInvites() {
    if (!sessionId) return;
    void run(async () => {
      const attempt = inviteAttempt.current ?? {
        key: newIdempotencyKey(),
        friendIds: [...friendIds],
        groupIds: [...groupIds],
      };
      inviteAttempt.current = attempt;
      await api.sendRoundInvites(id, attempt.friendIds, attempt.groupIds, sessionId, attempt.key);
      cancelInvites();
      setFriendIds([]);
      setGroupIds([]);
      retry();
    }, 'Could not send invites');
  }

  function submit() {
    if (!round || !canVote || !answered) return;
    void run(async () => {
      const previous = ballotAttempt.current;
      ballotAttempt.current = previous
        ?? round.questions.map(({ id: questionId }) => ({ questionId, score: scores[questionId] }));
      if (previous && (await clients.rounds.getRound({ id })).voted) {
        const saved = await clients.voting.getRoundResults({ id });
        ballotAttempt.current = undefined;
        setRound({ ...round, voted: true });
        setResults(saved);
        setReviewing(false);
        retry();
        return;
      }
      const ownBallot = await clients.voting.submitBallot({
        id, ballotInput: { scores: ballotAttempt.current },
      });
      ballotAttempt.current = undefined;
      setRound({ ...round, voted: true });
      setResults({ role: 'VOTER', status: round.status, ownBallot, summary: ownBallot.summary });
      setReviewing(false);
      retry();
    }, 'Could not submit ratings. Try again.', ({ status, code }) => {
      if (code === 'BALLOT_ALREADY_SUBMITTED' || (status !== undefined && status >= 400 && status < 500
        && ![401, 408, 429].includes(status))) {
        ballotAttempt.current = undefined;
      }
    });
  }

  return (
    <Screen>
      <KeyboardLayout>
        <FlatList
          data={ballots ?? emptyBallots}
          keyExtractor={({ voter }) => voter.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <Header title={isHost ? 'Your round' : canVote ? 'Your take' : 'Round'} right={<DoneButton />} />
              <AuthenticatedImage assetId={round.assetId} sessionId={sessionId} style={styles.photo}
                accessible accessibilityLabel={`Photo for ${round.title}`} accessibilityRole="image" />
              <View style={styles.row}>
                <Text style={styles.title}>{round.title}</Text>
                <Button label="More" variant="ghost" onPress={() => setDialog('menu')} disabled={busy} />
              </View>
              <Text style={styles.note}>{closed ? 'Voting ended' : `Voting closes ${dateTime.format(round.closesAt)}`}</Text>
              {!isHost && <Text style={styles.note}>From {round.host.displayName}</Text>}
              <ErrorText>{error}</ErrorText>
              {error ? <Button label="Retry loading round" variant="secondary" onPress={retry} /> : null}
              <ErrorText>{actionError}</ErrorText>
              {isHost && round.shareUrl && !closed
                ? <Button label="Share invite link" variant="secondary" onPress={shareInviteLink} />
                : null}
              {inviting && !closed ? <Card>
                <Text style={styles.heading}>Invite more friends</Text>
                {inviteAttempt.current ? <Text style={styles.note}>Retry keeps the original selection.</Text> : null}
                <RecipientPicker friendIds={friendIds} groupIds={groupIds}
                  setFriendIds={selectInviteFriends} setGroupIds={selectInviteGroups}
                  disabled={busy || Boolean(inviteAttempt.current)} />
                <Button label="Send invites" disabled={busy || (!friendIds.length && !groupIds.length)} onPress={sendInvites} />
                <Button label="Cancel" variant="ghost" disabled={busy} onPress={cancelInvites} />
              </Card> : null}
              {canVote ? (
                <RoundBallot questions={round.questions} scores={scores} reviewing={reviewing} busy={busy}
                  submissionPending={Boolean(ballotAttempt.current)}
                  onScore={selectScore} onReview={setReviewing} onSubmit={submit} />
              ) : null}
              {canSeeResults && summary ? (
                <RatingSummary questions={round.questions} summary={summary} ownBallot={results?.ownBallot}
                  isHost={isHost} closed={closed} />
              ) : null}
              {canSeeResults && !summary ? <Text style={styles.note}>{error ? 'Results are temporarily unavailable.' : 'Loading results…'}</Text> : null}
              {round.declined && !closed ? <Text style={styles.note}>You declined this invite.</Text> : null}
              {ballots?.length ? <Text accessibilityRole="header" style={styles.heading}>Individual ratings</Text> : null}
            </>
          }
          renderItem={({ item }) => <IndividualRating ballot={item} questions={round.questions} />}
          ListFooterComponent={round.voted && !isHost ? (
            <Button label="Start your own round" variant="secondary" onPress={() => router.push('/new-round')} />
          ) : undefined}
        />
      </KeyboardLayout>
      {dialog && <Dialog title={dialog === 'menu' ? 'Round options' : dialog === 'report' ? 'Report this round' : dialog.label}
        onClose={() => setDialog(undefined)}>
        {dialog === 'menu' ? roundOptions() : dialog === 'report' ? (
          <DialogPrompt label="Tell us what happened" submitLabel="Send report" maxLength={400} multiline onSubmit={report} />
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

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.lg },
  photo: { width: '100%', height: 255, borderRadius: 22, backgroundColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { ...typography.title, color: colors.ink, flex: 1 },
  heading: { ...typography.heading, color: colors.ink },
  note: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
}));
