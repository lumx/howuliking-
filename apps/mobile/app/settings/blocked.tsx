import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { PeopleApi, ResponseError } from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { accessDenialStatus, writeOutcomeUncertain } from '@/api-errors';
import { AccountScreen } from '@/components/account-screen';
import { exitScreen } from '@/components/done-button';
import { GalleryBack } from '@/components/gallery-art';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, Card, Header, Notice, Screen, SearchField } from '@/components/ui';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';
import { spacing, themedStyles, useColors } from '@/theme';
import { PageControls, useDirectory } from '@/use-directory';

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

  function confirmUnblock(id: string, displayName: string) {
    Alert.alert(`Unblock ${displayName}?`, 'Either of you can send a new friend request after unblocking.', [
      { text: 'Keep blocked', style: 'cancel' },
      { text: 'Unblock', onPress: () => unblock(id) },
    ]);
  }

  return (
    <Screen>
      <GalleryBack onPress={() => exitScreen(router, '/settings')} />
      <Header title="Blocked accounts" />
      <SearchField label="Search blocked accounts" value={search} onChangeText={setSearch} maxLength={120} />
      <FlatList data={blocks.items} keyExtractor={person => person.id} onEndReached={blocks.more}
        keyboardShouldPersistTaps="handled"
        ListFooterComponent={<PageControls page={blocks} />}
        ListEmptyComponent={blocks.loading ? <ActivityIndicator accessibilityLabel="Loading blocked accounts" color={colors.action} />
          : blocks.error ? undefined : <Text style={styles.detail}>{search.trim() ? 'No blocked accounts match your search.' : 'You haven’t blocked anyone.'}</Text>}
        renderItem={({ item: person }) => (
          <Card>
            <View style={layout.blockedRow}>
              <ProfileAvatar label={person.displayName} assetId={person.avatarId} sessionId={sessionId} size={38} />
              <View style={layout.blockedCopy}>
                <Text style={styles.name}>{person.displayName}</Text>
                <Text style={styles.detail}>@{person.username} · Blocked</Text>
              </View>
            </View>
            {unblockError?.id === person.id ? <Notice message={unblockError.message} /> : null}
            <Button label="Unblock" accessibilityLabel={`Unblock ${person.displayName}`}
              variant="secondary" disabled={busy} onPress={() => confirmUnblock(person.id, person.displayName)} />
          </Card>
        )} />
    </Screen>
  );
}

const useStyles = themedStyles(() => ({
  blockedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs },
  blockedCopy: { flex: 1 },
}));
