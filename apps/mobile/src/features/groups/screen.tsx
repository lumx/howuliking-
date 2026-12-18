import { FlatList, Pressable, Text, View } from 'react-native';
import { AccountScreen } from '@/features/account/account-screen';
import { exitScreen } from '@/features/navigation/done-button';
import {
  Button, GalleryIcon, KeyboardLayout, EmptyState, LoadingState, Notice, Screen, ScreenHeader, SearchEmpty, SearchField, SearchToggleButton,
} from '@/design-system/ui';
import { useRouter } from 'expo-router';
import { PageControls } from '@/use-directory';
import { useColors } from '@/design-system/tokens';
import { useSession } from '@/state';
import { GroupEditor } from './group-editor';
import { GroupRoster } from './group-roster';
import { memberCount } from './group-actions';
import { useGroups } from './use-groups';
import { useStyles } from './styles';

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
  const colors = useColors();
  const router = useRouter();
  const state = useGroups();
  const {
    checkingAttempt, closeEditor, editing, editorKey, group, notice, page, pendingAttempt, pendingError,
    retryPending, search, searching, selected, setEditing, setNotice, setPendingError, setSearch, setSearching, setSelected,
    showSaved, startNew, starting, startingNow,
  } = state;

  if (editing) {
    return <GroupEditor key={editorKey} group={group} attempt={state.attempt}
      onStartNew={startNew} onClose={closeEditor} onSaved={showSaved} />;
  }

  if (selected) return <GroupRoster key={selected} id={selected} onClose={() => setSelected(undefined)} onEdit={setEditing} />;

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
                : { label: 'Resume', onPress: () => { if (!startingNow.current) setEditing({ pending: pendingAttempt }); } }} />}
              {searching && <SearchField autoFocus label="Search groups" value={search} onChangeText={setSearch} />}
              {!page.termsRequired && <View style={styles.createAction}>
                <Button label="New group" icon="add-outline" busy={starting || checkingAttempt} onPress={() => {
                  void startNew().catch(() => setPendingError('Could not start a new group. Try again.'));
                }} />
              </View>}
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
            ? <LoadingState message="Loading groups" />
            : page.error ? undefined
            : search.trim() ? <SearchEmpty message="No matching groups." onClear={() => setSearch('')} />
            : <EmptyState message="Group friends you often invite so you can select them together in a round." />}
        />
      </KeyboardLayout>
    </Screen>
  );
}
