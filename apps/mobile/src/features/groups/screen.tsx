import { FlatList, View, BackHandler } from 'react-native';
import { AccountScreen } from '@/features/account/account-screen';
import { exitScreen } from '@/features/navigation/done-button';
import { ActionRow, Button, Divider, KeyboardLayout, EmptyState, LoadingState, Notice, Screen, ScreenHeader, SearchEmpty, SearchField, SearchToggleButton } from '@/design-system/ui';
import { useRouter, useFocusEffect } from 'expo-router';
import { PageControls, useDirectory } from '@/use-directory';
import { useSession } from '@/state';
import { GroupEditor } from './group-editor';
import { GroupRoster } from './group-roster';
import { memberCount } from './group-actions';
import { useStyles } from './styles';
import { useCallback, useRef, useState } from 'react';
import { type GroupSummary } from '@howuliking/api-client';
import { pendingGroupAttempts, type GroupAttempt } from '@/group-attempt';
import { useFocusedActionScope } from '@/use-focused-action-scope';
import { useFocusedReload } from '@/use-focused-reload';

export default function Groups() {
  const { sessionAccountId } = useSession();
  return (
    <AccountScreen requiresTerms mainBanner banner="groups" destination="/groups" title="Groups" signInMessage="Sign in to manage your groups.">
      <GroupDirectory key={sessionAccountId} />
    </AccountScreen>
  );
}

function GroupDirectory() {
  const styles = useStyles();
  const router = useRouter();
  const { demoMode, sessionAccountId } = useSession();
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [pendingAttempt, setPendingAttempt] = useState<GroupAttempt>();
  const [pendingError, setPendingError] = useState('');
  const [notice, setNotice] = useState('');
  const [checkingAttempt, setCheckingAttempt] = useState(!demoMode && Boolean(sessionAccountId));
  const pendingRead = useRef<Promise<GroupAttempt | undefined>>(undefined);
  const startingNow = useRef(false);
  const [starting, setStarting] = useState(false);
  const newEditorId = useRef(0);
  const [editing, setEditing] = useState<{ key: string; group?: GroupSummary; attempt?: GroupAttempt }>();
  const { capture } = useFocusedActionScope(editing ? `edit:${editing.key}` : selected);
  const page = useDirectory('groups', search, !editing && !selected);

  useFocusEffect(useCallback(() => {
    startingNow.current = false;
    setStarting(false);
  }, []));

  const retryPending = useFocusedReload(useCallback(() => {
    if (demoMode || !sessionAccountId || editing || selected) return;
    const read = pendingGroupAttempts.read(sessionAccountId);
    pendingRead.current = read;
    setCheckingAttempt(true);
    void read.then(attempt => {
      if (pendingRead.current !== read) return;
      setPendingAttempt(attempt);
      setPendingError('');
    }).catch(() => {
      if (pendingRead.current === read) setPendingError('Could not check for an unfinished group. Try again.');
    }).finally(() => {
      if (pendingRead.current === read) setCheckingAttempt(false);
    });
    return () => { pendingRead.current = undefined; };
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
    pendingRead.current = undefined;
    setCheckingAttempt(false);
    try {
      if (sessionAccountId && !demoMode) await pendingGroupAttempts.clear(sessionAccountId);
      if (!current()) return;
      setPendingAttempt(undefined);
      setPendingError('');
      setEditing({ key: `new-${++newEditorId.current}` });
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
    return <GroupEditor key={editing.key} group={editing.group} attempt={editing.attempt}
      onStartNew={startNew} onClose={closeEditor} onSaved={showSaved} />;
  }

  if (selected) return <GroupRoster key={selected} id={selected} onClose={() => setSelected(undefined)} onEdit={group => setEditing({ key: group.id, group })} />;

  return (
    <Screen accent="groups" mainAccent>
      <KeyboardLayout>
        <FlatList onViewableItemsChanged={page.onViewableItemsChanged}
          data={page.items} onEndReached={page.more}
          ListFooterComponent={<PageControls page={page} placement="footer" />}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              <ScreenHeader mainBanner banner="groups" title="Groups" back={{ onPress: () => exitScreen(router, '/(tabs)/profile') }}
                actions={!page.termsRequired && <SearchToggleButton label="Search groups" open={searching}
                  onPress={() => { setSearching(!searching); setSearch(''); }} />} />
              <Notice message={pendingError} action={{ label: 'Retry', onPress: retryPending }} />
              <Notice message={notice} tone="info" />
              {!page.termsRequired && pendingAttempt && <Notice message={`Unfinished group: ${pendingAttempt.name}`} tone="info" action={starting ? undefined
                : { label: 'Resume', onPress: () => { if (!startingNow.current) setEditing({ key: pendingAttempt.key, attempt: pendingAttempt }); } }} />}
              {searching && <SearchField autoFocus label="Search groups" value={search} onChangeText={setSearch} />}
              {!page.termsRequired && <View style={styles.createAction}>
                <Button label="New group" icon="add-outline" busy={starting || checkingAttempt} onPress={() => {
                  void startNew().catch(() => setPendingError('Could not start a new group. Try again.'));
                }} />
              </View>}
              <PageControls page={page} placement="header" />
            </>
          }
          ItemSeparatorComponent={Divider}
          renderItem={({ item }) => <ActionRow label={item.name} detail={memberCount(item.memberCount)}
            disabled={starting} onPress={() => {
              if (startingNow.current) return;
              setNotice('');
              setSelected(item.id);
            }} />}
          ListEmptyComponent={page.loading
            ? <LoadingState message="Loading groups" />
            : page.error ? undefined
            : search.trim() ? <SearchEmpty message="No matching groups." onClear={() => setSearch('')} />
            : <EmptyState message="Group friends you often invite so you can select them together in a round." />}
        />
      </KeyboardLayout>
    </Screen>
  );
}
