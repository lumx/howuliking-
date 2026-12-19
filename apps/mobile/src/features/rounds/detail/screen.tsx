import { useCallback, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { offlineMessage } from '@/load-feedback';
import { nativeNotificationVisits } from '@/push-open';
import { AccessibilityInfo, ScrollView, Text, View, useWindowDimensions, Share } from 'react-native';
import { Redirect, useRouter, useLocalSearchParams } from 'expo-router';
import { roundRouteId } from '@/features/rounds/round-access';
import { roundNotificationParams, roundReturnPath } from '@/auth-return';
import { demoRoundPhoto } from '@/demo-photos';
import { exitScreen } from '@/features/navigation/done-button';
import { SubmittedBallots } from '@/features/voting/submitted-ballots';
import { RatingScoreboard, RatingSummary, RoundBallot, RoundHighlight } from '@/features/voting/round-ratings';
import { AllVotesSticker } from '@/features/voting/all-votes-sticker';
import { RoundUnavailable } from '@/features/rounds/round-unavailable';
import { ActionFooter, Button, Dialog, Divider, ErrorState, LoadingState, Header, IconButton, KeyboardLayout, Notice, OptionsButton, Screen, ScreenHeader, ScreenToolbar, ScrollScreen, useFooterLayout } from '@/design-system/ui';
import { SafetyReportDialog } from '@/features/moderation/safety-report-dialog';
import { useDemoRounds, useSession, voteInDemoRound } from '@/state';
import { testIds } from '@/test-ids';
import { allVotesIn } from '@/features/voting/round-celebration';
import { useStyles } from './styles';
import { RoundPhoto } from './round-photo';
import { unknownSubmission, type RoundDetailProps } from './model';
import { useRoundDetail } from './use-round-detail';
import { RoundOptions } from './round-options';
import { InviteDialog } from './invite-dialog';
import { formatVotingDeadline } from '@/features/rounds/round-deadline';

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
  const demoRounds = useDemoRounds();
  const entry = demoRounds.find(({ round }) => round.id === id);
  if (!entry) return <RoundUnavailable fromNotification={false} />;
  return <RoundDetail id={id} accountId={accountId} returnPath={returnPath} fromNotification={false}
    demo={{ entry, vote: scores => voteInDemoRound(id, scores) }} />;
}

function LoadingRound() {
  const router = useRouter();
  return <ScrollScreen accent="round">
    <ScreenHeader banner="round" title="Round" back={{ onPress: () => exitScreen(router) }} />
    <LoadingState message="Loading round…" />
  </ScrollScreen>;
}

function RoundDetail(props: RoundDetailProps) {
  const styles = useStyles();
  const state = useRoundDetail(props);
  const { height, width, fontScale } = useWindowDimensions();
  const { id, sessionId, accountId, fromNotification, returnPath, demo } = props;
  const router = useRouter();
  const { signOut } = useSession();
  const [guideRating, setGuideRating] = useState(false);
  const {
    round, results, ownBallot, celebrate, clearCelebration, scores, selectScore, reviewing,
    showBallots, showNamedBallots, ballotsError, reloadResults, denial, inviting, inviteMessage,
    inviteAttempt, submission, submissionPending, writeRetryAt, busy, offline, error,
    actionError, setActionError, shareError, setShareError, reportSent, setReportSent, dialog, setDialog,
    list, ballotHeading, ballotOutcome, access, reviewBallot, isHost, canSeeResults, closed,
    canVote, canEditReview, denyAccess, retry, run, submit, checkSubmission, unanswered, answered,
  } = state;
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const openPhoto = useCallback(() => setDialog('photo'), [setDialog]);
  const { measureViewport, measureFooter, scrollFooter } = useFooterLayout();
  const content = useRef<ComponentRef<typeof View>>(null);
  const anchors = useRef(new Map<string, ComponentRef<typeof View>>());
  const register = useCallback((key: string, node: ComponentRef<typeof View> | null) => {
    if (node) anchors.current.set(key, node);
    else anchors.current.delete(key);
  }, []);
  const missingId = canVote && !reviewing && !submissionPending
    ? unanswered[0]?.id : undefined;
  const viewport = useRef({ top: 0, height: 0 });
  const [outside, setOutside] = useState<string>();
  const checkMissing = useCallback(() => {
    const node = missingId && anchors.current.get(missingId);
    if (!node || !content.current || !viewport.current.height) return;
    node.measureLayout(content.current, (_x, y, _width, rowHeight) => {
      if (anchors.current.get(missingId) !== node) return;
      const { top, height } = viewport.current;
      setOutside(y < top - 1 || y + rowHeight > top + height + 1 ? missingId : undefined);
    });
  }, [missingId]);
  useLayoutEffect(checkMissing, [checkMissing]);
  const reporting = dialog === 'report' || dialog === 'reportPhoto';

  if (denial && denial !== 401) return <RoundUnavailable fromNotification={fromNotification} />;

  if (!round || round.id !== id || (!demo && !access.valid)) {
    return (
      <ScrollScreen accent="round">
        <ScreenHeader banner="round" title="Round" back={{ onPress: () => exitScreen(router) }} />
        {denial === 401 ? <ErrorState message={actionError || 'Sign in again to continue.'} action={{ label: 'Sign in', disabled: busy,
          onPress: () => { void run(async () => {
            try {
              await signOut();
            } finally {
              // Sign in offers a storage retry when the saved session could not be cleared.
              router.replace({ pathname: '/(auth)/sign-in', params: { redirect: returnPath } });
            }
          }, 'Couldn’t open sign-in. Try again.'); } }} /> : error ? <ErrorState message={offline ? offlineMessage('this round') : error}
          action={{ label: 'Try again', onPress: retry }} />
          : <LoadingState message="Loading round…" />}
      </ScrollScreen>
    );
  }

  const missedVoting = !canSeeResults && closed;
  const hostName = round.host.displayName;
  const summary = results?.summary;
  const ballots = isHost && summary ? results?.ballots : undefined;
  const deadline = closed ? 'Voting ended' : round.closesAt ? `Closes ${formatVotingDeadline(round.closesAt)}` : 'No voting deadline';

  function openReport(form: 'report' | 'reportPhoto') {
    setActionError('');
    setReportSent(false);
    setDialog(form);
  }

  function shareInviteLink() {
    const url = round?.shareUrl;
    setShareError('');
    if (url) void Share.share({ message: `Vote in my how u liking? round using the account I invited.\n${url}` }).catch(() => setShareError('Couldn’t open sharing. Try again.'));
  }

  const canShareLink = isHost && !closed && Boolean(round.shareUrl);
  const demoPhoto = demo ? demoRoundPhoto(round.assetId) : undefined;
  const demoThumbnail = demo ? demoRoundPhoto(round.assetId, true) : undefined;
  const singleQuestion = round.questions.length === 1;
  const posterHeight = 700 + (round.questions.length - 1) * 80;
  const showPoster = !reviewing && round.questions.length <= 3 && fontScale <= 1.2
    && height >= posterHeight * Math.max(1, fontScale);
  // A full-width photo leaves room for the celebration sticker or large text.
  const compactResult = width / fontScale >= 350 && !(isHost && allVotesIn(summary));
  const showSubmit = reviewing || singleQuestion;
  const checkingSubmission = submission === 'pending';
  const resubmitReady = submission === 'retry';
  const ballotReadFailed = submission === 'unreadable';
  const submitLabel = checkingSubmission ? 'Check submission' : resubmitReady ? 'Submit ratings again'
    : singleQuestion ? 'Submit rating' : 'Submit ratings';
  const showInviteDialog = isHost && (!closed || Boolean(inviteAttempt)) && inviting;

  function revealMissing() {
    setGuideRating(true);
    if (!missingId) return;
    requestAnimationFrame(() => {
      const node = anchors.current.get(missingId);
      if (!node || !content.current) return;
      node.measureLayout(content.current, (_x, y) => {
        list.current?.scrollTo({ y: Math.max(0, y - 12), animated: false });
        AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
      });
    });
  }

  const footer = canVote ? (
    <View onLayout={measureFooter}>
      <ActionFooter pinned={!scrollFooter}>
        {ballotReadFailed ? <Notice message="Couldn’t check for a saved submission on this device."
          action={{ label: 'Check saved submission', onPress: retry, disabled: busy }} /> : null}
        {submissionPending ? <Notice persistent tone="info" message={resubmitReady
          ? 'You can submit the same ratings again.' : unknownSubmission} /> : null}
        {showSubmit && actionError && actionError !== unknownSubmission ? <Notice message={actionError} /> : null}
        {showSubmit ? <Text style={styles.disclosure}><Text style={styles.host}>{hostName}</Text> can see your name and {singleQuestion ? 'rating' : 'scores'}.</Text>
          : <Text style={styles.progress}>{round.questions.length - unanswered.length} of {round.questions.length} rated</Text>}
        {!showSubmit && !answered && (!missingId || outside !== missingId)
          ? <Text style={styles.ratingHelp}>Choose 0 or a star rating for each question.</Text>
          : <Button label={showSubmit ? submitLabel : answered ? 'Review ratings' : 'Go to first unrated question'} variant={!reviewing && !answered ? 'secondary' : 'primary'}
          testID={showSubmit ? testIds.ballot.submit : testIds.ballot.review}
          onPress={showSubmit ? checkingSubmission ? checkSubmission : submit : () => {
            if (!answered) { revealMissing(); return; }
            setGuideRating(false);
            reviewBallot(true);
          }}
          disabled={busy || (showSubmit && (writeRetryAt !== undefined || ballotReadFailed || (!submissionPending && !answered)))} busy={busy && showSubmit} />}
        {reviewing && !submissionPending ? <Button label="Edit ratings" testID={testIds.ballot.edit}
          variant="secondary" onPress={() => reviewBallot(false)} disabled={busy} /> : null}
      </ActionFooter>
    </View>
  ) : null;

  return (
    <Screen accent={canSeeResults ? 'results' : 'round'}>
      <KeyboardLayout>
        <View style={styles.viewport} onLayout={measureViewport}>
          <ScrollView ref={list} keyboardShouldPersistTaps="handled"
            onLayout={event => { viewport.current.height = event.nativeEvent.layout.height; checkMissing(); }}
            onContentSizeChange={checkMissing}
            onScroll={missingId ? event => { viewport.current.top = event.nativeEvent.contentOffset.y; checkMissing(); } : undefined}
            scrollEventThrottle={100}>
            <View ref={content} collapsable={false} style={styles.content}>
              <View style={!canSeeResults && styles.roundIntro}>
                <ScreenToolbar back={{ onPress: () => {
                  if (canEditReview) reviewBallot(false);
                  else exitScreen(router);
                } }} actions={demo ? undefined : <>
                  {!isHost && !canVote && <Button label="Report" accessibilityLabel="Report this round" variant="ghost"
                    disabled={busy} onPress={() => openReport('report')} />}
                  {canShareLink && <IconButton label="Share round link" icon="share-outline" onPress={shareInviteLink} />}
                  {(isHost || canVote) && <OptionsButton label="Round options" onPress={() => setDialog('menu')} disabled={busy} />}
                </>} />
                {canSeeResults && <Header banner="results" title={isHost ? 'Host results' : 'Round results'} />}
                {canShareLink && <Notice transient message={shareError} />}
                {canVote ? <View style={styles.ballotIntro}>
                  <Text ref={ballotHeading} accessible accessibilityRole="header" dynamicTypeRamp="title1" style={styles.title}>
                    {reviewing ? 'Review your ratings' : round.title}
                  </Text>
                  <View style={showPoster ? styles.posterContext : styles.ballotContext}>
                    <RoundPhoto assetId={round.assetId} sessionId={sessionId} demoPhoto={showPoster ? demoPhoto : demoThumbnail} compact={!showPoster} onOpen={openPhoto} />
                    <View style={!showPoster && styles.contextText}>
                      <Text style={styles.deadline}>
                        {reviewing ? `${round.title} · ` : ''}Hosted by <Text style={styles.host}>{hostName}</Text>
                        {showPoster ? ` · ${deadline}` : ''}
                      </Text>
                      {!reviewing && !showPoster && <Text style={styles.deadline}>{deadline}</Text>}
                    </View>
                  </View>
                </View> : missedVoting ? <Header banner="round" title="Voting ended" /> : (
                  <View style={styles.receipt}>
                    <View style={compactResult ? styles.ballotContext : styles.ballotIntro}>
                      <View style={styles.resultPhoto}>
                        <RoundPhoto assetId={round.assetId} sessionId={sessionId} compact={compactResult} demoPhoto={compactResult ? demoThumbnail : demoPhoto} onOpen={openPhoto} />
                        {isHost && allVotesIn(summary) ? <AllVotesSticker celebrate={celebrate} onPulse={clearCelebration} /> : null}
                      </View>
                      <View style={[styles.metadata, compactResult && styles.contextText]}>
                        <Text style={styles.byline}>{isHost ? 'Hosted by you' : `Hosted by ${hostName}`}</Text>
                        <Text accessibilityRole="header" dynamicTypeRamp="title1" style={styles.occasion}>{round.title}</Text>
                        <Text style={styles.deadline}>{deadline}</Text>
                      </View>
                    </View>
                    {summary ? <RatingScoreboard summary={summary} isHost={isHost} closed={closed} /> : null}
                    {isHost && summary && summary.votedCount > 0 ? (
                      <Button label="See individual ratings" variant="secondary"
                        onPress={() => showNamedBallots(true)} />
                    ) : null}
                    {isHost && summary && (closed || allVotesIn(summary))
                      ? <RoundHighlight questions={round.questions} summary={summary} /> : null}
                  </View>
                )}
              </View>
              {round.voted && !summary ? <Notice message="Your ratings are saved." tone="success" persistent /> : null}
              {error && !showBallots && !(canVote && submissionPending) ? (isHost && !summary
                ? <ErrorState message={offline ? offlineMessage('results') : 'Couldn’t load results.'}
                    action={{ label: 'Try again', onPress: reloadResults }} />
                : <Notice message={offline ? 'You’re offline. This round may be out of date.' : 'This round may be out of date.'}
                    tone="info" action={{ label: 'Try again', onPress: canSeeResults ? reloadResults : retry }} />) : null}
              {!showInviteDialog && !(canVote && showSubmit) && !missedVoting && !reporting && actionError
                ? <Notice message={actionError} /> : null}
              {reportSent ? <Notice message="Report sent." tone="success" /> : null}
              {inviteMessage ? <Notice message={inviteMessage} tone="success" /> : null}
              {missedVoting
                ? <View style={styles.ballotBody}>
                    <View style={styles.ballotContext}>
                      <RoundPhoto assetId={round.assetId} sessionId={sessionId} compact demoPhoto={demoThumbnail} onOpen={openPhoto} />
                      <View style={styles.contextText}>
                        <Text style={styles.occasion}>{round.title}</Text>
                        <Text style={styles.deadline}>Hosted by {hostName}</Text>
                      </View>
                    </View>
                    <Text style={styles.note}>This round closed before you voted.</Text>
                    <Button label="Back to Home" onPress={() => router.dismissTo('/(tabs)')} />
                  </View> : null}
              {canSeeResults && (summary || ownBallot) ? (
                <RatingSummary questions={round.questions} summary={summary}
                  ownBallot={ownBallot}
                  hostName={hostName} isHost={isHost} closed={closed} />
              ) : null}
              {canSeeResults && !summary && !error ? <LoadingState message="Loading results…" /> : null}
              {canVote ? <View style={styles.ballotBody} onLayout={() => { if (!busy && !reviewing) ballotOutcome(false); }}>
                <Divider />
                {!showSubmit && <Text style={styles.deadline}>{hostName} can see your name and scores.</Text>}
                <RoundBallot register={register} guideRating={guideRating} questions={round.questions} scores={scores} reviewing={reviewing || submissionPending} disabled={busy} onScore={selectScore} />
              </View> : null}
              {canVote ? (scrollFooter && footer) : round.voted && !isHost ? (
                <ActionFooter>
                  <Button label="Start your own round" variant="secondary" onPress={() => router.push('/new-round')} />
                </ActionFooter>
              ) : null}
            </View>
          </ScrollView>
          {!scrollFooter && footer}
        </View>
      </KeyboardLayout>
      {showBallots && isHost && <SubmittedBallots round={round} ballots={ballots} error={ballotsError || error}
        onRetry={() => showNamedBallots(true)} onClose={() => showNamedBallots(false)} />}
      {showInviteDialog && <InviteDialog state={state} id={id} accountId={accountId} sessionId={sessionId}
        friendIds={friendIds} groupIds={groupIds} setFriendIds={setFriendIds} setGroupIds={setGroupIds} />}
      {reporting && <SafetyReportDialog type={dialog === 'reportPhoto' ? 'PHOTO' : 'ROUND'} target={id} onClose={() => setDialog(undefined)}
        onUnavailable={denyAccess} onSent={() => { setDialog(undefined); setReportSent(true); }} />}
      {dialog === 'menu' && <RoundOptions state={state} accountId={accountId} sessionId={sessionId} openReport={openReport} />}
      {dialog === 'photo' && <Dialog title={round.title} closeLabel="Close photo" onClose={() => setDialog(undefined)}>
        <RoundPhoto assetId={round.assetId} sessionId={sessionId} demoPhoto={demoPhoto} />
        {!demo && !isHost && <Button label="Report this photo" variant="secondary" onPress={() => openReport('reportPhoto')} />}
      </Dialog>}
    </Screen>
  );
}
