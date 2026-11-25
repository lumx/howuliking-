import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Text } from 'react-native';
import { PeopleApi } from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { AccountScreen } from '@/components/account-screen';
import { DoneButton } from '@/components/done-button';
import { Button, Card, Header, Notice, Screen, SearchField } from '@/components/ui';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';
import { useColors } from '@/theme';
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
  const styles = useSettingsStyles();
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
    }, (message) => setUnblockError({ id, message }));
  }

  return (
    <Screen>
      <Header title="Blocked accounts" right={<DoneButton label="Back" fallback="/settings" />} />
      <SearchField label="Search blocked accounts" value={search} onChangeText={setSearch} maxLength={120} />
      <FlatList data={blocks.items} keyExtractor={person => person.id} onEndReached={blocks.more}
        keyboardShouldPersistTaps="handled"
        ListFooterComponent={<PageControls page={blocks} />}
        ListEmptyComponent={blocks.loading ? <ActivityIndicator accessibilityLabel="Loading blocked accounts" color={colors.action} />
          : blocks.error ? undefined : <Text style={styles.detail}>No blocked accounts found.</Text>}
        renderItem={({ item: person }) => (
          <Card>
            <Text style={styles.name}>{person.displayName}</Text>
            <Text style={styles.detail}>@{person.username}</Text>
            {unblockError?.id === person.id ? <Notice message={unblockError.message} /> : null}
            <Button label="Unblock" accessibilityLabel={`Unblock ${person.displayName}`}
              variant="secondary" disabled={busy} onPress={() => unblock(person.id)} />
          </Card>
        )} />
    </Screen>
  );
}
