import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Text } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { Group } from '@/api';
import { describeApiError } from '@/api-errors';
import { ActionRow, ChoiceRow } from '@/components/action-row';
import { DoneButton } from '@/components/done-button';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, ErrorState, Header, KeyboardLayout, Notice, Screen, TextField } from '@/components/ui';
import { useData, useSession } from '@/state';
import { themedStyles, spacing, typography, useColors } from '@/theme';

export default function Groups() {
  const styles = useStyles();
  const colors = useColors();
  const { groups, addGroup, listStatus, refresh } = useData();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const creatingNow = useRef(false);
  const group = groups.find(({ id }) => id === editing);
  const retry = { label: 'Retry', onPress: () => { void refresh('groups'); } };
  useFocusEffect(useCallback(() => { void refresh('groups'); }, [refresh]));

  async function create() {
    const normalized = name.trim();
    if (!normalized || creatingNow.current) return;
    creatingNow.current = true;
    setCreating(true);
    setCreateError('');
    try {
      const id = await addGroup(normalized);
      setName('');
      setEditing(id);
    } catch (cause) {
      const problem = await describeApiError(cause, 'Could not create the group. Try again.');
      setCreateError(problem.message);
    } finally {
      creatingNow.current = false;
      setCreating(false);
    }
  }

  if (group) return <GroupEditor key={group.id} group={group} onClose={() => setEditing(undefined)} />;

  return (
    <Screen>
      <KeyboardLayout>
        <FlatList
          data={groups}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <Header title="Groups" right={<DoneButton />} />
              {listStatus.groups === 'error' && groups.length > 0
                ? <Notice message="Your groups may be out of date." action={retry} /> : null}
              <TextField label="New group" value={name} onChangeText={(value) => { setName(value); setCreateError(''); }}
                onSubmitEditing={create} placeholder="Friday crew" maxLength={80} editable={!creating} returnKeyType="done" />
              <Notice message={createError} />
              <Button label={creating ? 'Creating…' : 'Create group'} onPress={create} disabled={creating || !name.trim()} />
            </>
          }
          renderItem={({ item }) => (
            <ActionRow label={item.name} detail={`${item.members.length} ${item.members.length === 1 ? 'friend' : 'friends'}`}
              onPress={() => setEditing(item.id)} />
          )}
          ListEmptyComponent={listStatus.groups === 'loading'
            ? <ActivityIndicator accessibilityLabel="Loading groups" color={colors.action} style={styles.empty} />
            : listStatus.groups === 'error' ? <ErrorState message="Couldn’t load your groups." action={retry} />
            : <Text style={styles.empty}>Create your first group.</Text>}
        />
      </KeyboardLayout>
    </Screen>
  );
}

function GroupEditor({ group, onClose }: { group: Group; onClose: () => void }) {
  const { sessionId } = useSession();
  const styles = useStyles();
  const colors = useColors();
  const { people, saveGroup, deleteGroup, listStatus, refresh } = useData();
  const [name, setName] = useState(group.name);
  const [members, setMembers] = useState(() => new Set(group.memberIds));
  const [pending, setPending] = useState<'save' | 'delete'>();
  const [error, setError] = useState('');

  function toggle(id: string) {
    setMembers((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save() {
    if (pending || !name.trim()) return;
    setPending('save');
    setError('');
    try {
      await saveGroup(group.id, name.trim(), [...members]);
      onClose();
    } catch (cause) {
      setError((await describeApiError(cause, 'Could not save the group. Try again.')).message);
      setPending(undefined);
    }
  }

  function confirmDelete() {
    Alert.alert('Delete group?', 'Your friends will still appear in Friends.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: remove },
    ]);
  }

  async function remove() {
    if (pending) return;
    setPending('delete');
    setError('');
    try {
      await deleteGroup(group.id);
      onClose();
    } catch (cause) {
      setError((await describeApiError(cause, 'Could not delete the group. Try again.')).message);
      setPending(undefined);
    }
  }

  return (
    <Screen>
      <KeyboardLayout>
        <FlatList
          data={people}
          keyExtractor={(person) => person.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <Header title="Edit group" right={<Button label="Cancel" variant="ghost" disabled={Boolean(pending)} onPress={onClose} />} />
              <TextField label="Group name" value={name} onChangeText={setName} maxLength={80} editable={!pending} />
              <Text accessibilityRole="header" style={styles.members}>Members</Text>
              {listStatus.friends === 'error' && people.length > 0 ? <Notice message="Your friends may be out of date."
                action={{ label: 'Retry', onPress: () => { void refresh('friends'); } }} /> : null}
            </>
          }
          renderItem={({ item }) => (
            <ChoiceRow label={item.displayName} detail={`@${item.username}`} checked={members.has(item.id)}
              leading={<ProfileAvatar label={item.displayName} assetId={item.avatarId} sessionId={sessionId} />}
              disabled={Boolean(pending)} onPress={() => toggle(item.id)} />
          )}
          ListEmptyComponent={listStatus.friends === 'loading'
            ? <ActivityIndicator accessibilityLabel="Loading friends" color={colors.action} style={styles.empty} />
            : listStatus.friends === 'error' ? <ErrorState message="Couldn’t load your friends."
                action={{ label: 'Retry', onPress: () => { void refresh('friends'); } }} />
            : <Text style={styles.empty}>Add friends before choosing group members.</Text>}
          ListFooterComponent={
            <>
              <Notice message={error} />
              <Button label={pending === 'save' ? 'Saving…' : 'Save group'} onPress={save} disabled={Boolean(pending) || !name.trim()} />
              <Button label={pending === 'delete' ? 'Deleting…' : 'Delete group'} variant="danger" onPress={confirmDelete} disabled={Boolean(pending)} />
            </>
          }
        />
      </KeyboardLayout>
    </Screen>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.sm },
  empty: { ...typography.body, color: colors.muted, textAlign: 'center', padding: spacing.lg },
  members: { ...typography.caption, color: colors.muted, marginBottom: spacing.xs },
}));
