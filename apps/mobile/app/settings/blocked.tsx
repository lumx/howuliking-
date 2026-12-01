import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { PeopleApi, ResponseError } from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { accessDenialStatus, writeOutcomeUncertain } from '@/api-errors';
import { AccountScreen } from '@/components/account-screen';
import { Dialog } from '@/components/dialog';
import { exitScreen } from '@/components/done-button';
import { GalleryBack } from '@/components/gallery-art';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, Card, FieldError, Header, KeyboardLayout, Screen, SearchField } from '@/components/ui';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';
import { spacing, themedStyles, useColors } from '@/theme';
import { PageControls, useDirectory } from '@/use-directory';
import { useFocusedActionScope } from '@/use-focused-action-scope';

export default function BlockedAccounts() {
  return (
    <AccountScreen destination="/settings/blocked" title="Blocked accounts" signInMessage="Sign in to manage blocked accounts."
      exitLabel="Back" exitFallback="/settings">
      <BlockedDirectory />
    </AccountScreen>
  );
}

function BlockedDirectory() {
  const router = useRouter();
  const styles = useSettingsStyles();
  const layout = useStyles();
  const colors = useColors();
  const { sessionId } = useSession();
  const { busy, perform } = useSettingsAction();
  const [search, setSearch] = useState('');
  const [unblockError, setUnblockError] = useState<{ id: string; message: string }>();
  const [confirmation, setConfirmation] = useState<{ id: string; displayName: string; current: () => boolean }>();
  const clearConfirmationOnExit = useCallback(() => () => setConfirmation(undefined), []);
  const { capture } = useFocusedActionScope(undefined, clearConfirmationOnExit);
  const blocks = useDirectory('blocks', search);
  const people = useMemo(() => new PeopleApi(createApiConfiguration({ sessionId })), [sessionId]);

  function unblock(id: string) {
    setUnblockError(undefined);
    void perform(async () => {
      await people.unblockPerson({ id });
      blocks.remove(id);
    }, (message, cause) => {
      setUnblockError({ id, message });
      if (accessDenialStatus(cause) || writeOutcomeUncertain(
        cause instanceof ResponseError ? cause.response.status : undefined,
      )) void blocks.refresh();
    });
  }

  return (
    <Screen>
      <KeyboardLayout>
        <FlatList data={blocks.items} keyExtractor={person => person.id} onEndReached={blocks.more}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={<>
            <GalleryBack onPress={() => exitScreen(router, '/settings')} />
            <Header title="Blocked accounts" />
            <SearchField label="Search blocked accounts" value={search} onChangeText={setSearch} maxLength={120} />
            <PageControls page={blocks} placement="header" />
          </>}
          ListFooterComponent={<PageControls page={blocks} placement="footer" />}
          ListEmptyComponent={blocks.loading ? <ActivityIndicator accessibilityLabel="Loading blocked accounts" color={colors.action} />
            : blocks.error ? undefined : search.trim() ? <>
              <Text style={styles.detail}>No blocked accounts match your search.</Text>
              <Button label="Clear search" variant="secondary" onPress={() => setSearch('')} />
            </> : <Text style={styles.detail}>You haven’t blocked anyone.</Text>}
          renderItem={({ item: person }) => (
            <Card>
              <View style={layout.blockedRow}>
                <ProfileAvatar label={person.displayName} assetId={person.avatarId} sessionId={sessionId} size={38} />
                <View style={layout.blockedCopy}>
                  <Text style={styles.name}>{person.displayName}</Text>
                  <Text style={styles.detail}>@{person.username} · Blocked</Text>
                </View>
              </View>
              {unblockError?.id === person.id ? <FieldError message={unblockError.message} /> : null}
              <Button label="Unblock" accessibilityLabel={`Unblock ${person.displayName}`}
                variant="secondary" disabled={busy} onPress={() => {
                  const current = capture();
                  if (current()) setConfirmation({ id: person.id, displayName: person.displayName, current });
                }} />
            </Card>
          )} />
      </KeyboardLayout>
      {confirmation && <Dialog title={`Unblock ${confirmation.displayName}?`}
        message="Either of you can send a new friend request after unblocking."
        closeLabel="Keep blocked" onClose={() => setConfirmation(undefined)}>
        <Button label="Unblock" onPress={() => {
          setConfirmation(undefined);
          if (confirmation.current()) unblock(confirmation.id);
        }} />
      </Dialog>}
    </Screen>
  );
}

const useStyles = themedStyles(() => ({
  blockedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs },
  blockedCopy: { flex: 1 },
}));
