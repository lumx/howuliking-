import { useRef, useState } from 'react';
import { Alert, FlatList, Text } from 'react-native';
import type { Group } from '@/api';
import { describeApiError } from '@/api-errors';
import { ActionRow, ChoiceRow } from '@/components/action-row';
import { DoneButton } from '@/components/done-button';
import { Button, Card, ErrorText, Header, KeyboardLayout, Screen, TextField } from '@/components/ui';
import { useData } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

export default function Groups() {
  const styles = useStyles();
  const { groups, addGroup } = useData();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const creatingNow = useRef(false);
  const group = groups.find(({ id }) => id === editing);

  async function create() {
    const normalized = name.trim();
    if (!normalized || creatingNow.current) return;
    creatingNow.current = true;
    setCreating(true);
    setCreateError('');
    try {
      await addGroup(normalized);
      setName('');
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
              <Header title="Manage groups" subtitle="Save the people you send to together" right={<DoneButton />} />
              <TextField label="New group" value={name} onChangeText={setName} onSubmitEditing={create}
                placeholder="Friday crew" editable={!creating} returnKeyType="done" />
              <ErrorText>{createError}</ErrorText>
              <Button label={creating ? 'Creating…' : 'Create group'} onPress={create} disabled={creating || !name.trim()} />
            </>
          }
          renderItem={({ item }) => (
            <Card style={styles.group}>
              <ActionRow label={item.name} detail={`${item.members.length} ${item.members.length === 1 ? 'friend' : 'friends'}`}
                onPress={() => setEditing(item.id)} />
            </Card>
          )}
          ListEmptyComponent={<Text style={styles.empty}>Create your first group.</Text>}
        />
      </KeyboardLayout>
    </Screen>
  );
}

function GroupEditor({ group, onClose }: { group: Group; onClose: () => void }) {
  const styles = useStyles();
  const { people, saveGroup, deleteGroup } = useData();
  const [name, setName] = useState(group.name);
  const [members, setMembers] = useState(() => new Set(group.memberIds));
  const [pending, setPending] = useState<'save' | 'delete'>();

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
    try {
      await saveGroup(group.id, name.trim(), [...members]);
      onClose();
    } catch (cause) {
      Alert.alert('Could not save group', cause instanceof Error ? cause.message : 'Try again in a moment.');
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
    try {
      await deleteGroup(group.id);
      onClose();
    } catch (cause) {
      Alert.alert('Could not delete group', cause instanceof Error ? cause.message : 'Try again in a moment.');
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
              <TextField label="Group name" value={name} onChangeText={setName} editable={!pending} />
              <Text accessibilityRole="header" style={styles.members}>Members</Text>
            </>
          }
          renderItem={({ item }) => (
            <ChoiceRow label={item.displayName} detail={`@${item.username}`} checked={members.has(item.id)}
              disabled={Boolean(pending)} onPress={() => toggle(item.id)} />
          )}
          ListEmptyComponent={<Text style={styles.empty}>Add friends before choosing group members.</Text>}
          ListFooterComponent={
            <>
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
  content: { paddingBottom: spacing.lg },
  group: { padding: 0, overflow: 'hidden' },
  empty: { ...typography.body, color: colors.muted, textAlign: 'center', padding: spacing.lg },
  members: { ...typography.caption, color: colors.muted, marginBottom: spacing.xs },
}));
