import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { addNetworkStateListener } from 'expo-network';
import { PeopleApi, ResponseError } from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { accessDenialStatus, describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { AccountScreen } from '@/features/account/account-screen';
import {
  Button, Card, Dialog, Divider, KeyboardLayout, Notice, Screen, ScreenHeader, SearchEmpty,
  SearchField,
} from '@/design-system/ui';
import { exitScreen } from '@/features/navigation/done-button';
import { ProfileAvatar } from '@/features/profile/profile-avatar';
import { useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';
import { listRowInsets, spacing, themedStyles, typography, useColors } from '@/design-system/tokens';
import { PageControls, useDirectory } from '@/use-directory';
import { useFocusedActionScope } from '@/use-focused-action-scope';

export default function BlockedAccounts() {
  const { sessionId } = useSession();
  return (
    <AccountScreen requiresTerms banner="blocked" destination="/settings/blocked" title="Blocked accounts" signInMessage="Sign in to manage blocked accounts."
      exitLabel="Back" exitFallback="/settings">
      <BlockedDirectory key={sessionId} />
    </AccountScreen>
  );
}

function BlockedDirectory() {
  const router = useRouter();
  const styles = useSettingsStyles();
  const layout = useStyles();
  const colors = useColors();
  const { sessionId } = useSession();
  const [search, setSearch] = useState('');
  const [unblockErrors, setUnblockErrors] = useState<Partial<Record<string, string>>>({});
  const active = useRef(new Set<string>());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const checking = useRef(new Set<string>());
  const writeVersion = useRef(0);
  const [confirmation, setConfirmation] = useState<{ id: string; displayName: string; current: () => boolean }>();
  const clearConfirmationOnExit = useCallback(() => () => setConfirmation(undefined), []);
  const { capture } = useFocusedActionScope(undefined, clearConfirmationOnExit);
  const onRefresh = useCallback((committed: Promise<boolean>) => {
    if (active.current.size || !checking.current.size) return;
    const version = writeVersion.current;
    void committed.then(saved => {
      if (!saved || version !== writeVersion.current) return;
      const checked = [...checking.current];
      checking.current.clear();
      setPending(new Set());
      setUnblockErrors(errors => {
        const next = { ...errors };
        for (const id of checked) delete next[id];
        return next;
      });
    });
  }, []);
  const blocks = useDirectory('blocks', search, true, undefined, { onRefresh });
  const directory = useRef(blocks);
  useLayoutEffect(() => { directory.current = blocks; }, [blocks]);
  useFocusEffect(useCallback(() => {
    const network = addNetworkStateListener(state => {
      if (state.isConnected && !active.current.size && checking.current.size) void directory.current.refresh();
    });
    return () => network.remove();
  }, []));
  const people = useMemo(() => new PeopleApi(createApiConfiguration({ sessionId })), [sessionId]);

  async function unblock(id: string) {
    if (active.current.has(id) || checking.current.has(id)) return;
    writeVersion.current++;
    active.current.add(id);
    setPending(new Set([...active.current, ...checking.current]));
    setUnblockErrors(errors => ({ ...errors, [id]: undefined }));
    try {
      await people.unblockPerson({ id });
      directory.current.remove(id);
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t unblock this account. Try again.');
      const mustCheck = accessDenialStatus(cause) || writeOutcomeUncertain(
        cause instanceof ResponseError ? cause.response.status : undefined,
      );
      if (mustCheck) checking.current.add(id);
      setUnblockErrors(errors => ({ ...errors, [id]: mustCheck
        ? 'Couldn’t confirm whether this account is still blocked.' : problem.message }));
    } finally {
      active.current.delete(id);
      setPending(new Set([...active.current, ...checking.current]));
      if (!active.current.size && checking.current.size) void directory.current.refresh();
    }
  }

  return (
    <Screen accent="blocked">
      <KeyboardLayout>
        <FlatList data={blocks.items} keyExtractor={person => person.id} onEndReached={blocks.more}
          ItemSeparatorComponent={Divider} keyboardShouldPersistTaps="handled"
          ListHeaderComponent={<>
            <ScreenHeader banner="blocked" title="Blocked accounts"
              back={{ onPress: () => exitScreen(router, '/settings') }} />
            {(blocks.items.length > 0 || search.length > 0 || blocks.loading) &&
              <SearchField label="Search blocked accounts" value={search} onChangeText={setSearch} maxLength={120} />}
            <PageControls page={blocks} placement="header" />
            {blocks.items.length > 0 && <Divider />}
          </>}
          ListFooterComponent={<PageControls page={blocks} placement="footer" />}
          ListEmptyComponent={blocks.loading ? <ActivityIndicator accessibilityLabel="Loading blocked accounts" color={colors.action} />
            : blocks.error ? undefined : search.trim()
              ? <SearchEmpty message="No blocked accounts match your search." onClear={() => setSearch('')} />
              : <Text style={styles.detail}>You haven’t blocked anyone.</Text>}
          renderItem={({ item: person }) => {
            const error = unblockErrors[person.id];
            const needsCheck = checking.current.has(person.id);
            return <Card style={layout.blockedCard}>
              <View style={layout.blockedRow}>
                <ProfileAvatar label={person.displayName} assetId={person.avatarId} sessionId={sessionId} size={38} />
                <View style={layout.blockedCopy}>
                  <Text style={styles.name}>{person.displayName}</Text>
                  <Text style={layout.blockedDetail}>@{person.username} · Blocked</Text>
                </View>
              </View>
              {needsCheck ? <Button label="Check status" accessibilityLabel={`Check block status for ${person.displayName}`}
                compact variant="secondary" busy={blocks.loading} onPress={() => { void blocks.refresh(); }} />
                : <Button label="Unblock" accessibilityLabel={`Unblock ${person.displayName}`}
                compact variant="secondary" busy={pending.has(person.id)} onPress={() => {
                  const current = capture();
                  if (current() && !active.current.has(person.id) && !checking.current.has(person.id)) setConfirmation({ id: person.id, displayName: person.displayName, current });
                }} />}
              {error ? <Notice persistent message={error} /> : null}
            </Card>;
          }} />
      </KeyboardLayout>
      {confirmation && <Dialog title={`Unblock ${confirmation.displayName}?`}
        message="Either of you can send a new friend request after unblocking."
        closeLabel="Keep blocked" onClose={() => setConfirmation(undefined)}>
        <Button label="Unblock" onPress={() => {
          setConfirmation(undefined);
          if (confirmation.current()) void unblock(confirmation.id);
        }} />
      </Dialog>}
    </Screen>
  );
}

const useStyles = themedStyles(colors => ({
  blockedCard: { ...listRowInsets, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  blockedDetail: { ...typography.caption, color: colors.muted },
  blockedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexGrow: 1, flexBasis: 176 },
  blockedCopy: { flex: 1, minWidth: 0 },
}));
