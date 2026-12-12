import { GalleryIcon } from '@/components/gallery-icon';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Pressable, Text, View, type TextInput } from 'react-native';
import { PageControls, useDirectory } from '@/use-directory';
import type { GroupSummary } from '@howuliking/api-client';
import { describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { api, isApiSessionCurrent } from '@/api';
import { AccountScreen } from '@/components/account-screen';
import { ChoiceRow } from '@/components/action-row';
import { Dialog } from '@/components/dialog';
import { exitScreen } from '@/components/done-button';
import { GalleryBack } from '@/components/gallery-art';
import { useFocusEffect, useRouter } from 'expo-router';
import { useFocusedReload } from '@/use-focused-reload';
import { ProfileAvatar } from '@/components/profile-avatar';
import { pendingGroupAttempts, type GroupAttempt } from '@/group-attempt';
import { ActionFooter, Button, Divider, ErrorState, FormSection, Header, KeyboardLayout, Notice, Screen, ScreenHeader, SearchEmpty, SearchField, SearchToggleButton, TextField, useFooterLayout } from '@/components/ui';
import { useData, useSession } from '@/state';
import { listRowInsets, themedStyles, spacing, typography, useColors } from '@/theme';
import { useFocusedActionScope } from '@/use-focused-action-scope';

export default function Groups() {
  const { sessionAccountId } = useSession();
  return (
    <AccountScreen mainBanner banner="groups" destination="/groups" title="Groups" signInMessage="Sign in to manage your groups.">
      <GroupDirectory key={sessionAccountId} />
    </AccountScreen>
  );
}

function memberCount(count: number) {
  return count + (count === 1 ? ' member' : ' members');
}

function GroupDirectory() {
  const { demoMode, sessionAccountId } = useSession();
  const styles = useStyles();
  const colors = useColors();
  const [search, setSearch] = useState('');
  const router = useRouter();
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [pendingAttempt, setPendingAttempt] = useState<GroupAttempt>();
  const [pendingError, setPendingError] = useState('');
  const [notice, setNotice] = useState('');
  const [checkingAttempt, setCheckingAttempt] = useState(!demoMode && Boolean(sessionAccountId));
  const pendingReadGeneration = useRef(0);
  const startingNow = useRef(false);
  const [starting, setStarting] = useState(false);
  const [newEditorId, setNewEditorId] = useState(0);
  const [editing, setEditing] = useState<GroupSummary | 'new' | { pending: GroupAttempt }>();
  const attempt = typeof editing === 'object' && 'pending' in editing ? editing.pending : undefined;
  const group = typeof editing === 'object' && !('pending' in editing) ? editing : undefined;
  const editorKey = group?.id ?? attempt?.key ?? `new-${newEditorId}`;
  const { capture } = useFocusedActionScope(editing ? `edit:${editorKey}` : selected);
  const page = useDirectory('groups', search, !editing && !selected);
  useFocusEffect(useCallback(() => {
    startingNow.current = false;
    setStarting(false);
  }, []));
  const retryPending = useFocusedReload(useCallback(() => {
    if (demoMode || !sessionAccountId || editing || selected) return;
    let active = true;
    const generation = pendingReadGeneration.current;
    setCheckingAttempt(true);
    void pendingGroupAttempts.read(sessionAccountId).then(attempt => {
      if (active && generation === pendingReadGeneration.current) {
        setPendingAttempt(attempt);
        setPendingError('');
      }
    }).catch(() => {
      if (active && generation === pendingReadGeneration.current) setPendingError('Could not check for an unfinished group. Try again.');
    }).finally(() => {
      if (active && generation === pendingReadGeneration.current) setCheckingAttempt(false);
    });
    return () => { active = false; };
  }, [demoMode, editing, selected, sessionAccountId]));
  useFocusEffect(useCallback(() => {
    if (!selected || editing) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setSelected(undefined); return true; });
    return () => sub.remove();
  }, [selected, editing]));

  const closeEditor = useCallback(() => setEditing(undefined), []);
  const showSaved = useCallback((id?: string, message = '') => {
    setEditing(undefined);
    setSelected(id);
    setNotice(message);
  }, []);

  async function startNew() {
    const current = capture();
    if (!current() || startingNow.current) return;
    startingNow.current = true;
    setStarting(true);
    pendingReadGeneration.current += 1;
    try {
      if (sessionAccountId && !demoMode) await pendingGroupAttempts.clear(sessionAccountId);
      if (!current()) return;
      setPendingAttempt(undefined);
      setPendingError('');
      setNotice('');
      setNewEditorId(id => id + 1);
      setEditing('new');
    } catch (cause) {
      if (current()) throw cause;
    } finally {
      if (current()) {
        startingNow.current = false;
        setStarting(false);
      }
    }
  }

  if (editing) {
    return <GroupEditor key={editorKey} group={group} attempt={attempt}
      onStartNew={startNew} onClose={closeEditor} onSaved={showSaved} />;
  }

  if (selected) return <GroupRoster key={selected} id={selected} onClose={() => setSelected(undefined)} onEdit={setEditing} />;

  return (
    <Screen accent="groups" mainAccent>
      <KeyboardLayout>
        <FlatList
          data={page.items} onEndReached={page.more}
          ListFooterComponent={<PageControls page={page} placement="footer" />}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <ScreenHeader mainBanner banner="groups" title="Groups" back={{ onPress: () => exitScreen(router, '/(tabs)/profile') }}
                actions={<SearchToggleButton label="Search groups" open={searching}
                  onPress={() => { setSearching(!searching); setSearch(''); }} />} />
              <Notice message={pendingError} action={{ label: 'Retry', onPress: retryPending }} />
              <Notice message={notice} tone="info" />
              {pendingAttempt && <Notice message={`Unfinished group: ${pendingAttempt.name}`} tone="info" action={starting ? undefined
                : { label: 'Resume', onPress: () => { if (!startingNow.current) setEditing({ pending: pendingAttempt }); } }} />}
              {searching && <SearchField autoFocus label="Search groups" value={search} onChangeText={setSearch} />}
              <View style={styles.createAction}>
                <Button label="New group" icon="add-outline" busy={starting || checkingAttempt} onPress={() => {
                  void startNew().catch(() => setPendingError('Could not start a new group. Try again.'));
                }} />
              </View>
              <PageControls page={page} placement="header" />
            </>
          }
          renderItem={({ item }) => (
            <Pressable accessibilityRole="button" accessibilityLabel={item.name + ', ' + memberCount(item.memberCount)}
              disabled={starting} onPress={() => {
                if (startingNow.current) return;
                setNotice('');
                setSelected(item.id);
              }}
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
              <View style={styles.tileCopy}>
                <Text style={styles.groupName}>{item.name}</Text>
                <Text style={styles.detail}>{memberCount(item.memberCount)}</Text>
              </View>
              <GalleryIcon name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          )}
          ListEmptyComponent={page.loading
            ? <ActivityIndicator accessibilityLabel="Loading groups" color={colors.action} style={styles.empty} />
            : page.error ? undefined
            : search.trim() ? <SearchEmpty message="No matching groups." onClear={() => setSearch('')} />
            : <Text style={styles.empty}>Create your first group.</Text>}
        />
      </KeyboardLayout>
    </Screen>
  );
}

function GroupRoster({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (group: GroupSummary) => void }) {
  const { sessionId, demoMode } = useSession();
  const { groups } = useData();
  const styles = useStyles();
  const colors = useColors();
  const [group, setGroup] = useState<GroupSummary>();
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const retry = useFocusedReload(useCallback(() => {
    if (demoMode || !sessionId) return;
    const request = new AbortController();
    const current = () => !request.signal.aborted && isApiSessionCurrent(sessionId);
    setGroup(undefined);
    setError('');
    setUnavailable(false);
    void api.clients(sessionId).groups.getGroup({ id }, { signal: request.signal }).then(value => {
      if (current()) setGroup({ id: value.id, name: value.name, memberCount: value.memberIds.length });
    }).catch(async cause => {
      const failure = await describeApiError(cause, 'Couldn’t load this group. Try again.');
      if (!current()) return;
      if (failure.status === 403 || failure.status === 404) setUnavailable(true);
      else setError(failure.message);
    });
    return () => {
      request.abort();
      setGroup(undefined);
    };
  }, [demoMode, id, sessionId]));

  const demoGroup = demoMode ? groups.find(value => value.id === id) : undefined;
  const current = demoGroup ? { id, name: demoGroup.name, memberCount: demoGroup.members.length } : group;
  const members = useDirectory('friends', '', Boolean(current), id, { membersOnly: true });
  const count = !current || members.loading || members.hasMore || members.error ? current?.memberCount : members.items.length;

  return <Screen accent="groups">
    <GalleryBack onPress={onClose} />
    <FlatList data={members.items} keyExtractor={person => person.id} ItemSeparatorComponent={Divider}
      onEndReached={members.more} contentContainerStyle={styles.content}
      ListHeaderComponent={<>
        <Header banner="groups" title={current?.name ?? 'Group'} subtitle={count === undefined ? undefined : memberCount(count)} />
        {!unavailable && !error && <PageControls page={members} placement="header" section />}
      </>}
      renderItem={({ item }) => <View style={styles.member}>
        <ProfileAvatar label={item.displayName} assetId={item.avatarId} sessionId={sessionId} size={38} />
        <View style={styles.tileCopy}>
          <Text style={styles.memberName}>{item.displayName}</Text>
          <Text style={styles.detail}>@{item.username}</Text>
        </View>
      </View>}
      ListFooterComponent={<>
        {unavailable ? <ErrorState message="This group is no longer available."
          action={{ label: 'Back to Groups', onPress: onClose }} />
          : error ? <ErrorState message={error} action={{ label: 'Retry', onPress: retry }} />
          : (!current || members.loading) && <ActivityIndicator accessibilityLabel="Loading members" color={colors.action} />}
        {!unavailable && !error && <PageControls page={members} label="Load more members" placement="footer" section />}
        {current && <View style={styles.actions}>
          <ActionFooter><Button label="Edit group" variant="secondary" onPress={() => onEdit(current)} /></ActionFooter>
        </View>}
      </>}
    />
  </Screen>;
}

function GroupEditor({ group, attempt, onStartNew, onClose, onSaved }: {
  group?: GroupSummary; attempt?: GroupAttempt; onStartNew: () => Promise<void>;
  onClose: () => void; onSaved: (id?: string, message?: string) => void;
}) {
  const { sessionId, sessionAccountId } = useSession();
  const styles = useStyles();
  const colors = useColors();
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
          <FlatList
            data={people} onEndReached={page.more} ItemSeparatorComponent={Divider}
            keyExtractor={(person) => person.id}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              <>
                <ScreenHeader banner="groups" title={group ? 'Edit group' : 'New group'} back={{ onPress: close, disabled: Boolean(pending) }} />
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
              ? <ActivityIndicator accessibilityLabel="Loading friends" color={colors.action} style={styles.empty} />
              : page.error ? undefined
              : search.trim() ? <SearchEmpty message="No matching friends." onClear={() => setSearch('')} />
              : <Text style={styles.empty}>Add friends before choosing group members.</Text>}
            ListFooterComponent={
              <>
                <PageControls page={page} placement="footer" section />
                {group && <Button label="Delete group" busy={pending === 'delete'} variant="danger"
                  onPress={confirmDelete} disabled={Boolean(pending) || deleteUnconfirmed} />}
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

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.sm },
  empty: { ...typography.body, color: colors.muted, textAlign: 'center', padding: spacing.lg },
  memberSection: { marginTop: spacing.lg },
  actions: { marginTop: spacing.md },
  editor: { flex: 1 },
  tile: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, overflow: 'hidden', backgroundColor: colors.paper,
    borderWidth: 1, borderColor: colors.line, borderRadius: 10, minHeight: 72, paddingStart: 14, paddingEnd: 14, paddingVertical: 12, marginVertical: 4 },
  createAction: { alignSelf: 'flex-start', marginBottom: spacing.sm },
  pressed: { opacity: 0.72 },
  tileCopy: { flex: 1 },
  groupName: { ...typography.section, letterSpacing: -0.55, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
  member: { ...listRowInsets, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, minHeight: 53 },
  memberName: { ...typography.item, color: colors.ink },
}));
