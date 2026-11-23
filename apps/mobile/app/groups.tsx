import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Text } from 'react-native';
import { PageControls, useDirectory } from '@/use-directory';
import type { GroupSummary } from '@howuliking/api-client';
import { describeApiError } from '@/api-errors';
import { ActionRow, ChoiceRow } from '@/components/action-row';
import { DoneButton } from '@/components/done-button';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, Header, KeyboardLayout, Notice, Screen, TextField } from '@/components/ui';
import { useData, useSession } from '@/state';
import { themedStyles, spacing, typography, useColors } from '@/theme';

export default function Groups() {
  const styles = useStyles();
  const colors = useColors();
  const { addGroup } = useData();
  const [search, setSearch] = useState('');
  const page = useDirectory('groups', search);
  const groups = page.items;
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<GroupSummary>();
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const creatingNow = useRef(false);
  const group = editing;

  async function create() {
    const normalized = name.trim();
    if (!normalized || creatingNow.current) return;
    creatingNow.current = true;
    setCreating(true);
    setCreateError('');
    try {
      const id = await addGroup(normalized);
      setName('');
      setEditing({ id, name: normalized, memberCount: 0 });
    } catch (cause) {
      const problem = await describeApiError(cause, 'Could not create the group. Try again.');
      setCreateError(problem.message);
    } finally {
      creatingNow.current = false;
      setCreating(false);
    }
  }

  if (group) return <GroupEditor key={group.id} group={group} onClose={() => { setEditing(undefined); void page.refresh(); }} />;

  return (
    <Screen>
      <KeyboardLayout>
        <FlatList
          data={groups} onEndReached={page.more}
          ListFooterComponent={<PageControls page={page} />}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <Header title="Groups" right={<DoneButton />} />
              <TextField label="Search groups" value={search} onChangeText={setSearch} maxLength={120} />
              <TextField label="New group" value={name} onChangeText={(value) => { setName(value); setCreateError(''); }}
                onSubmitEditing={create} placeholder="Friday crew" maxLength={80} editable={!creating} returnKeyType="done" />
              <Notice message={createError} />
              <Button label={creating ? 'Creating…' : 'Create group'} onPress={create} disabled={creating || !name.trim()} />
            </>
          }
          renderItem={({ item }) => (
            <ActionRow label={item.name} detail={`${item.memberCount} ${item.memberCount === 1 ? 'friend' : 'friends'}`}
              onPress={() => setEditing(item)} />
          )}
          ListEmptyComponent={page.loading
            ? <ActivityIndicator accessibilityLabel="Loading groups" color={colors.action} style={styles.empty} />
            : page.error ? undefined
            : <Text style={styles.empty}>{search.trim() ? 'No matching groups.' : 'Create your first group.'}</Text>}
        />
      </KeyboardLayout>
    </Screen>
  );
}

function GroupEditor({ group, onClose }: { group: GroupSummary; onClose: () => void }) {
  const { sessionId } = useSession();
  const styles = useStyles();
  const colors = useColors();
  const { editGroup, deleteGroup } = useData();
  const [search, setSearch] = useState('');
  const page = useDirectory('friends', search, true, group.id);
  const people = page.items;
  const [name, setName] = useState(group.name);
  const [changes, setChanges] = useState(new Map<string, boolean>());
  const [pending, setPending] = useState<'save' | 'delete'>();
  const [error, setError] = useState('');

  function toggle(id: string, member: boolean) {
    setChanges(previous => {
      const next = new Map(previous);
      if (next.has(id)) next.delete(id);
      else next.set(id, !member);
      return next;
    });
  }

  async function save() {
    if (pending || !name.trim()) return;
    setPending('save');
    setError('');
    try {
      const add: string[] = [];
      const remove: string[] = [];
      changes.forEach((member, id) => (member ? add : remove).push(id));
      await editGroup(group.id, name.trim(), add, remove);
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
          data={people} onEndReached={page.more}
          keyExtractor={(person) => person.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <Header title="Edit group" right={<Button label="Cancel" variant="ghost" disabled={Boolean(pending)} onPress={onClose} />} />
              <TextField label="Group name" value={name} onChangeText={setName} maxLength={80} editable={!pending} />
              <Text accessibilityRole="header" style={styles.members}>Members</Text>
              <TextField label="Search friends" value={search} onChangeText={setSearch} maxLength={120} />
            </>
          }
          renderItem={({ item }) => (
            <ChoiceRow label={item.displayName} detail={`@${item.username}`} checked={changes.get(item.id) ?? Boolean(item.groupMember)}
              leading={<ProfileAvatar label={item.displayName} assetId={item.avatarId} sessionId={sessionId} />}
              disabled={Boolean(pending)} onPress={() => toggle(item.id, Boolean(item.groupMember))} />
          )}
          ListEmptyComponent={page.loading
            ? <ActivityIndicator accessibilityLabel="Loading friends" color={colors.action} style={styles.empty} />
            : page.error ? undefined
            : <Text style={styles.empty}>{search.trim() ? 'No matching friends.' : 'Add friends before choosing group members.'}</Text>}
          ListFooterComponent={
            <>
              <PageControls page={page} />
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
