import { maxScore } from '@/design-system/ui';
import { useRoundObservation } from './use-round-observation';
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, BackHandler, Platform, ScrollView, Text } from 'react-native';
import { type InviteAttempt } from '@/features/rounds/pending-invites';
import { useRouter, useFocusEffect } from 'expo-router';
import { RoundsApi, VotingApi, type Round, type RoundResults, type Score } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { RoundAccess } from '@/features/rounds/round-access';
import { demoRoundResults } from '@/demo-data';
import { clearPendingBallot } from '@/features/voting/pending-ballot';
import { useAudience } from '@/features/rounds/recipient-picker';
import { useSession } from '@/state';
import { useMarkActivityAfterLoad } from '@/activity-read';
import { playHaptic } from '@/haptics';
import { invitations, type Confirmation, type RoundDetailProps } from './model';

export function useRoundSession(props: RoundDetailProps) {
  const { id, sessionId, accountId, pushInvite, readNotificationId, fromNotification, returnPath, demo } = props;
  const router = useRouter();
  const { signOut } = useSession();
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
  const [showRatingErrors, setShowRatingErrors] = useState(false);
  const [showInviteError, setShowInviteError] = useState(false);
  const [showBallots, setShowBallots] = useState(false);
  const [ballotsError, setBallotsError] = useState('');
  const requestBallotsRef = useRef<(include: boolean) => void>(undefined);
  const reloadResultsRef = useRef<() => void>(undefined);
  const [unavailable, setUnavailable] = useState(false);
  const [signInRequired, setSignInRequired] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [inviteMessage, setInviteMessage] = useState('');
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const { audience, remaining, state: audienceState, issue: audienceIssue, retry: checkAudience } = useAudience({ friendIds, groupIds }, id, inviting);
  const [inviteAttempt, setInviteAttempt] = useState<InviteAttempt>();
  const ballotAttemptRef = useRef<Score[]>(undefined);
  const [submissionPending, setSubmissionPending] = useState(false);
  // Async recovery needs the most recent attempt. Render from state so Review updates immediately.
  const rememberBallot = useCallback((ratings: Score[] | undefined) => {
    ballotAttemptRef.current = ratings;
    setSubmissionPending(Boolean(ratings));
  }, []);
  const [ballotReadFailed, setBallotReadFailed] = useState(false);
  const [resubmitReady, setResubmitReady] = useState(false);
  const [writeRetryAt, setWriteRetryAt] = useState<number>();
  useEffect(() => {
    if (writeRetryAt === undefined) return;
    const timer = setTimeout(() => setWriteRetryAt(undefined), Math.max(0, writeRetryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [writeRetryAt]);
  const attemptGrant = useRef<string>(undefined);
  const busyNowRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [shareError, setShareError] = useState('');
  const [reportSent, setReportSent] = useState(false);
  const [dialog, setDialog] = useState<'menu' | 'report' | 'reportPhoto' | 'photo' | Confirmation>();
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
    rememberBallot(undefined);
    attemptGrant.current = undefined;
    setResubmitReady(false);
    setWriteRetryAt(undefined);
    void clearPendingBallot(accountId, id).catch(() => {});
  }, [accountId, id, rememberBallot]);

  const clearPrivateRound = useCallback((unavailable: boolean) => {
    setRound(undefined);
    setCelebrate(false);
    setShowBallots(false);
    setBallotsError('');
    requestBallotsRef.current = undefined;
    reloadResultsRef.current = undefined;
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
  }, [accountId, clearBallotAttempt, id, setScores]);

  const denyAccess = useCallback((status: number) => {
    currentReadRef.current?.abort();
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

  return {
    id, sessionId, accountId, pushInvite, fromNotification, returnPath, demo, router, signOut,
    setRound, setResults, setSavedBallot, round, results, ownBallot, celebrate, setCelebrate,
    clearCelebration, scores, setScores, selectScore, reviewing, setReviewing, showRatingErrors,
    setShowRatingErrors, showInviteError, setShowInviteError, showBallots, setShowBallots,
    ballotsError, setBallotsError, requestBallotsRef, reloadResultsRef, unavailable, signInRequired,
    inviting, setInviting, inviteMessage, setInviteMessage, friendIds,
    setFriendIds, groupIds, setGroupIds, audience, remaining, audienceState, audienceIssue,
    checkAudience, inviteAttempt, setInviteAttempt, ballotAttemptRef, submissionPending, rememberBallot, ballotReadFailed,
    setBallotReadFailed, resubmitReady, setResubmitReady, writeRetryAt, setWriteRetryAt,
    attemptGrant, busyNowRef, busy, setBusy, offline, setOffline, error, setError, actionError,
    setActionError, shareError, setShareError, reportSent, setReportSent, dialog, setDialog,
    list, ballotHeading, currentGrant, ballotOutcome, currentReadRef, readRetryAtRef, access,
    watchingRef, confirmVote, reviewBallot, isHost, canSeeResults, closed, canVote,
    canEditReview, clients, clearBallotAttempt, clearPrivateRound, denyAccess,
  };
}

export type RoundSession = ReturnType<typeof useRoundSession>;
