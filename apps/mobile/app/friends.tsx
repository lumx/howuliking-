import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, SectionList, Share, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { createURL } from 'expo-linking';
import { type FriendDecision, type FriendRequest, ResponseError } from '@howuliking/api-client';
import { Button, Card, Header, KeyboardLayout, Notice, Screen, TextField } from '@/components/ui';
import { ProfileAvatar } from '@/components/profile-avatar';
import { DoneButton } from '@/components/done-button';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { api, type Person } from '@/api';
import { describeApiError } from '@/api-errors';
import { useData, useSession } from '@/state';
import { themedStyles, spacing, typography, useColors } from '@/theme';

type FriendItem = { request: FriendRequest } | { person: Person };

export default function Friends() {
  const styles = useStyles();
  const colors = useColors();
  const { people, listStatus, refresh } = useData();
  const { sessionId, user, demoMode } = useSession();
  const [username, setUsername] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [working, setWorking] = useState(false);
  const [requests, setRequests] = useState<FriendRequest[]>([]);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [friendDialog, setFriendDialog] = useState<{ person: Person; action: 'options' | 'block' | 'report' }>();
  const [friendError, setFriendError] = useState('');
  const [requestError, setRequestError] = useState<{ id: string; message: string }>();
  const [shareError, setShareError] = useState('');
  const [sharing, setSharing] = useState(false);

  const reloadRequests = useCallback(async (signal?: AbortSignal) => {
    if (!sessionId) return;
    try {
      const items = await api.friendRequests(sessionId, signal);
      if (!signal?.aborted) {
        setRequests(items.filter((item) => item.state === 'PENDING'));
        setError('');
      }
    } catch (cause) {
      if (!signal?.aborted) {
        if (cause instanceof ResponseError && [401, 403, 404].includes(cause.response.status)) setRequests([]);
        setError('Couldn’t load friend requests.');
      }
    }
  }, [sessionId]);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    void reloadRequests(controller.signal);
    void refresh('friends');
    return () => controller.abort();
  }, [refresh, reloadRequests]));

  async function add() {
    const value = username.trim();
    if (!value || working) return;
    setActionError('');
    setNotice('');
    if (demoMode) {
      setNotice('Friend request sent.');
      setUsername('');
      return;
    }
    if (!sessionId) return;
    setWorking(true);
    try {
      const match = await api.lookupPerson(value, sessionId);
      await api.sendFriendRequest(match.id, sessionId);
      setUsername('');
      setNotice('Friend request sent.');
      await reloadRequests();
    } catch (failure) {
      const status = failure instanceof ResponseError ? failure.response.status : undefined;
      setActionError(status === 404 ? 'Check the username and try again.'
        : status === 409 ? 'You are already friends or have a pending request.'
        : (await describeApiError(failure, 'Couldn’t send the request. Try again.')).message);
    } finally {
      setWorking(false);
    }
  }

  async function decide(id: string, decision: FriendDecision['decision']) {
    if (!sessionId || working) return;
    setRequestError(undefined);
    setWorking(true);
    try {
      await api.decideFriendRequest(id, decision, sessionId);
      setRequests((current) => current.filter((request) => request.id !== id));
      await refresh();
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t update the request. Try again.');
      setRequestError({ id, message: problem.message });
      if (problem.status === 404 || problem.status === 409) await reloadRequests();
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
      await refresh('friends');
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

  const sections = useMemo(() => [
    { title: 'Requests', data: requests.map((request) => ({ request })) },
    { title: 'Your friends', data: people.map((person) => ({ person })) },
  ].filter(({ data }) => data.length), [people, requests]);

  async function refreshFriends() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([refresh(), reloadRequests()]);
    } finally {
      setRefreshing(false);
    }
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
              <Header title="Friends" right={<DoneButton />} />
              <TextField label="Find by username" value={username} onChangeText={(value) => {
                setUsername(value);
                setActionError('');
              }} onSubmitEditing={add}
                placeholder="@username" autoCapitalize="none" autoCorrect={false} />
              <Button label="Send friend request" onPress={add} disabled={working || !username.trim()} />
              <Notice message={actionError} />
              <Notice message={notice} tone="success" />
              {error ? <Notice message={error} action={{ label: 'Retry', onPress: () => { void reloadRequests(); } }} /> : null}
              {listStatus.friends === 'error' ? <Notice
                message={people.length ? 'Your friends may be out of date.' : 'Couldn’t load your friends.'}
                action={{ label: 'Retry friends', onPress: () => { void refresh('friends'); } }} /> : null}
            </>
          }
          renderSectionHeader={({ section }) => <Text accessibilityRole="header" style={styles.section}>{section.title}</Text>}
          renderItem={({ item }) => 'request' in item ? (
            <FriendRequestCard request={item.request} incoming={item.request.recipient.id === user?.id}
              error={requestError?.id === item.request.id ? requestError.message : undefined}
              working={working} onDecision={(decision) => { void decide(item.request.id, decision); }} />
          ) : (
            <Card style={styles.friend}>
              <FriendRow {...item.person} sessionId={sessionId} />
              {sessionId ? <Button label="Options" variant="ghost" disabled={working}
                accessibilityLabel={`Options for ${item.person.displayName}`} onPress={() => {
                  setFriendError('');
                  setFriendDialog({ person: item.person, action: 'options' });
                }} /> : null}
            </Card>
          )}
          ListEmptyComponent={listStatus.friends === 'loading'
            ? <ActivityIndicator accessibilityLabel="Loading friends" color={colors.action} />
            : listStatus.friends === 'ready' && !error ? <Text style={styles.empty}>Add friends by username or share your friend link.</Text> : undefined}
          ListFooterComponent={<>
            <Notice message={shareError} />
            <Button label={sharing ? 'Opening sharing…' : 'Share friend link'} icon="link-outline"
              variant="secondary" disabled={sharing} onPress={shareFriendLink} />
          </>}
        />
      </KeyboardLayout>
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
    <Card>
      <FriendRow {...(incoming ? request.sender : request.recipient)} />
      <Notice message={error ?? ''} />
      <View style={styles.actions}>
        {incoming ? <>
          <Button label="Accept" onPress={() => onDecision('ACCEPT')} disabled={working} />
          <Button label="Decline" variant="ghost" onPress={decline} disabled={working} />
        </> : <>
          <Text style={styles.username}>Pending</Text>
          <Button label="Cancel request" variant="ghost" disabled={working} onPress={() => onDecision('CANCEL')} />
        </>}
      </View>
    </Card>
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
  content: { paddingBottom: spacing.sm },
  friend: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  person: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  friendCopy: { flex: 1 },
  name: { ...typography.item, color: colors.ink },
  username: { ...typography.caption, color: colors.muted },
  section: { ...typography.caption, color: colors.muted, marginTop: spacing.md, marginBottom: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  empty: { ...typography.body, color: colors.muted, marginVertical: spacing.md },
}));
