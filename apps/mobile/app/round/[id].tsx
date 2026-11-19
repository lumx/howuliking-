import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Pressable, ScrollView, Share, Text, View } from 'react-native';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ResponseError, RoundsApi, VotingApi, type Round, type RoundResults } from '@howuliking/api-client';
import { api, createApiConfiguration, newIdempotencyKey } from '@/api';
import { AuthenticatedImage } from '@/media';
import { Button, Card, Header, Screen } from '@/components/ui';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { RecipientPicker } from '@/components/recipient-picker';
import { useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

const ratings = [0, 1, 2, 3, 4, 5];
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
type Confirmation = { label: string; message: string; action: () => Promise<unknown> };

export default function RoundScreen() {
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { sessionId, user, loading } = useSession();
  const [round, setRound] = useState<Round>();
  const [results, setResults] = useState<RoundResults>();
  const [scores, setScores] = useState<Record<string, number>>({});
  const [reviewing, setReviewing] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const inviteAttempt = useRef<{ key: string; friendIds: string[]; groupIds: string[] } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
          setError('Could not refresh results.');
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
        setRound(undefined);
        setResults(undefined);
        setError(cause instanceof ResponseError && cause.response.status === 404
          ? 'This round is unavailable. Check that you’re signed in to the invited account.'
          : 'Could not load this round.');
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

  async function run(action: () => Promise<unknown>, failure: string) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      if (cause instanceof ResponseError && cause.response.status === 409) retry();
      Alert.alert(failure, 'Check the latest round status and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Screen><Text style={styles.note}>Loading round…</Text></Screen>;
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect: `/r/${id}` } }} />;
  if (!user.username) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: `/r/${id}` } }} />;

  const done = () => router.canGoBack() ? router.back() : router.replace('/(tabs)');
  if (!round || round.id !== id) {
    return <Screen>
      <Header title="Round" right={<Button label="Done" variant="ghost" onPress={done} />} />
      <Text style={styles.note}>{error || 'Loading round…'}</Text>
      {error ? <Button label="Try again" variant="secondary" onPress={retry} /> : null}
    </Screen>;
  }

  const isHost = round.role === 'HOST';
  const canSeeResults = isHost || round.voted;
  const closed = round.status === 'CLOSED' || results?.status === 'CLOSED';
  const canVote = !canSeeResults && !closed && !round.declined;
  const answered = round.questions.every((question) => scores[question.id] !== undefined);
  const summary = results?.summary;
  const aggregateVisible = isHost || summary?.average != null;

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
          done();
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

  function submit() {
    if (!round || !canVote || !answered) return;
    void run(async () => {
      const ownBallot = await clients.voting.submitBallot({
        id, ballotInput: { scores: round.questions.map(({ id: questionId }) => ({ questionId, score: scores[questionId] })) },
      });
      setRound({ ...round, voted: true });
      setResults({ role: 'VOTER', status: round.status, ownBallot, summary: ownBallot.summary });
      setReviewing(false);
      retry();
    }, 'Could not submit ratings');
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Header title={isHost ? 'Your round' : canVote ? 'Your take' : 'Round'} right={<Button label="Done" variant="ghost" onPress={done} />} />
        <AuthenticatedImage assetId={round.assetId} sessionId={sessionId} style={styles.photo} />
        <View style={styles.row}>
          <Text style={styles.title}>{round.title}</Text>
          <Button label="More" variant="ghost" onPress={() => setDialog('menu')} disabled={busy} />
        </View>
        <Text style={styles.note}>{closed ? 'Voting ended' : `Voting closes ${dateTime.format(round.closesAt)}`}</Text>
        {!isHost && <Text style={styles.note}>From {round.host.displayName}</Text>}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {isHost && round.shareUrl && !closed ? <Button label="Share invite link" variant="secondary" onPress={() => {
          if (round.shareUrl) void Share.share({ message: round.shareUrl }).catch(() => Alert.alert('Could not open sharing'));
        }} /> : null}
        {inviting && !closed ? <Card>
          <Text style={styles.heading}>Invite more friends</Text>
          {inviteAttempt.current ? <Text style={styles.note}>Retry keeps the original selection.</Text> : null}
          <RecipientPicker {...{ friendIds, groupIds, setFriendIds: selectInviteFriends, setGroupIds: selectInviteGroups }} />
          <Button label="Send invites" disabled={busy || (!friendIds.length && !groupIds.length)} onPress={() => {
            if (!sessionId) return;
            void run(async () => {
              const attempt = inviteAttempt.current ?? {
                key: newIdempotencyKey(),
                friendIds: [...friendIds],
                groupIds: [...groupIds],
              };
              inviteAttempt.current = attempt;
              setFriendIds(attempt.friendIds);
              setGroupIds(attempt.groupIds);
              await api.sendRoundInvites(id, attempt.friendIds, attempt.groupIds, sessionId, attempt.key);
              inviteAttempt.current = undefined;
              setInviting(false);
              setFriendIds([]);
              setGroupIds([]);
              retry();
            }, 'Could not send invites');
          }} />
          <Button label="Cancel" variant="ghost" onPress={() => {
            inviteAttempt.current = undefined;
            setInviting(false);
          }} />
        </Card> : null}
        {canVote ? <>
          <Text style={styles.note}>The host can see your name and scores.</Text>
          <Card>{round.questions.map((question) => (
            <View key={question.id} style={styles.question}>
              <Text style={styles.label}>{question.label}</Text>
              {reviewing ? <Text style={styles.note}>{scores[question.id]} / 5 stars</Text> :
                <View style={styles.ratingRow}>{ratings.map((score) => (
                  <Pressable key={score} accessibilityRole="button" accessibilityLabel={`${score} ${score === 1 ? 'star' : 'stars'} for ${question.label}`}
                    accessibilityState={{ selected: scores[question.id] === score }}
                    style={[styles.ratingButton, scores[question.id] === score && styles.ratingSelected]}
                    onPress={() => setScores((current) => ({ ...current, [question.id]: score }))}>
                    <Text style={[styles.ratingText, score > 0 && score <= (scores[question.id] ?? 0) && styles.filled]}>
                      {score === 0 ? '0' : '★'}
                    </Text>
                  </Pressable>
                ))}</View>}
            </View>
          ))}</Card>
          {reviewing ? <>
            <Button label={busy ? 'Submitting…' : 'Submit ratings'} onPress={submit} disabled={busy} />
            <Button label="Edit ratings" variant="ghost" onPress={() => setReviewing(false)} disabled={busy} />
          </> : <Button label="Review ratings" disabled={!answered} onPress={() => setReviewing(true)} />}
        </> : null}
        {canSeeResults && summary ? <>
          <Text style={styles.average}>{summary.average != null ? `${summary.average.toFixed(1)} / 5`
            : isHost ? 'No ratings' : 'Your rating is saved'}</Text>
          <Text style={styles.note}>{summary.votedCount} of {summary.invitedCount} invited friends voted</Text>
          <Card>
            <Text style={styles.heading}>{aggregateVisible ? (closed ? 'Final results' : 'Live results') : 'Your scores'}</Text>
            {!aggregateVisible ? <Text style={styles.note}>{closed
              ? 'Group averages are private because fewer than three friends voted.'
              : 'Group averages appear after three friends vote.'}</Text> : null}
            {round.questions.map((question) => {
              const average = summary.questions?.find((entry) => entry.questionId === question.id)?.average;
              const ownScore = results?.ownBallot?.scores.find((entry) => entry.questionId === question.id)?.score;
              return <View style={styles.result} key={question.id}>
                <Text style={[styles.label, styles.flex]}>{question.label}</Text>
                {aggregateVisible ? <Text style={styles.label}>{average?.toFixed(1) ?? '—'}</Text> : null}
                {ownScore !== undefined ? <Text style={styles.note}>You {ownScore}</Text> : null}
              </View>;
            })}
          </Card>
          {results?.ballots?.length ? <Card>
            <Text style={styles.heading}>Individual ratings</Text>
            {results.ballots.map(({ voter, scores: ballotScores }) => (
              <View key={voter.id} style={styles.question}>
                <Text style={styles.label}>{voter.displayName}</Text>
                {round.questions.map((question) => <View key={question.id} style={styles.row}>
                  <Text style={[styles.note, styles.flex]}>{question.label}</Text>
                  <Text style={styles.label}>{ballotScores.find(({ questionId }) => questionId === question.id)?.score ?? '—'}</Text>
                </View>)}
              </View>
            ))}
          </Card> : null}
        </> : null}
        {canSeeResults && !summary ? <Text style={styles.note}>{error ? 'Results are temporarily unavailable.' : 'Loading results…'}</Text> : null}
        {round.declined && !closed ? <Text style={styles.note}>You declined this invite.</Text> : null}
        {round.voted && !isHost ? <Button label="Start your own round" variant="secondary" onPress={() => router.push('/new-round')} /> : null}
      </ScrollView>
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
  content: { paddingBottom: 48 },
  photo: { width: '100%', height: 255, borderRadius: 22, backgroundColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { ...typography.title, color: colors.ink, flex: 1 },
  heading: { ...typography.heading, color: colors.ink },
  flex: { flex: 1 },
  note: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
  error: { ...typography.caption, color: colors.danger, marginVertical: spacing.xs },
  question: { paddingVertical: spacing.sm, gap: spacing.xs, borderBottomWidth: 1, borderColor: colors.line },
  label: { ...typography.body, color: colors.ink, fontWeight: '700' },
  ratingRow: { flexDirection: 'row', gap: 4 },
  ratingButton: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  ratingSelected: { backgroundColor: colors.coralSoft },
  ratingText: { fontSize: 24, color: colors.muted },
  filled: { color: colors.yellow },
  average: { ...typography.title, color: colors.ink, marginTop: spacing.md },
  result: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderColor: colors.line },
}));
