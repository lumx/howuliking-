import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Keyboard, SectionList, Share, Text, View } from 'react-native';
import { PageControls, useDirectory } from '@/use-directory';
import { Redirect, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { createURL } from 'expo-linking';
import { type FriendDecision, type FriendRequest, type PersonLookup, ResponseError } from '@howuliking/api-client';
import { Button, Divider, Header, IconButton, KeyboardLayout, Notice, Screen, SearchField, SectionHeading, Segments, TextField } from '@/components/ui';
import { ProfileAvatar } from '@/components/profile-avatar';
import { DoneButton } from '@/components/done-button';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { api, type Person, usernameHint, usernamePattern } from '@/api';
import { describeApiError } from '@/api-errors';
import { useData, useSession } from '@/state';
import { themedStyles, spacing, typography, useColors } from '@/theme';

type FriendItem = { request: FriendRequest } | { person: Person };

const views = [{ key: 'friends', label: 'Your friends' }, { key: 'requests', label: 'Requests' }] as const;

export default function Friends() {
  const { user, loading } = useSession();
  const { view } = useLocalSearchParams<{ view?: string }>();
  if (loading) return <Screen />;
  if (!user?.username) return <Redirect href={{ pathname: '/(auth)/profile-setup',
    params: { redirect: view === 'requests' ? '/friends?view=requests' : '/friends' } }} />;
  return <FriendDirectory key={user.id} view={view === 'requests' ? 'requests' : 'friends'} />;
}

function FriendDirectory({ view }: { view: 'friends' | 'requests' }) {
  const styles = useStyles();
  const colors = useColors();
  const router = useRouter();
  const navigation = useNavigation();
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const friendsPage = useDirectory('friends', search, view === 'friends');
  const requestsPage = useDirectory('requests', search, view === 'requests');
  const page = view === 'friends' ? friendsPage : requestsPage;
  const people = friendsPage.items;
  const requests = requestsPage.items;
  const { sessionId, user, demoMode } = useSession();
  const { people: demoPeople } = useData();
  const [username, setUsername] = useState('');
  const [match, setMatch] = useState<PersonLookup>();
  const [refreshing, setRefreshing] = useState(false);
  const [working, setWorking] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [friendDialog, setFriendDialog] = useState<{ person: Person; action: 'options' | 'block' | 'report' }>();
  const [friendError, setFriendError] = useState('');
  const [requestError, setRequestError] = useState<{ id: string; message: string }>();
  const [shareError, setShareError] = useState('');
  const [sharing, setSharing] = useState(false);

  useFocusEffect(useCallback(() => () => {
    setAdding(false);
    setFriendDialog(undefined);
  }, []));

  async function findPerson() {
    const value = username.trim().replace(/^@/, '');
    if (!value || working || (!demoMode && !sessionId)) return;
    Keyboard.dismiss();
    setMatch(undefined);
    if (!usernamePattern.test(value)) {
      setActionError(`Use ${usernameHint}`);
      return;
    }
    setActionError('');
    setWorking(true);
    try {
      let person: PersonLookup | undefined;
      if (demoMode) {
        const friend = demoPeople.find(p => p.username.toLowerCase() === value.toLowerCase());
        if (friend) person = { ...friend, relationship: 'FRIENDS' };
      } else {
        person = await api.lookupPerson(value, sessionId!);
      }
      setMatch(person);
      if (!person) setActionError('No match. Check the exact username and try again.');
    } catch (failure) {
      setActionError(failure instanceof ResponseError && failure.response.status === 404
        ? 'No match. Check the exact username and try again.'
        : (await describeApiError(failure, 'Couldn’t look up this username. Try again.')).message);
    } finally {
      setWorking(false);
    }
  }

  async function updateRelationship() {
    if (!match || working || !sessionId || demoMode) return;
    const incoming = match.relationship === 'INCOMING' && match.pendingRequestId;
    if (!incoming && match.relationship !== 'NONE') return;
    setActionError('');
    setWorking(true);
    try {
      const request = incoming ? await api.decideFriendRequest(incoming, 'ACCEPT', sessionId)
        : await api.sendFriendRequest(match.id, sessionId);
      if (request.state === 'ACCEPTED') finishLookup('friends', `You and ${match.displayName} are now friends.`);
      else finishLookup('requests', 'Friend request sent.');
    } catch (failure) {
      const problem = await describeApiError(failure, 'Couldn’t update the request. Try again.');
      if (problem.code === 'ALREADY_FRIENDS') finishLookup('friends', `You and ${match.displayName} are already friends.`);
      else if (problem.code === 'REQUEST_PENDING') finishLookup('requests', 'Your request is already pending.');
      else {
        if ([401, 403, 404, 409].includes(problem.status ?? 0)) setMatch(undefined);
        setActionError(problem.status === 404 ? 'Check the username and try again.' : problem.message);
      }
    } finally {
      setWorking(false);
    }
  }

  function finishLookup(next: 'friends' | 'requests', message: string) {
    setUsername('');
    setMatch(undefined);
    setSearch('');
    setAdding(false);
    setNotice(message);
    if (navigation.isFocused()) router.setParams({ view: next });
    if (view === next && !search) void page.refresh();
  }

  async function decide(id: string, decision: FriendDecision['decision']) {
    if (!sessionId || working) return;
    setRequestError(undefined);
    setWorking(true);
    try {
      await api.decideFriendRequest(id, decision, sessionId);
      requestsPage.remove(id);
      await friendsPage.refresh();
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t update the request. Try again.');
      setRequestError({ id, message: problem.message });
      if (problem.status === 404 || problem.status === 409) await requestsPage.refresh();
    } finally {
      setWorking(false);
    }
  }

  async function changeFriend(person: Person, action: 'remove' | 'block') {
    if (!sessionId || working) return;
    setFriendError('');
    setWorking(true);
    try {
      if (action === 'remove') await api.removeFriend(person.id, sessionId);
      else await api.blockPerson(person.id, sessionId);
      setFriendDialog(undefined);
      friendsPage.remove(person.id);
    } catch (cause) {
      setFriendError((await describeApiError(cause, 'Couldn’t update this friend. Try again.')).message);
    } finally {
      setWorking(false);
    }
  }

  async function reportFriend(person: Person, reason: string) {
    if (!sessionId || working) return;
    setFriendError('');
    setNotice('');
    setWorking(true);
    try {
      await api.report('ACCOUNT', person.id, reason, sessionId);
      setFriendDialog(undefined);
      setNotice('Report sent.');
    } catch (cause) {
      setFriendError((await describeApiError(cause, 'Couldn’t send the report. Try again.')).message);
    } finally {
      setWorking(false);
    }
  }

  async function shareFriendLink() {
    if (sharing) return;
    setShareError('');
    setSharing(true);
    try {
      if (demoMode) await Share.share({ message: createURL('/f/demo') });
      else if (sessionId) await Share.share({ message: (await api.createFriendLink(sessionId)).url });
    } catch (cause) {
      setShareError((await describeApiError(cause, 'Couldn’t share the friend link. Try again.')).message);
    } finally {
      setSharing(false);
    }
  }

  const sections = useMemo(() => view === 'friends'
    ? [{ title: '', data: people.map((person) => ({ person })) }]
    : [
      { title: 'Received', data: requests.filter(r => r.recipient.id === user?.id).map(request => ({ request })) },
      { title: 'Sent', data: requests.filter(r => r.recipient.id !== user?.id).map(request => ({ request })) },
    ].filter(section => section.data.length), [view, people, requests, user?.id]);

  async function refreshFriends() {
    setRefreshing(true);
    try {
      await page.refresh();
    } finally {
      setRefreshing(false);
    }
  }

  function openAddFriends() {
    setMatch(undefined);
    setUsername('');
    setActionError('');
    setShareError('');
    setAdding(true);
  }

  return (
    <Screen>
      <KeyboardLayout>
        <SectionList<FriendItem>
          sections={sections}
          stickySectionHeadersEnabled={false}
          keyExtractor={(item) => 'request' in item ? item.request.id : item.person.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshing={refreshing}
          onRefresh={refreshFriends}
          ListHeaderComponent={
            <>
              <Header title="Friends" right={<View style={styles.tools}>
                <IconButton label="Add friends" icon="person-add-outline" accent onPress={openAddFriends} />
                <DoneButton />
              </View>} />
              <View style={styles.tabs}>
                <Segments options={views} value={view} onChange={(next) => {
                  setSearch('');
                  setNotice('');
                  router.setParams({ view: next });
                }} />
              </View>
              <SearchField label={view === 'friends' ? 'Search your friends' : 'Search requests'} value={search} onChangeText={setSearch} />
              <Notice message={notice} tone="success" />
            </>
          }
          onEndReached={page.more}
          ItemSeparatorComponent={Divider}
          renderSectionHeader={({ section }) => section.title ? <SectionHeading title={section.title} /> : null}
          renderItem={({ item }) => 'request' in item ? (
            <FriendRequestCard request={item.request} incoming={item.request.recipient.id === user?.id}
              error={requestError?.id === item.request.id ? requestError.message : undefined}
              working={working} onDecision={(decision) => { void decide(item.request.id, decision); }} />
          ) : (
            <View style={styles.friend}>
              <FriendRow {...item.person} sessionId={sessionId} />
              {sessionId ? <IconButton icon="ellipsis-horizontal" disabled={working}
                label={`Options for ${item.person.displayName}`} onPress={() => {
                  setFriendError('');
                  setFriendDialog({ person: item.person, action: 'options' });
                }} /> : null}
            </View>
          )}
          ListFooterComponent={<>
            {!page.items.length && (page.loading
              ? <ActivityIndicator accessibilityLabel="Loading list" color={colors.action} />
              : !page.error && <View style={styles.empty}>
                <Text style={styles.name}>{search.trim() ? 'No matches' : view === 'requests' ? 'No pending requests' : 'No friends yet'}</Text>
                {!search.trim() && view === 'friends' && <Button label="Add friends" variant="secondary" onPress={openAddFriends} />}
              </View>)}
            <PageControls page={page} />
          </>}
        />
      </KeyboardLayout>
      {adding && <Dialog title="Add friends" closeLabel="Done" onClose={() => { if (!working && !sharing) setAdding(false); }}>
        <TextField label="Friend’s exact username" value={username} onChangeText={(value) => {
          setUsername(value);
          setMatch(undefined);
          setActionError('');
        }} onSubmitEditing={findPerson} maxLength={25} editable={!working}
          placeholder="@username" autoCapitalize="none" autoCorrect={false} />
        {match ? <>
          <View style={styles.friend}><FriendRow {...match} sessionId={sessionId} /></View>
          {match.relationship === 'FRIENDS' ? <Text style={styles.username}>You and {match.displayName} are already friends.</Text>
            : match.relationship === 'OUTGOING' ? <Text style={styles.username}>Friend request sent.</Text>
            : match.relationship === 'INCOMING' && match.pendingRequestId
              ? <Button label="Accept friend request" onPress={updateRelationship} busy={working} />
              : match.relationship === 'NONE' ? <Button label="Send friend request" onPress={updateRelationship} busy={working} />
              : <Button label="View requests" variant="secondary" onPress={() => finishLookup('requests', '')} />}
        </> : <Button label="Find person" onPress={findPerson} disabled={working || !username.trim().replace(/^@/, '')} busy={working} />}
        <Notice message={actionError} />
        <View style={styles.invite}>
          <Text style={styles.name}>Invite by link</Text>
          <Text style={styles.username}>Choose a contact or app in your phone’s share sheet.</Text>
          <Button label="Share invite link" icon="share-outline" variant="secondary" busy={sharing} onPress={shareFriendLink} />
          <Notice message={shareError} />
        </View>
      </Dialog>}
      {friendDialog && <Dialog
        title={friendDialog.action === 'report' ? 'Report this account'
          : friendDialog.action === 'block' ? `Block ${friendDialog.person.displayName}?` : friendDialog.person.displayName}
        onClose={() => { if (!working) setFriendDialog(undefined); }}>
        <Notice message={friendError} />
        {friendDialog.action === 'options' ? <>
          <Text style={styles.username}>@{friendDialog.person.username}</Text>
          <Button label="Remove friend" variant="danger" disabled={working} onPress={() => Alert.alert('Remove this friend?',
            'You can send them a new friend request later.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Remove', style: 'destructive', onPress: () => { void changeFriend(friendDialog.person, 'remove'); } },
            ])} />
          <Button label="Block" variant="danger" disabled={working} onPress={() => {
            setFriendError('');
            setFriendDialog({ ...friendDialog, action: 'block' });
          }} />
          <Button label="Report" variant="secondary" disabled={working} onPress={() => {
            setFriendError('');
            setFriendDialog({ ...friendDialog, action: 'report' });
          }} />
        </> : friendDialog.action === 'block' ? <>
          <Text style={styles.username}>You’ll be removed from each other’s friends and lose access to rounds you shared.</Text>
          <Button label="Block" variant="danger" disabled={working} onPress={() => { void changeFriend(friendDialog.person, 'block'); }} />
        </> : <DialogPrompt label="Tell us what happened" submitLabel="Send report" maxLength={400} multiline
          disabled={working} onSubmit={(reason) => { void reportFriend(friendDialog.person, reason); }} />}
      </Dialog>}
    </Screen>
  );
}

function FriendRequestCard({ request, incoming, working, onDecision, error }: {
  request: FriendRequest;
  incoming: boolean;
  working: boolean;
  error?: string;
  onDecision: (decision: FriendDecision['decision']) => void;
}) {
  const styles = useStyles();

  function decline() {
    Alert.alert('Decline friend request?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Decline', onPress: () => onDecision('DECLINE') },
      { text: 'Decline and block', style: 'destructive', onPress: () => onDecision('DECLINE_AND_BLOCK') },
    ]);
  }

  return (
    <View style={styles.request}>
      <FriendRow {...(incoming ? request.sender : request.recipient)} />
      <Notice message={error ?? ''} />
      <View style={styles.actions}>
        {incoming ? <>
          <Button label="Accept" onPress={() => onDecision('ACCEPT')} disabled={working} />
          <Button label="Decline" variant="ghost" onPress={decline} disabled={working} />
        </> : <>
          <Text style={styles.username}>Requested</Text>
          <Button label="Cancel request" variant="ghost" disabled={working} onPress={() => onDecision('CANCEL')} />
        </>}
      </View>
    </View>
  );
}

function FriendRow({ displayName, username, avatarId, sessionId }:
  Pick<Person, 'displayName' | 'username' | 'avatarId'> & { sessionId?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.person}>
      <ProfileAvatar label={displayName} assetId={avatarId} sessionId={sessionId} />
      <View style={styles.friendCopy}>
        <Text style={styles.name}>{displayName}</Text>
        <Text style={styles.username}>@{username}</Text>
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.lg },
  tabs: { flexDirection: 'row', marginBottom: spacing.md },
  request: { paddingVertical: spacing.md },
  invite: { gap: spacing.xs, marginTop: spacing.lg },
  friend: { paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  person: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  friendCopy: { flex: 1 },
  name: { ...typography.item, color: colors.ink },
  username: { ...typography.caption, color: colors.muted },
  tools: { flexDirection: 'row', alignItems: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginStart: 40 + spacing.sm, marginTop: spacing.xs },
  empty: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg },
}));
