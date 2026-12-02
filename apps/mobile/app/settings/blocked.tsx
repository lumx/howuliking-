import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { PeopleApi, ResponseError } from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { accessDenialStatus, describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { AccountScreen } from '@/components/account-screen';
import { Dialog } from '@/components/dialog';
import { exitScreen } from '@/components/done-button';
import { GalleryBack } from '@/components/gallery-art';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, Card, FieldError, Header, KeyboardLayout, Screen, SearchField } from '@/components/ui';
import { useSettingsStyles } from '@/settings-action';
import { useSession } from '@/state';
import { listRowInsets, spacing, themedStyles, typography, useColors } from '@/theme';
import { PageControls, useDirectory } from '@/use-directory';
import { useFocusedActionScope } from '@/use-focused-action-scope';

export default function BlockedAccounts() {
  const { sessionId } = useSession();
  return (
    <AccountScreen banner="blocked" destination="/settings/blocked" title="Blocked accounts" signInMessage="Sign in to manage blocked accounts."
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
  const refreshing = useRef(false);
  const [confirmation, setConfirmation] = useState<{ id: string; displayName: string; current: () => boolean }>();
  const clearConfirmationOnExit = useCallback(() => () => setConfirmation(undefined), []);
  const { capture } = useFocusedActionScope(undefined, clearConfirmationOnExit);
  const blocks = useDirectory('blocks', search);
  const directory = useRef(blocks);
  useLayoutEffect(() => { directory.current = blocks; }, [blocks]);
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
      setUnblockErrors(errors => ({ ...errors, [id]: problem.message }));
      if (accessDenialStatus(cause) || writeOutcomeUncertain(
        cause instanceof ResponseError ? cause.response.status : undefined,
      )) checking.current.add(id);
    } finally {
      active.current.delete(id);
      setPending(new Set([...active.current, ...checking.current]));
      // A new write can invalidate this read. Recheck once all writes settle.
      while (active.current.size === 0 && checking.current.size && !refreshing.current) {
        refreshing.current = true;
        const version = writeVersion.current;
        await directory.current.refresh();
        refreshing.current = false;
        if (version === writeVersion.current) {
          checking.current.clear();
          setPending(new Set());
        }
      }
    }
  }

  return (
    <Screen accent="blocked">
      <KeyboardLayout>
        <FlatList data={blocks.items} keyExtractor={person => person.id} onEndReached={blocks.more}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={<>
            <GalleryBack onPress={() => exitScreen(router, '/settings')} />
            <Header banner="blocked" title="Blocked accounts" />
            <SearchField label="Search blocked accounts" value={search} onChangeText={setSearch} maxLength={120} />
            <PageControls page={blocks} placement="header" />
          </>}
          ListFooterComponent={<PageControls page={blocks} placement="footer" />}
          ListEmptyComponent={blocks.loading ? <ActivityIndicator accessibilityLabel="Loading blocked accounts" color={colors.action} />
            : blocks.error ? undefined : search.trim() ? <>
              <Text style={styles.detail}>No blocked accounts match your search.</Text>
              <Button label="Clear search" variant="secondary" onPress={() => setSearch('')} />
            </> : <Text style={styles.detail}>You haven’t blocked anyone.</Text>}
          renderItem={({ item: person }) => {
            const error = unblockErrors[person.id];
            return <Card style={layout.blockedCard}>
              <View style={layout.blockedRow}>
                <ProfileAvatar label={person.displayName} assetId={person.avatarId} sessionId={sessionId} size={38} />
                <View style={layout.blockedCopy}>
                  <Text style={styles.name}>{person.displayName}</Text>
                  <Text style={layout.blockedDetail}>@{person.username} · Blocked</Text>
                </View>
              </View>
              {error ? <FieldError message={error} /> : null}
              <Button label="Unblock" accessibilityLabel={`Unblock ${person.displayName}`}
                variant="secondary" busy={pending.has(person.id)} onPress={() => {
                  const current = capture();
                  if (current() && !active.current.has(person.id) && !checking.current.has(person.id)) setConfirmation({ id: person.id, displayName: person.displayName, current });
                }} />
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
  blockedCard: listRowInsets,
  blockedDetail: { ...typography.caption, color: colors.muted },
  blockedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs },
  blockedCopy: { flex: 1, minWidth: 0 },
}));
