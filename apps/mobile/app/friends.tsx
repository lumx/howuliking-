import { Fragment, useCallback, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, BackHandler, Keyboard, Platform, SectionList, Share, Text, View, useWindowDimensions } from 'react-native';
import { PageControls, useDirectory } from '@/use-directory';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { CommonActions } from 'expo-router/react-navigation';
import { createURL } from 'expo-linking';
import { type FriendDecision, type FriendRequest, type PersonLookup } from '@howuliking/api-client';
import { ActionFooter, Button, ButtonRow, Divider, KeyboardLayout, Notice, OptionsButton, Screen, ScreenHeader, ScrollScreen, SearchEmpty, SearchField, SearchToggleButton, SectionHeading, Segments } from '@/components/ui';
import { ProfileAvatar } from '@/components/profile-avatar';
import { exitScreen } from '@/components/done-button';
import { IconSticker } from '@/components/gallery-art';
import { AccountScreen } from '@/components/account-screen';
import { Dialog } from '@/components/dialog';
import { SafetyReportDialog } from '@/components/safety-report-dialog';
import { api, type Person } from '@/api';
import { describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { isNotificationId } from '@/push-open';
import { friendsReturnPath } from '@/auth-return';
import { useSession } from '@/state';
import { listRowInsets, themedStyles, spacing, typography, useColors } from '@/theme';
import { useFocusedActionScope } from '@/use-focused-action-scope';
import { useMarkActivityAfterLoad } from '@/activity-read';

type FriendItem = { request: FriendRequest } | { person: Person };

const views = [{ key: 'friends', label: 'Your friends' }, { key: 'requests', label: 'Requests' }] as const;

export default function Friends() {
  const { sessionAccountId } = useSession();
  const { view, requestId, readNotificationId } = useLocalSearchParams<{
    view?: string; requestId?: string; readNotificationId?: string;
  }>();
  const requests = view === 'requests';
  const selectedRequest = requests && isNotificationId(requestId) ? requestId : undefined;
  const destination = friendsReturnPath({ view: requests ? 'requests' : view === 'add' ? 'add' : undefined,
    requestId: selectedRequest, readNotificationId });
  return <AccountScreen mainBanner={view !== 'add'} banner="friends" title="Friends" destination={destination}
    signInMessage="Sign in to see your friends.">
    <FriendDirectory key={sessionAccountId} view={requests ? 'requests' : 'friends'}
      requestId={selectedRequest} openLookup={view === 'add'}
      readNotificationId={isNotificationId(readNotificationId) ? readNotificationId : undefined} />
  </AccountScreen>;
}

function FriendDirectory({ view, requestId, openLookup, readNotificationId }: {
  view: 'friends' | 'requests'; requestId?: string; openLookup: boolean; readNotificationId?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const router = useRouter();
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
  const { sessionId, user, demoMode } = useSession();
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
      const request = incoming ? await api.decideFriendRequest(incoming, 'ACCEPT', sessionId)
        : await api.sendFriendRequest(match.id, sessionId);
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
      const result = await api.decideFriendRequest(id, decision, sessionId);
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
      if (action === 'remove') await api.removeFriend(person.id, sessionId);
      else await api.blockPerson(person.id, sessionId);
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
      const message = demoMode ? createURL('/f/demo') : (await api.createFriendLink(sessionId!)).url;
      if (current() && !interrupted && (AppState.currentState === null || AppState.currentState === 'active')) {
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
    setPeopleSearch('');
    setRelationshipError(undefined);
    setShareError('');
    setAdding(true);
  }

  if (adding) return <ScrollScreen keyboard accent="friends">
    <ScreenHeader banner="friends" title="Add friends" back={{ onPress: closeAddFriends }} />
    <SearchField label="Name or username" value={peopleSearch} onChangeText={value => {
      setPeopleSearch(value);
      setRelationshipError(undefined);
    }} onSubmitEditing={Keyboard.dismiss} editable={!working} maxLength={80} />
    {!canSearch && <Text style={styles.searchHint}>Enter at least 3 characters.</Text>}
    {matches.loading && <ActivityIndicator accessibilityLabel="Searching accounts" color={colors.action} />}
    {canSearch && !matches.loading && !matches.error && !matches.items.length &&
      <SearchEmpty message="No matching accounts." onClear={() => setPeopleSearch('')} />}
    {matches.items.length > 0 && <Divider />}
    {matches.items.map((person, index) => <Fragment key={person.id}>
      {index > 0 && <Divider />}
      <View style={styles.result}>
        <View style={[styles.resultRow, stackLookup && styles.stackedResult]}>
          <View style={stackLookup ? undefined : styles.resultPerson}><FriendRow {...person} sessionId={sessionId} showHandle /></View>
          {person.relationship === 'FRIENDS' ? <Text style={styles.username}>Already friends</Text>
            : person.relationship === 'OUTGOING' ? <Button label="Request sent" variant="ghost"
              accessibilityLabel={`View request sent to ${person.displayName}`}
              onPress={() => finishLookup('requests', '', person.pendingRequestId)} disabled={Boolean(pending)} />
            : person.relationship === 'INCOMING' && !person.pendingRequestId
              ? <Button label="View requests" variant="ghost" onPress={() => finishLookup('requests', '')} disabled={Boolean(pending)} />
              : <Button label={person.relationship === 'INCOMING' ? 'Accept request' : 'Send request'} variant="secondary"
                accessibilityLabel={person.relationship === 'INCOMING' ? `Accept friend request from ${person.displayName}`
                  : `Send friend request to ${person.displayName}`}
                disabled={Boolean(pending) || matches.loading || Boolean(matches.error)} onPress={() => void updateRelationship(person)} />}
        </View>
      </View>
    </Fragment>)}
    {visibleRelationshipError && <Notice message={visibleRelationshipError.message} />}
    <PageControls page={matches} section />
    <ActionFooter>
      <Button label="Share invite link" icon="share-outline" variant="secondary" busy={sharing} disabled={sharing || working} onPress={shareFriendLink} />
      {shareError ? <Notice message={shareError} /> : null}
    </ActionFooter>
  </ScrollScreen>;

  return (
    <Screen accent="friends" mainAccent>
      <KeyboardLayout>
        <SectionList<FriendItem>
          key={requestId ?? view}
          sections={sections}
          ItemSeparatorComponent={Divider}
          stickySectionHeadersEnabled={false}
          keyExtractor={(item) => 'request' in item ? item.request.id : item.person.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshing={refreshing}
          onRefresh={refreshFriends}
          ListHeaderComponent={
            <>
              <ScreenHeader mainBanner banner="friends" title="Friends" back={{ onPress: () => exitScreen(router, '/(tabs)/profile') }}
                actions={!requestId && (searching || sections.some(section => section.data.length > 0)) && <SearchToggleButton label="Search friends and requests" open={searching}
                  onPress={() => { setSearching(!searching); setSearch(''); }} />} />
              <View style={styles.tabs}>
                <Segments useAccent={false} options={views} value={view} onChange={(next) => {
                  if (next === view && !requestId) return;
                  invalidate();
                  setSearch('');
                  setNotice('');
                  setRecentFriendId(undefined);
                  setSentRequestId(undefined);
                  setNoticeError('');
                  setRequestError(undefined);
                  setRequestNotice('');
                  navigation.dispatch(CommonActions.setParams({ view: next, requestId: undefined }));
                }} />
              </View>
              {!requestId && searching && <SearchField autoFocus label={view === 'friends' ? 'Search your friends' : 'Search requests'} value={search} onChangeText={setSearch} />}
              <View style={styles.addAction}>
                <Button label="Add friends" icon="person-add-outline" onPress={openAddFriends} />
              </View>
              {!!visibleNotice && <Text style={styles.status} accessibilityLiveRegion="polite">{visibleNotice}</Text>}
              <Notice message={noticeError} />
              <Notice message={requestNotice} tone="info" />
              <PageControls page={page} placement="header" />
            </>
          }
          onEndReached={page.more}
          renderSectionHeader={({ section }) => section.title
            ? <SectionHeading title={section.title} divided={section === sections[1]} /> : null}
          renderItem={({ item }) => 'request' in item ? (
            <FriendRequestCard request={item.request} incoming={item.request.recipient.id === user?.id}
              error={requestError?.id === item.request.id ? requestError.message : undefined}
              working={working} onDecision={(decision) => chooseDecision(item.request.id, decision)} />
          ) : (
            <View style={styles.friend}>
              <OptionsButton disabled={!sessionId || working} label={item.person.id === recentFriendId
                ? `Options for ${item.person.displayName}, @${item.person.username}` : `Options for ${item.person.displayName}`}
                onPress={() => {
                  Keyboard.dismiss();
                  setFriendError('');
                  setFriendDialog({ person: item.person, action: 'options', current: capture() });
                }}>
                <FriendRow {...item.person} sessionId={sessionId} showHandle={item.person.id === recentFriendId} />
              </OptionsButton>
            </View>
          )}
          ListFooterComponent={<>
            {!(view === 'friends' ? people.length : requests.length) && (page.loading
              ? <ActivityIndicator accessibilityLabel="Loading list" color={colors.action} />
              : !page.error && !requestId && (search.trim()
                ? <SearchEmpty message={view === 'friends' ? 'No matching friends.' : 'No matching requests.'} onClear={() => setSearch('')} />
                : <View style={styles.empty}>
                  {view === 'friends' && <IconSticker name="person-add-outline" small />}
                  <Text style={styles.name}>{view === 'requests' ? 'No pending requests' : 'No friends yet'}</Text>
                </View>))}
            {requestId && !page.loading && !page.error && <>
              {!page.items.length && !notice && !requestNotice && <Notice tone="info" message="This friend request is no longer pending." />}
              <Button label="View all requests" variant="secondary" onPress={() => finishLookup('requests', '')} />
            </>}
            <PageControls page={page} placement="footer" />
          </>}
        />
      </KeyboardLayout>
      {declineDialog && <Dialog title="Decline friend request?" onClose={() => setDeclineDialog(undefined)}>
        <Button label="Decline request" onPress={() => confirmDecline('DECLINE')} />
        <Button label="Decline and block" variant="danger" onPress={() => confirmDecline('DECLINE_AND_BLOCK')} />
      </Dialog>}
      {friendDialog?.action === 'report' && <SafetyReportDialog type="ACCOUNT" target={friendDialog.person.id}
        onClose={() => setFriendDialog(undefined)} onSent={() => { setFriendDialog(undefined); setNotice('Report sent.'); }} />}
      {friendDialog && friendDialog.action !== 'report' && <Dialog
        title={friendDialog.action === 'block' ? `Block ${friendDialog.person.displayName}?`
          : friendDialog.action === 'remove' ? `Remove ${friendDialog.person.displayName}?` : friendDialog.person.displayName}
        message={friendDialog.action === 'block' ? 'You’ll be removed from each other’s friends and lose access to rounds you shared.'
          : friendDialog.action === 'remove' ? 'You can send them a new friend request later.' : undefined}
        onClose={() => { if (!working) setFriendDialog(friendDialog.action === 'remove' ? { ...friendDialog, action: 'options' } : undefined); }}>
        <Notice message={friendError} />
        {friendDialog.action === 'options' ? <>
          <Text style={styles.username}>@{friendDialog.person.username}</Text>
          <Button label="Remove friend" variant="danger" disabled={working} onPress={() => {
            setFriendError('');
            setFriendDialog({ ...friendDialog, action: 'remove' });
          }} />
          <Button label="Block" variant="danger" disabled={working} onPress={() => {
            setFriendError('');
            setFriendDialog({ ...friendDialog, action: 'block' });
          }} />
          <Button label="Report" variant="secondary" disabled={working} onPress={() => {
            setFriendError('');
            setNotice('');
            setFriendDialog({ ...friendDialog, action: 'report' });
          }} />
        </> : <Button label={friendDialog.action === 'remove' ? 'Remove friend' : 'Block'} variant="danger" disabled={working}
          onPress={() => { void changeFriend(friendDialog.person, friendDialog.action === 'remove' ? 'remove' : 'block', friendDialog.current); }} />}
      </Dialog>}
    </Screen>
  );
}

function FriendRequestCard({ request, incoming, working, onDecision, error }: {
  request: FriendRequest;
  incoming: boolean;
  working: boolean;
  error?: string;
  onDecision: (decision: 'ACCEPT' | 'DECLINE' | 'CANCEL') => void;
}) {
  const styles = useStyles();
  const person = incoming ? request.sender : request.recipient;

  return (
    <View style={styles.request}>
      <FriendRow {...person} showHandle />
      {error ? <Notice message={error} /> : null}
      <View style={styles.requestActions}>
        {incoming ? <ButtonRow>
          <Button label="Decline" accessibilityLabel={`Decline friend request from ${person.displayName}`}
            variant="ghost" onPress={() => onDecision('DECLINE')} disabled={working} />
          <Button label="Accept" accessibilityLabel={`Accept friend request from ${person.displayName}`}
            onPress={() => onDecision('ACCEPT')} disabled={working} />
        </ButtonRow> : <View style={styles.outgoingActions}>
          <Text style={styles.username}>Requested</Text>
          <Button label="Cancel request" accessibilityLabel={`Cancel friend request to ${person.displayName}`}
            variant="ghost" disabled={working} onPress={() => onDecision('CANCEL')} />
        </View>}
      </View>
    </View>
  );
}

function FriendRow({ displayName, username, avatarId, sessionId, showHandle }:
  Pick<Person, 'displayName' | 'username' | 'avatarId'> & { sessionId?: string; showHandle?: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.person}>
      <ProfileAvatar size={38} label={displayName} assetId={avatarId} sessionId={sessionId} />
      <View style={styles.friendCopy}>
        <Text style={styles.name}>{displayName}</Text>
        {showHandle && <Text style={styles.username}>@{username}</Text>}
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.lg },
  addAction: { alignSelf: 'flex-start', marginBottom: spacing.sm },
  tabs: { flexDirection: 'row', marginBottom: spacing.sm },
  request: { ...listRowInsets, paddingVertical: spacing.md },
  friend: { ...listRowInsets, minHeight: 53, paddingVertical: 2, justifyContent: 'center' },
  person: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  friendCopy: { flex: 1, minWidth: 0 },
  name: { ...typography.item, color: colors.ink },
  username: { ...typography.caption, color: colors.muted },
  result: { ...listRowInsets, paddingVertical: spacing.sm, gap: spacing.xs },
  resultRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm },
  stackedResult: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch', gap: spacing.xs },
  resultPerson: { flex: 1, flexDirection: 'row', minWidth: 140 },
  searchHint: { ...typography.caption, color: colors.muted, marginTop: -spacing.sm, marginBottom: spacing.lg },
  status: { ...typography.caption, color: colors.ink, marginBottom: spacing.sm },
  requestActions: { marginTop: spacing.sm },
  outgoingActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginStart: 40 + spacing.sm },
  empty: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg },
}));
