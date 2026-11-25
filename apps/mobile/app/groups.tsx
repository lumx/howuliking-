import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Text, View } from 'react-native';
import { PageControls, useDirectory } from '@/use-directory';
import type { GroupSummary } from '@howuliking/api-client';
import { describeApiError } from '@/api-errors';
import { AccountScreen } from '@/components/account-screen';
import { ActionRow, ChoiceRow } from '@/components/action-row';
import { DoneButton } from '@/components/done-button';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, Header, IconButton, KeyboardLayout, Notice, Screen, SearchField, TextField } from '@/components/ui';
import { useData, useSession } from '@/state';
import { themedStyles, spacing, typography, useColors } from '@/theme';

export default function Groups() {
  const { sessionAccountId } = useSession();
  return (
    <AccountScreen destination="/groups" title="Groups" signInMessage="Sign in to manage your groups.">
      <GroupDirectory key={sessionAccountId} />
    </AccountScreen>
  );
}

function GroupDirectory() {
  const styles = useStyles();
  const colors = useColors();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<GroupSummary | 'new'>();
  const page = useDirectory('groups', search, !editing);

  if (editing) return <GroupEditor group={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} />;

  return (
    <Screen>
      <KeyboardLayout>
        <FlatList
          data={page.items} onEndReached={page.more}
          ListFooterComponent={<PageControls page={page} />}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <Header title="Groups" right={<View style={styles.tools}>
                <IconButton label="New group" icon="add-outline" accent onPress={() => setEditing('new')} />
                <DoneButton />
              </View>} />
              <SearchField label="Search groups" value={search} onChangeText={setSearch} maxLength={120} />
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

function GroupEditor({ group, onClose }: { group?: GroupSummary; onClose: () => void }) {
  const { sessionId } = useSession();
  const styles = useStyles();
  const colors = useColors();
  const { addGroup, editGroup, deleteGroup } = useData();
  const [search, setSearch] = useState('');
  const page = useDirectory('friends', search, true, group?.id);
  const people = page.items;
  const [name, setName] = useState(group?.name ?? '');
  const [changes, setChanges] = useState(new Map<string, boolean>());
  const [pending, setPending] = useState<'save' | 'delete'>();
  const working = useRef(false);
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
    const normalized = name.trim();
    if (working.current || !normalized) return;
    working.current = true;
    setPending('save');
    setError('');
    try {
      const add: string[] = [];
      const remove: string[] = [];
      changes.forEach((member, id) => (member ? add : remove).push(id));
      if (group) await editGroup(group.id, normalized, add, remove);
      else await addGroup(normalized, add);
      onClose();
    } catch (cause) {
      setError((await describeApiError(cause, 'Could not save the group. Try again.')).message);
    } finally {
      working.current = false;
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
    if (working.current || !group) return;
    working.current = true;
    setPending('delete');
    setError('');
    try {
      await deleteGroup(group.id);
      onClose();
    } catch (cause) {
      setError((await describeApiError(cause, 'Could not delete the group. Try again.')).message);
    } finally {
      working.current = false;
      setPending(undefined);
    }
  }

  return (
    <Screen>
      <KeyboardLayout>
        <Header title={group ? 'Edit group' : 'New group'} right={<View style={styles.tools}>
          <Button label="Cancel" variant="ghost" disabled={Boolean(pending)} onPress={onClose} />
          <Button label="Save" accessibilityLabel="Save group" busy={pending === 'save'} disabled={Boolean(pending) || !name.trim()} onPress={save} />
        </View>} />
        <Notice message={error} />
        <FlatList
          data={people} onEndReached={page.more}
          keyExtractor={(person) => person.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <TextField label="Group name" value={name} onChangeText={setName} placeholder="Friday crew" maxLength={80} editable={!pending} />
              <Text accessibilityRole="header" style={styles.members}>Members</Text>
              <SearchField label="Search friends" value={search} onChangeText={setSearch} maxLength={120} />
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
              {group ? <Button label="Delete group" busy={pending === 'delete'} variant="danger" onPress={confirmDelete} disabled={Boolean(pending)} /> : null}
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
  tools: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
}));
