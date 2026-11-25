import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, AppState, BackHandler, Keyboard, Pressable, SectionList, Share, Text, type TextInput, View } from 'react-native';
import { PageControls, useDirectory } from '@/use-directory';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { createURL } from 'expo-linking';
import { type FriendDecision, type FriendRequest, type PersonLookup, ResponseError } from '@howuliking/api-client';
import { Button, Header, IconButton, KeyboardLayout, Notice, Screen, ScrollScreen, SearchField, SectionHeading, Segments, TextField } from '@/components/ui';
import { ProfileAvatar } from '@/components/profile-avatar';
import { exitScreen } from '@/components/done-button';
import { Bulletin, GalleryBack } from '@/components/gallery-art';
import { AccountScreen } from '@/components/account-screen';
import { Dialog } from '@/components/dialog';
import { SafetyReportDialog } from '@/components/safety-report-dialog';
import { api, type Person, usernameHint, usernamePattern } from '@/api';
import { describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { isNotificationId } from '@/push-open';
import { useData, useSession } from '@/state';
import { themedStyles, spacing, typography, useColors } from '@/theme';
import { useFocusedActionScope } from '@/use-focused-action-scope';

type FriendItem = { request: FriendRequest } | { person: Person };

const views = [{ key: 'friends', label: 'Your friends' }, { key: 'requests', label: 'Requests' }] as const;

export default function Friends() {
  const { sessionAccountId } = useSession();
  const { view, requestId } = useLocalSearchParams<{ view?: string; requestId?: string }>();
  const requests = view === 'requests';
  const selectedRequest = requests && isNotificationId(requestId) ? requestId : undefined;
  const destination = selectedRequest ? `/friends?view=requests&requestId=${selectedRequest}` as const
    : requests ? '/friends?view=requests' : view === 'add' ? '/friends?view=add' : '/friends';
  return <AccountScreen title="Friends" destination={destination}
    signInMessage="Sign in to see your friends.">
    <FriendDirectory key={sessionAccountId} view={requests ? 'requests' : 'friends'}
      requestId={selectedRequest} openLookup={view === 'add'} />
  </AccountScreen>;
}

function FriendDirectory({ view, requestId, openLookup }: { view: 'friends' | 'requests'; requestId?: string; openLookup: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(openLookup);
  const [searching, setSearching] = useState(false);
  const friendsPage = useDirectory('friends', search, view === 'friends' && !adding);
  const requestsPage = useDirectory('requests', requestId ? '' : search, view === 'requests' && !adding, undefined, { requestId });
  const page = view === 'friends' ? friendsPage : requestsPage;
  const people = friendsPage.items;
  const requests = requestsPage.items;
  const { sessionId, user, demoMode } = useSession();
  const { people: demoPeople } = useData();
  const [username, setUsername] = useState('');
  const [match, setMatch] = useState<PersonLookup>();
  const [refreshing, setRefreshing] = useState(false);
  const pendingAction = useRef(false);
  const [pending, setPending] = useState<'work' | 'share'>();
  const working = pending === 'work';
  const sharing = pending === 'share';
  const [lookupError, setLookupError] = useState('');
  const usernameField = useRef<ComponentRef<typeof TextInput>>(null);
  const [relationshipError, setRelationshipError] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeFriend, setNoticeFriend] = useState<Person>();
  const [noticeError, setNoticeError] = useState('');
  const [friendDialog, setFriendDialog] = useState<{ person: Person; action: 'options' | 'block' | 'report' }>();
  const [friendError, setFriendError] = useState('');
  const [requestError, setRequestError] = useState<{ id: string; message: string }>();
  const [requestNotice, setRequestNotice] = useState('');
  const [shareError, setShareError] = useState('');
  const { capture, invalidate } = useFocusedActionScope(JSON.stringify([adding, view, requestId, openLookup]));

  useEffect(() => {
    const field = usernameField.current;
    if (!lookupError || !field) return;
    if (field.isFocused()) AccessibilityInfo.sendAccessibilityEvent(field, 'focus');
    else field.focus();
  }, [lookupError]);

  useEffect(() => { if (openLookup) setAdding(true); }, [openLookup]);

  const closeAddFriends = useCallback(() => {
    invalidate();
    Keyboard.dismiss();
    setAdding(false);
    if (openLookup) router.setParams({ view: 'friends' });
  }, [invalidate, openLookup, router]);

  useFocusEffect(useCallback(() => () => {
    setMatch(undefined);
    setUsername('');
    setLookupError('');
    setRelationshipError('');
    setShareError('');
    setFriendDialog(undefined);
    setNotice('');
    setNoticeFriend(undefined);
    setNoticeError('');
    setRequestError(undefined);
    setRequestNotice('');
  }, []));

  useFocusEffect(useCallback(() => {
    pendingAction.current = false;
    setPending(undefined);
    setRefreshing(false);
  }, [adding, view, requestId, openLookup, sessionId]));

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

  async function findPerson() {
    const value = username.trim().replace(/^@/, '');
    const current = capture();
    if (!value || pendingAction.current || !current()) return;
    setMatch(undefined);
    setRelationshipError('');
    if (!usernamePattern.test(value)) {
      setLookupError(`Use ${usernameHint}`);
      return;
    }
    setLookupError('');
    const finish = beginAction('work', current);
    if (!finish) return;
    try {
      let person: PersonLookup | undefined;
      if (demoMode) {
        const friend = demoPeople.find(p => p.username.toLowerCase() === value.toLowerCase());
        if (friend) person = { ...friend, relationship: 'FRIENDS' };
      } else {
        person = await api.lookupPerson(value, sessionId!);
      }
      if (!current()) return;
      setMatch(person);
      if (!person) setLookupError('No match. Check the exact username and try again.');
    } catch (failure) {
      const message = failure instanceof ResponseError && failure.response.status === 404
        ? 'No match. Check the exact username and try again.'
        : (await describeApiError(failure, 'Couldn’t look up this username. Try again.')).message;
      if (current()) setLookupError(message);
    } finally {
      finish();
    }
  }

  async function updateRelationship() {
    if (!match || !sessionId || demoMode) return;
    const incoming = match.relationship === 'INCOMING' && match.pendingRequestId;
    if (!incoming && match.relationship !== 'NONE') return;
    const current = capture();
    const finish = beginAction('work', current);
    if (!finish) return;
    setRelationshipError('');
    try {
      const request = incoming ? await api.decideFriendRequest(incoming, 'ACCEPT', sessionId)
        : await api.sendFriendRequest(match.id, sessionId);
      if (!current()) return;
      if (request.state === 'ACCEPTED') showAcceptedFriend(match);
      else finishLookup('requests', 'Friend request sent.', request.id);
    } catch (failure) {
      const problem = await describeApiError(failure, 'Couldn’t update the request. Try again.');
      if (!current()) return;
      if (problem.code === 'ALREADY_FRIENDS') {
        finishLookup('friends', `You and ${match.displayName} are already friends.`);
        setNoticeFriend(match);
      }
      else if (problem.code === 'REQUEST_PENDING') finishLookup('requests', 'Your request is already pending.');
      else {
        if ([401, 403, 404, 409].includes(problem.status ?? 0)) setMatch(undefined);
        setRelationshipError(problem.status === 404 ? 'Check the username and try again.' : problem.message);
      }
    } finally {
      finish();
    }
  }

  function finishLookup(next: 'friends' | 'requests', message: string, nextRequestId?: string) {
    setUsername('');
    setMatch(undefined);
    setSearch('');
    setSearching(false);
    setAdding(false);
    setNotice(message);
    setRelationshipError('');
    setNoticeFriend(undefined);
    setNoticeError('');
    setRequestError(undefined);
    setRequestNotice('');
    router.setParams({ view: next, requestId: nextRequestId });
  }

  function showAcceptedFriend(person: Person) {
    finishLookup('friends', `You and ${person.displayName} are now friends.`);
    setNoticeFriend(person);
  }

  async function viewFriend(person: Person) {
    if (!sessionId) return;
    const current = capture();
    const finish = beginAction('work', current);
    if (!finish) return;
    setNoticeError('');
    try {
      const friend = await api.lookupPerson(person.username, sessionId);
      if (!current()) return;
      if (friend.id !== person.id || friend.relationship !== 'FRIENDS') {
        setNoticeFriend(undefined);
        setNoticeError('This friend is no longer available.');
        return;
      }
      setFriendError('');
      setFriendDialog({ person: friend, action: 'options' });
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t open this friend. Try again.');
      if (!current()) return;
      if (failure.status === 404) {
        setNoticeFriend(undefined);
        setNoticeError('This friend is no longer available.');
      } else setNoticeError(failure.message);
    } finally {
      finish();
    }
  }

  async function decide(id: string, decision: FriendDecision['decision'], current: () => boolean) {
    if (!sessionId) return;
    const finish = beginAction('work', current);
    if (!finish) return;
    setRequestError(undefined);
    setRequestNotice('');
    setNotice('');
    setNoticeFriend(undefined);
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
    if (decision === 'DECLINE') {
      Alert.alert('Decline friend request?', undefined, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Decline', onPress: () => { void decide(id, 'DECLINE', current); } },
        { text: 'Decline and block', style: 'destructive', onPress: () => { void decide(id, 'DECLINE_AND_BLOCK', current); } },
      ]);
    } else void decide(id, decision, current);
  }

  function confirmRemove(person: Person) {
    const current = capture();
    if (!current() || pendingAction.current) return;
    Alert.alert('Remove this friend?', 'You can send them a new friend request later.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => { void changeFriend(person, 'remove', current); } },
    ]);
  }

  async function changeFriend(person: Person, action: 'remove' | 'block', current = capture()) {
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
      if (noticeFriend?.id === person.id) {
        setNoticeFriend(undefined);
        setNotice('');
      }
    } catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t update this friend. Try again.');
      if (!current()) return;
      if (failure.status === 404) {
        setFriendDialog(undefined);
        friendsPage.remove(person.id);
        setNotice('');
        setNoticeFriend(undefined);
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
    try {
      await page.refresh();
    } finally {
      if (current()) setRefreshing(false);
    }
  }

  function openAddFriends() {
    invalidate();
    setMatch(undefined);
    setUsername('');
    setLookupError('');
    setRelationshipError('');
    setShareError('');
    setAdding(true);
  }

  if (adding) return <ScrollScreen keyboard>
    <View style={styles.toolbar}>
      <GalleryBack onPress={closeAddFriends} />
    </View>
    <Header title="Add friends" />
    <TextField ref={usernameField} label="Exact username" value={username} error={lookupError} onChangeText={(value) => {
      setUsername(value);
      setMatch(undefined);
      setLookupError('');
      setRelationshipError('');
    }} onSubmitEditing={findPerson} submitBehavior="submit" maxLength={25} editable={!working}
      placeholder="@username" autoCapitalize="none" autoCorrect={false} />
    <Button label="Find account" onPress={findPerson} disabled={Boolean(pending) || !username.trim().replace(/^@/, '')} busy={working && !match} />
    {match ? <>
      <View style={styles.friend}><FriendRow {...match} sessionId={sessionId} /></View>
      <Text style={[styles.username, styles.lookupHandle]}>@{match.username}</Text>
      {match.relationship === 'FRIENDS' ? <Text style={styles.username}>You and {match.displayName} are already friends.</Text>
        : match.relationship === 'OUTGOING' ? <>
          <Text style={styles.username}>Friend request sent.</Text>
          <Button label="View sent request" variant="secondary" onPress={() => finishLookup('requests', '', match.pendingRequestId)} />
        </>
        : match.relationship === 'INCOMING' && match.pendingRequestId
          ? <Button label="Accept friend request" onPress={updateRelationship} busy={working} disabled={sharing} />
          : match.relationship === 'NONE' ? <Button label="Send friend request" onPress={updateRelationship} busy={working} disabled={sharing} />
          : <Button label="View requests" variant="secondary" onPress={() => finishLookup('requests', '')} />}
      <Notice message={relationshipError} />
    </> : null}
    {!match && <Notice message={relationshipError} />}
    <Button label="Share invite link" variant="ghost" busy={sharing} disabled={sharing || working} onPress={shareFriendLink} />
    <Notice message={shareError} />
  </ScrollScreen>;

  return (
    <Screen>
      <KeyboardLayout>
        <SectionList<FriendItem>
          key={requestId ?? view}
          sections={sections}
          stickySectionHeadersEnabled={false}
          keyExtractor={(item) => 'request' in item ? item.request.id : item.person.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshing={refreshing}
          onRefresh={refreshFriends}
          ListHeaderComponent={
            <>
              <View style={styles.toolbar}>
                <GalleryBack onPress={() => exitScreen(router, '/(tabs)/profile')} />
                {!requestId && (searching || page.hasMore || page.items.length > 8) && <IconButton label={searching ? 'Close search' : 'Search friends and requests'}
                  icon={searching ? 'close-outline' : 'search-outline'} onPress={() => { setSearching(!searching); setSearch(''); }} />}
              </View>
              <Bulletin title="Friends" tone="rose" art="star" />
              <Button label="Add friends" variant="secondary" onPress={openAddFriends} />
              <View style={styles.tabs}>
                <Segments options={views} value={view} onChange={(next) => {
                  if (next === view && !requestId) return;
                  invalidate();
                  setSearch('');
                  setNotice('');
                  setNoticeFriend(undefined);
                  setNoticeError('');
                  setRequestError(undefined);
                  setRequestNotice('');
                  router.setParams({ view: next, requestId: undefined });
                }} />
              </View>
              {!requestId && searching && <SearchField label={view === 'friends' ? 'Search your friends' : 'Search requests'} value={search} onChangeText={setSearch} />}
              <Notice message={notice} tone="success" action={noticeFriend ? {
                label: 'View friend', onPress: () => void viewFriend(noticeFriend),
              } : undefined} />
              <Notice message={noticeError} />
              <Notice message={requestNotice} tone="info" />
            </>
          }
          onEndReached={page.more}
          renderSectionHeader={({ section }) => section.title ? <SectionHeading title={section.title} /> : null}
          renderItem={({ item }) => 'request' in item ? (
            <FriendRequestCard request={item.request} incoming={item.request.recipient.id === user?.id}
              error={requestError?.id === item.request.id ? requestError.message : undefined}
              working={working} onDecision={(decision) => chooseDecision(item.request.id, decision)} />
          ) : (
            <Pressable style={styles.friend} disabled={!sessionId || working} accessibilityRole="button"
              accessibilityLabel={item.person.displayName} accessibilityHint="Opens friend options" onPress={() => {
                setFriendError('');
                setFriendDialog({ person: item.person, action: 'options' });
              }}>
              <FriendRow {...item.person} sessionId={sessionId} />
            </Pressable>
          )}
          ListFooterComponent={<>
            {!page.items.length && (page.loading
              ? <ActivityIndicator accessibilityLabel="Loading list" color={colors.action} />
              : !page.error && !requestId && <View style={styles.empty}>
                <Text style={styles.name}>{search.trim() ? 'No matches' : view === 'requests' ? 'No pending requests' : 'No friends yet'}</Text>
              </View>)}
            {requestId && !page.loading && !page.error && <>
              {!page.items.length && !notice && !requestNotice && <Notice tone="info" message="This friend request is no longer pending." />}
              <Button label="View all requests" variant="secondary" onPress={() => finishLookup('requests', '')} />
            </>}
            <PageControls page={page} />
          </>}
        />
      </KeyboardLayout>
      {friendDialog?.action === 'report' && <SafetyReportDialog type="ACCOUNT" target={friendDialog.person.id}
        onClose={() => setFriendDialog(undefined)} onSent={() => { setFriendDialog(undefined); setNotice('Report sent.'); }} />}
      {friendDialog && friendDialog.action !== 'report' && <Dialog
        title={friendDialog.action === 'block' ? `Block ${friendDialog.person.displayName}?` : friendDialog.person.displayName}
        onClose={() => { if (!working) setFriendDialog(undefined); }}>
        <Notice message={friendError} />
        {friendDialog.action === 'options' ? <>
          <Text style={styles.username}>@{friendDialog.person.username}</Text>
          <Button label="Remove friend" variant="danger" disabled={working} onPress={() => confirmRemove(friendDialog.person)} />
          <Button label="Block" variant="danger" disabled={working} onPress={() => {
            setFriendError('');
            setFriendDialog({ ...friendDialog, action: 'block' });
          }} />
          <Button label="Report" variant="secondary" disabled={working} onPress={() => {
            setFriendError('');
            setNotice('');
            setFriendDialog({ ...friendDialog, action: 'report' });
          }} />
        </> : <>
          <Text style={styles.username}>You’ll be removed from each other’s friends and lose access to rounds you shared.</Text>
          <Button label="Block" variant="danger" disabled={working} onPress={() => { void changeFriend(friendDialog.person, 'block'); }} />
        </>}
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

  return (
    <View style={styles.request}>
      <FriendRow {...(incoming ? request.sender : request.recipient)} showHandle />
      <Notice message={error ?? ''} />
      <View style={styles.actions}>
        {incoming ? <>
          <Button label="Accept" onPress={() => onDecision('ACCEPT')} disabled={working} />
          <Button label="Decline" variant="ghost" onPress={() => onDecision('DECLINE')} disabled={working} />
        </> : <>
          <Text style={styles.username}>Requested</Text>
          <Button label="Cancel request" variant="ghost" disabled={working} onPress={() => onDecision('CANCEL')} />
        </>}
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
  tabs: { flexDirection: 'row', marginBottom: spacing.md },
  request: { paddingVertical: spacing.md },
  friend: { minHeight: 53, borderBottomWidth: 1, borderColor: colors.line, paddingVertical: 7, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  person: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  friendCopy: { flex: 1 },
  name: { ...typography.item, color: colors.ink },
  username: { ...typography.caption, color: colors.muted },
  lookupHandle: { marginVertical: spacing.xs },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginStart: 40 + spacing.sm, marginTop: spacing.xs },
  empty: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg },
}));
