import { useCallback, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, BackHandler, Keyboard, Platform, Share, useWindowDimensions } from 'react-native';
import { useFocusEffect, useNavigation } from 'expo-router';
import { CommonActions } from 'expo-router/react-navigation';
import { createURL } from 'expo-linking';
import { type FriendDecision, type FriendRequest, type PersonLookup } from '@howuliking/api-client';
import { useDirectory } from '@/use-directory';
import { type Person } from '@/api';
import { describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { useSession } from '@/state';
import { spacing, listRowInsets } from '@/design-system/tokens';
import { useFocusedActionScope } from '@/use-focused-action-scope';
import { useMarkActivityAfterLoad } from '@/activity-read';
import { changeFriendRelationship, createFriendShareMessage, decideFriendRequest, updateFriendRelationship } from './friend-actions';

export type FriendItem = { request: FriendRequest } | { person: Person };

export const friendViews = [{ key: 'friends', label: 'Your friends' }, { key: 'requests', label: 'Requests' }] as const;

export function useFriendDirectory({ view, requestId, openLookup, readNotificationId }: {
  view: 'friends' | 'requests'; requestId?: string; openLookup: boolean; readNotificationId?: string;
}) {
  const { sessionId, user, demoMode } = useSession();
  const navigation = useNavigation();
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(openLookup);
  const [previousOpenLookup, setPreviousOpenLookup] = useState(openLookup);
  if (previousOpenLookup !== openLookup) {
    setPreviousOpenLookup(openLookup);
    if (openLookup) setAdding(true);
  }
  const [searching, setSearching] = useState(false);
  const friendsPage = useDirectory('friends', search, view === 'friends' && !adding);
  const requestsPage = useDirectory('requests', requestId ? '' : search, view === 'requests' && !adding, undefined, { requestId });
  const page = view === 'friends' ? friendsPage : requestsPage;
  useMarkActivityAfterLoad(readNotificationId, !adding && !page.loading && !page.error);
  const [recentFriendId, setRecentFriendId] = useState<string>();
  const people = useMemo(() => {
    const friends = friendsPage.items;
    if (!recentFriendId || search.trim() || friendsPage.error) return friends;
    const recent = friends.find(friend => friend.id === recentFriendId);
    return recent ? [recent, ...friends.filter(friend => friend.id !== recentFriendId)] : friends;
  }, [friendsPage.items, friendsPage.error, recentFriendId, search]);
  const requests = requestsPage.items;
  const { width, fontScale } = useWindowDimensions();
  const stackLookup = (width - 2 * (spacing.md + listRowInsets.paddingHorizontal)) / fontScale < 340;
  const [peopleSearch, setPeopleSearch] = useState('');
  const peopleQuery = peopleSearch.trim().replace(/^@/, '').trim();
  const canSearch = Array.from(peopleQuery).length >= 3;
  const matches = useDirectory('people', peopleQuery, adding && canSearch);
  const [refreshing, setRefreshing] = useState(false);
  const pendingAction = useRef(false);
  const [pending, setPending] = useState<'work' | 'share'>();
  const working = pending === 'work';
  const sharing = pending === 'share';
  const [relationshipError, setRelationshipError] = useState<{ id: string; message: string; expected?: 'FRIENDS' | 'OUTGOING' }>();
  const relationshipConfirmed = relationshipError?.expected && matches.items.some(match => match.id === relationshipError.id
    && (match.relationship === relationshipError.expected || match.relationship === 'FRIENDS'));
  const visibleRelationshipError = relationshipConfirmed ? undefined : relationshipError;
  const [notice, setNotice] = useState('');
  const [sentRequestId, setSentRequestId] = useState<string>();
  const visibleNotice = notice || (requestId && requestId === sentRequestId
    && (page.loading || requests.some(request => request.id === sentRequestId)) ? 'Friend request sent.' : '');
  const [noticeError, setNoticeError] = useState('');
  const [friendDialog, setFriendDialog] = useState<{ person: Person; action: 'options' | 'block' | 'remove' | 'report'; current: () => boolean }>();
  const [declineDialog, setDeclineDialog] = useState<{ id: string; current: () => boolean }>();
  const [friendError, setFriendError] = useState('');
  const [requestError, setRequestError] = useState<{ id: string; message: string }>();
  const [requestNotice, setRequestNotice] = useState('');
  const [shareError, setShareError] = useState('');
  const resetActions = useCallback(() => {
    pendingAction.current = false;
    setPending(undefined);
    setRefreshing(false);
    setFriendDialog(undefined);
    setDeclineDialog(undefined);
  }, []);
  const { capture, invalidate } = useFocusedActionScope(JSON.stringify([adding, view, requestId, openLookup]), resetActions);

  useFocusEffect(useCallback(() => {
    if (Platform.OS === 'ios' && visibleNotice && !adding) {
      AccessibilityInfo.announceForAccessibilityWithOptions(visibleNotice, { queue: true });
    }
  }, [visibleNotice, adding]));

  const closeAddFriends = useCallback(() => {
    invalidate();
    Keyboard.dismiss();
    setAdding(false);
    if (openLookup) navigation.dispatch(CommonActions.setParams({ view: 'friends' }));
  }, [invalidate, navigation, openLookup]);

  useFocusEffect(useCallback(() => () => {
    setPeopleSearch('');
    setRelationshipError(undefined);
    setShareError('');
    setFriendDialog(undefined);
    setNotice('');
    setRecentFriendId(undefined);
    setSentRequestId(undefined);
    setNoticeError('');
    setRequestError(undefined);
    setRequestNotice('');
  }, []));

  useFocusEffect(useCallback(() => {
    if (!adding) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeAddFriends();
      return true;
    });
    return () => subscription.remove();
  }, [adding, closeAddFriends]));

  function beginAction(kind: 'work' | 'share', current = capture()) {
    if (pendingAction.current || !current()) return;
    pendingAction.current = true;
    setPending(kind);
    return () => {
      if (!current()) return;
      pendingAction.current = false;
      setPending(undefined);
    };
  }

  async function updateRelationship(match: PersonLookup) {
    if (!sessionId || demoMode) return;
    const incoming = match.relationship === 'INCOMING' && match.pendingRequestId;
    if (!incoming && match.relationship !== 'NONE') return;
    const current = capture();
    const finish = beginAction('work', current);
    if (!finish) return;
    setRelationshipError(undefined);
    Keyboard.dismiss();
    try {
      const request = await updateFriendRelationship(match, sessionId);
      if (!current()) return;
      if (request.state === 'ACCEPTED') showAcceptedFriend(match);
      else {
        finishLookup('requests', '', request.id);
        setSentRequestId(request.id);
      }
    } catch (failure) {
      const problem = await describeApiError(failure, 'Couldn’t update the request. Try again.');
      if (!current()) return;
      if (problem.code === 'ALREADY_FRIENDS') finishLookup('friends', `Already friends with ${match.displayName}.`);
      else if (writeOutcomeUncertain(problem.status)) {
        setRelationshipError({ id: match.id, expected: incoming ? 'FRIENDS' : 'OUTGOING',
          message: 'Couldn’t confirm the request update. Check your requests before trying again.' });
        await matches.refresh();
      } else {
        const message = problem.status === 404 ? 'This account is no longer available.' : problem.message;
        setRelationshipError({ id: match.id, message });
        if ([401, 403, 404, 409].includes(problem.status ?? 0)) {
          matches.remove(match.id);
          await matches.refresh();
        }
      }
    } finally {
      finish();
    }
  }

  function finishLookup(next: 'friends' | 'requests', message: string, nextRequestId?: string) {
    Keyboard.dismiss();
    setPeopleSearch('');
    setSearch('');
    setSearching(false);
    setAdding(false);
    setNotice(message);
    setRecentFriendId(undefined);
    setSentRequestId(undefined);
    setRelationshipError(undefined);
    setNoticeError('');
    setRequestError(undefined);
    setRequestNotice('');
    navigation.dispatch(CommonActions.setParams({ view: next, requestId: nextRequestId }));
  }

  function showAcceptedFriend(person: Person) {
    finishLookup('friends', `Added ${person.displayName} to your friends.`);
    setRecentFriendId(person.id);
  }

  async function decide(id: string, decision: FriendDecision['decision'], current: () => boolean) {
    if (!sessionId) return;
    const finish = beginAction('work', current);
    if (!finish) return;
    setRequestError(undefined);
    setRequestNotice('');
    setNotice('');
    setSentRequestId(undefined);
    setNoticeError('');
    try {
      const result = await decideFriendRequest(id, decision, sessionId);
      if (!current()) return;
      requestsPage.remove(id);
      if (decision === 'ACCEPT') showAcceptedFriend(result.sender);
      else setNotice(decision === 'CANCEL' ? 'Friend request cancelled.' : decision === 'DECLINE' ? 'Friend request declined.' : 'Friend request declined and account blocked.');
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t update the request. Try again.');
      if (!current()) return;
      if (problem.status === 403 || problem.status === 404 || problem.status === 409) {
        requestsPage.remove(id);
        setRequestNotice('This friend request is no longer available.');
        await requestsPage.refresh();
      } else if (writeOutcomeUncertain(problem.status)) {
        setRequestNotice('Couldn’t confirm the request update. Check whether it’s still pending before trying again.');
        await requestsPage.refresh();
      } else {
        setRequestError({ id, message: problem.message });
      }
    } finally {
      finish();
    }
  }

  function chooseDecision(id: string, decision: 'ACCEPT' | 'DECLINE' | 'CANCEL') {
    const current = capture();
    if (!current() || pendingAction.current) return;
    if (decision === 'DECLINE') setDeclineDialog({ id, current });
    else void decide(id, decision, current);
  }

  function confirmDecline(decision: 'DECLINE' | 'DECLINE_AND_BLOCK') {
    if (!declineDialog) return;
    setDeclineDialog(undefined);
    void decide(declineDialog.id, decision, declineDialog.current);
  }

  async function changeFriend(person: Person, action: 'remove' | 'block', current: () => boolean) {
    if (!sessionId) return;
    const finish = beginAction('work', current);
    if (!finish) return;
    setFriendError('');
    try {
      await changeFriendRelationship(person, action, sessionId);
      if (!current()) return;
      setFriendDialog(undefined);
      friendsPage.remove(person.id);
      setRecentFriendId(undefined);
      setNotice('');
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t update this friend. Try again.');
      if (!current()) return;
      if (failure.status === 404) {
        setFriendDialog(undefined);
        friendsPage.remove(person.id);
        setRecentFriendId(undefined);
        setNotice('');
        setNoticeError('This friend is no longer available.');
      } else {
        setFriendError(failure.message);
      }
    } finally {
      finish();
    }
  }

  async function shareFriendLink() {
    const current = capture();
    const finish = beginAction('share', current);
    if (!finish) return;
    setShareError('');
    let interrupted = false;
    const appState = AppState.addEventListener('change', state => { if (state !== 'active') interrupted = true; });
    try {
      const message = demoMode ? createURL('/f/demo') : await createFriendShareMessage(sessionId, demoMode);
      if (message && current() && !interrupted && (AppState.currentState === null || AppState.currentState === 'active')) {
        await Share.share({ message });
      }
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t share the friend link. Try again.');
      if (current()) setShareError(failure.message);
    } finally {
      appState.remove();
      finish();
    }
  }

  const sections = useMemo(() => view === 'friends'
    ? [{ title: '', data: people.map((person) => ({ person })) }]
    : [
      { title: 'Received', data: requests.filter(r => r.recipient.id === user?.id).map(request => ({ request })) },
      { title: 'Sent', data: requests.filter(r => r.recipient.id !== user?.id).map(request => ({ request })) },
    ].filter(section => section.data.length), [view, people, requests, user?.id]);

  async function refreshFriends() {
    const current = capture();
    setRefreshing(true);
    setRecentFriendId(undefined);
    try {
      await page.refresh();
    } finally {
      if (current()) setRefreshing(false);
    }
  }

  function openAddFriends() {
    invalidate();
    setPeopleSearch(view === 'friends' ? search.trim().slice(0, 80) : '');
    setRelationshipError(undefined);
    setShareError('');
    setAdding(true);
  }

  return {
    adding, canSearch, capture, changeFriend, chooseDecision, closeAddFriends, confirmDecline, declineDialog,
    finishLookup, friendDialog, friendError, invalidate, matches, notice, noticeError, openAddFriends,
    page, people, peopleSearch, pending, refreshFriends, refreshing, relationshipError: visibleRelationshipError,
    requestError, requestNotice, requests, search, searching, sections, setDeclineDialog, setFriendDialog,
    setFriendError, setNavigationParams: (params: { view: 'friends' | 'requests'; requestId?: string }) =>
      navigation.dispatch(CommonActions.setParams(params)), setNotice, setNoticeError, setPeopleSearch,
    recentFriendId, setRecentFriendId, setRelationshipError, setRequestError, setRequestNotice, setSearch, setSearching,
    setSentRequestId, setShareError, shareError, shareFriendLink, sharing, stackLookup, updateRelationship,
    visibleNotice, view, working,
  };
}
