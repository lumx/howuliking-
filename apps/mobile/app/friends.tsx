import { useCallback, useMemo, useState } from 'react';
import { Alert, SectionList, Share, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { createURL } from 'expo-linking';
import { type FriendDecision, type FriendRequest, ResponseError } from '@howuliking/api-client';
import { Avatar, Button, Card, ErrorText, Header, KeyboardLayout, Screen, TextField } from '@/components/ui';
import { DoneButton } from '@/components/done-button';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { api, type Person } from '@/api';
import { useData, useSession } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

type FriendItem = { request: FriendRequest } | { person: Person };

export default function Friends() {
  const styles = useStyles();
  const { people, refresh } = useData();
  const { sessionId, user, demoMode } = useSession();
  const [username, setUsername] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [working, setWorking] = useState(false);
  const [requests, setRequests] = useState<FriendRequest[]>([]);
  const [error, setError] = useState('');
  const [friendDialog, setFriendDialog] = useState<{ person: Person; action: 'options' | 'block' | 'report' }>();

  const reloadRequests = useCallback(async (signal?: AbortSignal) => {
    if (!sessionId) return;
    try {
      const items = await api.friendRequests(sessionId, signal);
      if (!signal?.aborted) {
        setRequests(items.filter((item) => item.state === 'PENDING'));
        setError('');
      }
    } catch {
      if (!signal?.aborted) setError('Couldn’t load friend requests. Pull down to retry.');
    }
  }, [sessionId]);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    void reloadRequests(controller.signal);
    return () => controller.abort();
  }, [reloadRequests]));

  async function add() {
    const value = username.trim();
    if (!value || working) return;
    if (demoMode) {
      Alert.alert('Friend request sent', `@${value.replace(/^@/, '')} can accept it in To do on Home.`);
      setUsername('');
      return;
    }
    if (!sessionId) return;
    setWorking(true);
    try {
      const match = await api.lookupPerson(value, sessionId);
      await api.sendFriendRequest(match.id, sessionId);
      setUsername('');
      await reloadRequests();
    } catch (failure) {
      const status = failure instanceof ResponseError ? failure.response.status : undefined;
      Alert.alert('Couldn’t send request', status === 404 ? 'Check the username and try again.'
        : status === 409 ? 'You are already friends or have a pending request.' : 'Try again in a moment.');
    } finally {
      setWorking(false);
    }
  }

  async function decide(id: string, decision: FriendDecision['decision']) {
    if (!sessionId || working) return;
    setWorking(true);
    try {
      await api.decideFriendRequest(id, decision, sessionId);
      setRequests((current) => current.filter((request) => request.id !== id));
      await refresh();
    } catch {
      Alert.alert('Couldn’t update request', 'Pull down to refresh your requests.');
      await reloadRequests();
    } finally {
      setWorking(false);
    }
  }

  async function changeFriend(person: Person, action: 'remove' | 'block') {
    if (!sessionId || working) return;
    setFriendDialog(undefined);
    setWorking(true);
    try {
      if (action === 'remove') await api.removeFriend(person.id, sessionId);
      else await api.blockPerson(person.id, sessionId);
      await refresh();
    } catch {
      Alert.alert('Couldn’t update friend', 'Try again in a moment.');
    } finally {
      setWorking(false);
    }
  }

  function reportFriend(person: Person, reason: string) {
    if (!sessionId) return;
    setFriendDialog(undefined);
    void api.report('ACCOUNT', person.id, reason, sessionId)
      .then(() => Alert.alert('Report sent'))
      .catch(() => Alert.alert('Couldn’t send report', 'Try again in a moment.'));
  }

  async function shareFriendLink() {
    try {
      if (demoMode) await Share.share({ message: createURL('/f/demo') });
      else if (sessionId) await Share.share({ message: (await api.createFriendLink(sessionId)).url });
    } catch {
      Alert.alert('Couldn’t share a friend link', 'Try again in a moment.');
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
              <TextField label="Find by username" value={username} onChangeText={setUsername} onSubmitEditing={add}
                placeholder="@username" autoCapitalize="none" autoCorrect={false} />
              <Button label="Send friend request" onPress={add} disabled={working || !username.trim()} />
              <ErrorText>{error}</ErrorText>
            </>
          }
          renderSectionHeader={({ section }) => <Text accessibilityRole="header" style={styles.section}>{section.title}</Text>}
          renderItem={({ item }) => 'request' in item ? (
            <FriendRequestCard request={item.request} incoming={item.request.recipient.id === user?.id}
              working={working} onDecision={(decision) => { void decide(item.request.id, decision); }} />
          ) : (
            <Card style={styles.friend}>
              <FriendRow {...item.person} />
              {sessionId ? <Button label="Options" variant="ghost" disabled={working}
                onPress={() => setFriendDialog({ person: item.person, action: 'options' })} /> : null}
            </Card>
          )}
          ListFooterComponent={<Button label="Share friend link" icon="link-outline" variant="secondary" onPress={shareFriendLink} />}
        />
      </KeyboardLayout>
      {friendDialog && <Dialog
        title={friendDialog.action === 'report' ? 'Report this account'
          : friendDialog.action === 'block' ? `Block ${friendDialog.person.displayName}?` : friendDialog.person.displayName}
        onClose={() => setFriendDialog(undefined)}>
        {friendDialog.action === 'options' ? <>
          <Text style={styles.username}>@{friendDialog.person.username}</Text>
          <Button label="Remove friend" variant="danger" onPress={() => { void changeFriend(friendDialog.person, 'remove'); }} />
          <Button label="Block" variant="danger" onPress={() => setFriendDialog({ ...friendDialog, action: 'block' })} />
          <Button label="Report" variant="secondary" onPress={() => setFriendDialog({ ...friendDialog, action: 'report' })} />
        </> : friendDialog.action === 'block' ? <>
          <Text style={styles.username}>You’ll be removed from each other’s friends and lose access to rounds you shared.</Text>
          <Button label="Block" variant="danger" onPress={() => { void changeFriend(friendDialog.person, 'block'); }} />
        </> : <DialogPrompt label="Tell us what happened" submitLabel="Send report" maxLength={400} multiline
          onSubmit={(reason) => reportFriend(friendDialog.person, reason)} />}
      </Dialog>}
    </Screen>
  );
}

function FriendRequestCard({ request, incoming, working, onDecision }: {
  request: FriendRequest;
  incoming: boolean;
  working: boolean;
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

function FriendRow({ displayName, username }: Pick<Person, 'displayName' | 'username'>) {
  const styles = useStyles();
  return (
    <View style={styles.person}>
      <Avatar label={displayName} />
      <View style={styles.friendCopy}>
        <Text style={styles.name}>{displayName}</Text>
        <Text style={styles.username}>@{username}</Text>
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.xl },
  friend: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  person: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  friendCopy: { flex: 1 },
  name: { ...typography.body, color: colors.ink, fontWeight: '800' },
  username: { ...typography.caption, color: colors.muted },
  section: { ...typography.caption, color: colors.muted, marginTop: spacing.md, marginBottom: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
}));
