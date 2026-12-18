import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { BackHandler, FlatList, Text, View, type TextInput } from 'react-native';
import type { GroupSummary } from '@howuliking/api-client';
import {
  ActionFooter, Button, ChoiceRow, Dialog, Divider, FormSection, KeyboardLayout, EmptyState, LoadingState, Notice, Screen,
  IconButton, ScreenHeader, SearchEmpty, SearchField, TextField, useFooterLayout,
} from '@/design-system/ui';
import { PageControls, useDirectory } from '@/use-directory';
import { describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { api } from '@/api';
import { useFocusEffect, useRouter } from 'expo-router';
import { ProfileAvatar } from '@/features/profile/profile-avatar';
import { pendingGroupAttempts, type GroupAttempt } from '@/group-attempt';
import { useData, useSession } from '@/state';
import { useFocusedActionScope } from '@/use-focused-action-scope';
import { memberCount } from './group-actions';
import { useStyles } from './styles';

export function GroupEditor({ group, attempt, onStartNew, onClose, onSaved }: {
  group?: GroupSummary; attempt?: GroupAttempt; onStartNew: () => Promise<void>;
  onClose: () => void; onSaved: (id?: string, message?: string) => void;
}) {
  const { sessionId, sessionAccountId } = useSession();
  const styles = useStyles();
  const router = useRouter();
  const { addGroup, editGroup, deleteGroup } = useData();
  const [search, setSearch] = useState('');
  const page = useDirectory('friends', search, true, group?.id);
  const people = page.items;
  const [name, setName] = useState(group?.name ?? attempt?.name ?? '');
  const [changes, setChanges] = useState(() => new Map((attempt?.memberIds ?? []).map(id => [id, true])));
  const [retryOriginal, setRetryOriginal] = useState(Boolean(attempt));
  const [pending, setPending] = useState<'save' | 'delete' | 'restart'>();
  const [deleteUnconfirmed, setDeleteUnconfirmed] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState<{ current: () => boolean }>();
  const working = useRef(false);
  const [error, setError] = useState('');
  const [saveAttempted, setSaveAttempted] = useState(false);
  const nameField = useRef<ComponentRef<typeof TextInput>>(null);
  const resetActions = useCallback(() => {
    working.current = false;
    setPending(undefined);
    setDeleteConfirmation(undefined);
  }, []);
  const { capture, invalidate } = useFocusedActionScope(undefined, resetActions);

  const close = useCallback(() => {
    if (working.current) return;
    invalidate();
    onClose();
  }, [invalidate, onClose]);

  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => sub.remove();
  }, [close]));

  function toggle(id: string, member: boolean) {
    setChanges(previous => {
      const next = new Map(previous);
      if (next.has(id)) next.delete(id);
      else next.set(id, !member);
      return next;
    });
  }

  function beginOperation(kind: 'save' | 'delete' | 'restart', current: () => boolean) {
    if (working.current || !current()) return;
    working.current = true;
    setPending(kind);
    setError('');
    return () => {
      if (current()) {
        working.current = false;
        setPending(undefined);
      }
    };
  }

  async function save() {
    const normalized = name.trim();
    if (!normalized) {
      setSaveAttempted(true);
      requestAnimationFrame(() => nameField.current?.focus());
      return;
    }
    const current = capture();
    const finish = beginOperation('save', current);
    if (!finish) return;
    try {
      const add: string[] = [];
      const remove: string[] = [];
      changes.forEach((member, id) => (member ? add : remove).push(id));
      if (group) {
        await editGroup(group.id, normalized, add, remove);
        if (current()) onSaved(group.id);
      } else {
        const id = await addGroup(normalized, add);
        if (current()) onSaved(id);
      }
    } catch (cause) {
      const failure = await describeApiError(cause, 'Could not save the group. Try again.');
      if (!current()) return;
      if (group && (failure.status === 403 || failure.status === 404)) {
        onSaved(group.id);
        return;
      }
      setError(failure.message);
      if (!group && writeOutcomeUncertain(failure.status)) {
        setRetryOriginal(true);
        setError('We couldn’t confirm whether your group was saved. Retry with the same name and members.');
      } else if (!group && sessionAccountId && failure.status !== 429) {
        try {
          if (attempt) await pendingGroupAttempts.finish(sessionAccountId, attempt.key);
          else await pendingGroupAttempts.clear(sessionAccountId);
          if (current()) setRetryOriginal(false);
        } catch {
          if (current()) setError('Could not release the previous group attempt. Try again.');
        }
      }
    } finally {
      finish();
    }
  }

  function confirmDelete() {
    const current = capture();
    if (!current() || working.current || deleteUnconfirmed) return;
    setDeleteConfirmation({ current });
  }

  async function checkDeleted(current: () => boolean) {
    if (!group || !sessionId || !current()) return;
    try {
      await api.clients(sessionId).groups.getGroup({ id: group.id });
      if (!current()) return;
      setDeleteUnconfirmed(false);
      setError('This group is still available. You can try deleting it again.');
    } catch (cause) {
      const failure = await describeApiError(cause, 'Could not check whether the group was deleted.');
      if (!current()) return;
      if (failure.status === 403 || failure.status === 404) onSaved(undefined, 'This group is no longer available.');
      else setError(failure.message);
    }
  }

  async function retryDeleteCheck() {
    const current = capture();
    const finish = beginOperation('delete', current);
    if (!finish) return;
    try {
      await checkDeleted(current);
    } finally {
      finish();
    }
  }

  async function remove(current: () => boolean) {
    if (!group) return;
    const finish = beginOperation('delete', current);
    if (!finish) return;
    setDeleteUnconfirmed(true);
    try {
      await deleteGroup(group.id);
      if (current()) onSaved();
    } catch (cause) {
      const failure = await describeApiError(cause, 'Could not delete the group. Try again.');
      if (!current()) return;
      if (failure.status === 403 || failure.status === 404) onSaved(undefined, 'This group is no longer available.');
      else if (sessionId && writeOutcomeUncertain(failure.status)) await checkDeleted(current);
      else {
        setDeleteUnconfirmed(false);
        setError(failure.message);
      }
    } finally {
      finish();
    }
  }

  async function restart() {
    const current = capture();
    const finish = beginOperation('restart', current);
    if (!finish) return;
    try {
      await onStartNew();
    } catch {
      if (current()) setError('Could not start a new group. Try again.');
    } finally {
      finish();
    }
  }

  const { scrollFooter, measureFooter, measureViewport } = useFooterLayout({ scrollWithKeyboard: true });
  const selectedCount = [...changes.values()].reduce((count, added) => count + (added ? 1 : -1), group?.memberCount ?? 0);
  const actions = <View onLayout={measureFooter}>
    <ActionFooter pinned>
      <Text style={styles.detail}>{memberCount(selectedCount)} selected</Text>
      <Notice message={error || (deleteUnconfirmed && !pending ? 'Check whether the group was deleted.' : '')}
        action={deleteUnconfirmed && !pending ? { label: 'Check deletion', onPress: retryDeleteCheck } : undefined} />
      <Button label={retryOriginal ? 'Retry same group' : 'Save group'} busy={pending === 'save'} disabled={Boolean(pending) || deleteUnconfirmed} onPress={save} />
      {!group && retryOriginal && <Button label="Start a new group" variant="ghost" busy={pending === 'restart'} disabled={Boolean(pending)} onPress={restart} />}
    </ActionFooter>
  </View>;
  return (
    <Screen accent="groups" bottomActions>
      <KeyboardLayout>
        <View style={styles.editor} onLayout={measureViewport}>
          <FlatList onViewableItemsChanged={page.onViewableItemsChanged}
            data={people} onEndReached={page.more} ItemSeparatorComponent={Divider}
            keyExtractor={(person) => person.id}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              <>
                <ScreenHeader banner="groups" title={group ? 'Edit group' : 'New group'}
                  actions={group && <IconButton icon="trash-outline" label="Delete group" onPress={confirmDelete}
                    disabled={Boolean(pending) || deleteUnconfirmed} />} back={{ onPress: close, disabled: Boolean(pending) }} />
                <TextField ref={nameField} label="Group name" required error={saveAttempted && !name.trim() ? 'Enter a group name.' : undefined} value={name} onChangeText={setName} placeholder="Friday crew" maxLength={80}
                  editable={!pending && !retryOriginal} spaceAfter={false} />
                <View style={styles.memberSection}>
                  <FormSection title="Members">
                    <SearchField label="Search friends" value={search} onChangeText={setSearch} maxLength={120} />
                  </FormSection>
                </View>
                <PageControls page={page} placement="header" section />
              </>
            }
            renderItem={({ item }) => (
              <ChoiceRow label={item.displayName} detail={`@${item.username}`} checked={changes.get(item.id) ?? Boolean(item.groupMember)}
                leading={<ProfileAvatar label={item.displayName} assetId={item.avatarId} sessionId={sessionId} />}
                disabled={Boolean(pending) || retryOriginal}
                onPress={() => toggle(item.id, Boolean(item.groupMember))} />
            )}
            ListEmptyComponent={page.loading
              ? <LoadingState message="Loading friends" />
              : page.error ? undefined
              : search.trim() ? <SearchEmpty message="No matching friends." onClear={() => setSearch('')} />
              : <>
                <EmptyState message="Add friends to start this group." />
                <Button label="Add friends" variant="secondary" disabled={Boolean(pending)}
                  onPress={() => router.push({ pathname: '/friends', params: { view: 'add' } })} />
              </>}
            ListFooterComponent={
              <>
                <PageControls page={page} placement="footer" section />
                {scrollFooter && actions}
              </>
            }
          />
          {!scrollFooter && actions}
        </View>
      </KeyboardLayout>
      {deleteConfirmation && <Dialog title="Delete group?" message="Your friends will still appear in Friends."
        onClose={() => setDeleteConfirmation(undefined)}>
        <Button label="Delete group" variant="danger" onPress={() => {
          setDeleteConfirmation(undefined);
          void remove(deleteConfirmation.current);
        }} />
      </Dialog>}
    </Screen>
  );
}
