import { GalleryIcon } from '@/components/gallery-icon';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Pressable, StyleSheet, Text, View, type TextInput } from 'react-native';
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
import { ActionFooter, Button, ErrorState, Header, IconButton, KeyboardLayout, Notice, Screen, SearchField, TextField } from '@/components/ui';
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
  const showSaved = useCallback((id?: string) => { setEditing(undefined); setSelected(id); }, []);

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
              <View style={styles.toolbar}>
                <GalleryBack onPress={() => exitScreen(router, '/(tabs)/profile')} />
                <IconButton label={searching ? 'Close search' : 'Search groups'} icon={searching ? 'close-outline' : 'search-outline'}
                  onPress={() => { setSearching(!searching); setSearch(''); }} />
              </View>
              <Header mainBanner banner="groups" title="Groups" />
              <Notice message={pendingError} action={{ label: 'Retry', onPress: retryPending }} />
              {pendingAttempt && <Notice message={`Unfinished group: ${pendingAttempt.name}`} tone="info" action={starting ? undefined
                : { label: 'Resume', onPress: () => { if (!startingNow.current) setEditing({ pending: pendingAttempt }); } }} />}
              <Button label="New group" busy={starting || checkingAttempt} onPress={() => {
                void startNew().catch(() => setPendingError('Could not start a new group. Try again.'));
              }} />
              {searching && <SearchField label="Search groups" value={search} onChangeText={setSearch} maxLength={120} />}
              <PageControls page={page} placement="header" />
            </>
          }
          renderItem={({ item, index }) => (
            <Pressable accessibilityRole="button" accessibilityLabel={item.name + ', ' + memberCount(item.memberCount)}
              disabled={starting} onPress={() => { if (!startingNow.current) setSelected(item.id); }}
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
              <View style={[styles.stripe, index % 2 === 0 ? styles.roseStripe : styles.purpleStripe]} />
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
            : <Text style={styles.empty}>{search.trim() ? 'No matching groups.' : 'Create your first group.'}</Text>}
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
    <FlatList data={members.items} keyExtractor={person => person.id}
      onEndReached={members.more} contentContainerStyle={styles.content}
      ListHeaderComponent={<>
        <Header banner="groups" title={current?.name ?? 'Group'} subtitle={count === undefined ? undefined : memberCount(count)} />
        {!unavailable && !error && <PageControls page={members} placement="header" section />}
      </>}
      renderItem={({ item, index }) => <View style={[styles.member, index < members.items.length - 1 && styles.memberDivider]}>
        <ProfileAvatar label={item.displayName} assetId={item.avatarId} sessionId={sessionId} size={38} />
        <Text style={styles.memberName}>{item.displayName}</Text>
      </View>}
      ListFooterComponent={<>
        {unavailable ? <ErrorState message="This group is no longer available."
          action={{ label: 'Back to Groups', onPress: onClose }} />
          : error ? <ErrorState message={error} action={{ label: 'Retry', onPress: retry }} />
          : (!current || members.loading) && <ActivityIndicator accessibilityLabel="Loading members" color={colors.action} />}
        {!unavailable && !error && <PageControls page={members} label="Load more members" placement="footer" section />}
        {current && <View style={styles.actions}><Button label="Edit group" variant="secondary" onPress={() => onEdit(current)} /></View>}
      </>}
    />
  </Screen>;
}

function GroupEditor({ group, attempt, onStartNew, onClose, onSaved }: {
  group?: GroupSummary; attempt?: GroupAttempt; onStartNew: () => Promise<void>;
  onClose: () => void; onSaved: (id?: string) => void;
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
    if (!current() || working.current) return;
    setDeleteConfirmation({ current });
  }

  async function remove(current: () => boolean) {
    if (!group) return;
    const finish = beginOperation('delete', current);
    if (!finish) return;
    try {
      await deleteGroup(group.id);
      if (current()) onSaved();
    } catch (cause) {
      const failure = await describeApiError(cause, 'Could not delete the group. Try again.');
      if (!current()) return;
      if (failure.status === 403 || failure.status === 404) onSaved(group.id);
      else setError(failure.message);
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

  return (
    <Screen accent="groups">
      <KeyboardLayout>
        <FlatList
          data={people} onEndReached={page.more}
          keyExtractor={(person) => person.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <GalleryBack disabled={Boolean(pending)} onPress={close} />
              <Header banner="groups" title={group ? 'Edit group' : 'New group'} />
              <TextField ref={nameField} label="Group name" required error={saveAttempted && !name.trim() ? 'Enter a group name.' : undefined} value={name} onChangeText={setName} placeholder="Friday crew" maxLength={80}
                editable={!pending && !retryOriginal} />
              <Text accessibilityRole="header" style={styles.members}>Members</Text>
              <SearchField label="Search friends" value={search} onChangeText={setSearch} maxLength={120} />
              <PageControls page={page} placement="header" section />
            </>
          }
          renderItem={({ item, index }) => (
            <ChoiceRow label={item.displayName} detail={`@${item.username}`} checked={changes.get(item.id) ?? Boolean(item.groupMember)}
              leading={<ProfileAvatar label={item.displayName} assetId={item.avatarId} sessionId={sessionId} />}
              showDivider={index < people.length - 1} disabled={Boolean(pending) || retryOriginal}
              onPress={() => toggle(item.id, Boolean(item.groupMember))} />
          )}
          ListEmptyComponent={page.loading
            ? <ActivityIndicator accessibilityLabel="Loading friends" color={colors.action} style={styles.empty} />
            : page.error ? undefined
            : <Text style={styles.empty}>{search.trim() ? 'No matching friends.' : 'Add friends before choosing group members.'}</Text>}
          ListFooterComponent={
            <>
              <PageControls page={page} placement="footer" section />
              <View style={styles.actions}>
                <ActionFooter>
                  <Notice message={error} />
                  <Button label={retryOriginal ? 'Retry same group' : 'Save group'} busy={pending === 'save'} disabled={Boolean(pending)} onPress={save} />
                  {!group && retryOriginal && <Button label="Start a new group" variant="ghost" busy={pending === 'restart'} disabled={Boolean(pending)} onPress={restart} />}
                  {group ? <Button label="Delete group" busy={pending === 'delete'} variant="danger" onPress={confirmDelete} disabled={Boolean(pending)} /> : null}
                </ActionFooter>
              </View>
            </>
          }
        />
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
  members: { ...typography.caption, fontWeight: '700', color: colors.ink, marginTop: spacing.sm, marginBottom: spacing.sm },
  actions: { marginTop: spacing.md },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tile: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, overflow: 'hidden', backgroundColor: colors.paper,
    borderWidth: 1, borderColor: colors.line, borderRadius: 10, minHeight: 72, paddingStart: 20, paddingEnd: 14, paddingVertical: 12, marginVertical: 4 },
  stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 7 },
  roseStripe: { backgroundColor: '#F597BA' },
  purpleStripe: { backgroundColor: '#B298E7' },
  pressed: { opacity: 0.72 },
  tileCopy: { flex: 1 },
  groupName: { ...typography.section, letterSpacing: -0.55, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
  member: { ...listRowInsets, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, minHeight: 53 },
  memberDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  memberName: { ...typography.item, flex: 1, color: colors.ink },
}));
