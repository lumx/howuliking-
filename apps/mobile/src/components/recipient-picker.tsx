import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Platform, SectionList, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { ChoiceRow } from '@/components/action-row';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, SearchField } from '@/components/ui';
import { api } from '@/api';
import type { AudiencePreview, GroupSummary, Person } from '@howuliking/api-client';
import { useDirectory, PageControls } from '@/use-directory';
import { useData, useSession } from '@/state';
import { spacing, themedStyles, typography } from '@/theme';

type Selection = { friendIds: string[]; groupIds: string[] };
type Choice = Person | GroupSummary;
type Props = Selection & {
  header?: ReactElement;
  expanded?: boolean;
  disabled?: boolean;
  setFriendIds: (value: string[]) => void;
  setGroupIds: (value: string[]) => void;
};

export function useAudience({ friendIds, groupIds }: Selection, roundId?: string, previewEmpty = false) {
  const { sessionId, demoMode } = useSession();
  const { people, groups } = useData();
  const [result, setResult] = useState<{ key: string; value?: AudiencePreview; error?: string }>();
  const [revision, setRevision] = useState(0);
  const key = JSON.stringify([sessionId, roundId, friendIds, groupIds, revision]);
  const selected = useMemo(() => ({ friendIds, groupIds }), [friendIds, groupIds]);
  useFocusEffect(useCallback(() => {
    const request = new AbortController();
    if (demoMode || !sessionId || (!previewEmpty && !selected.friendIds.length && !selected.groupIds.length)) return;
    setResult(undefined);
    const timer = setTimeout(() => {
      void api.clients(sessionId).rounds.previewAudience({ roundId, recipientSelection: selected }, { signal: request.signal })
        .then(value => { if (!request.signal.aborted) setResult({ key, value }); })
        .catch(() => { if (!request.signal.aborted) setResult({ key, error: 'Couldn’t check your audience.' }); });
    }, 120);
    return () => { clearTimeout(timer); request.abort(); };
  }, [key, selected, roundId, sessionId, revision, demoMode, previewEmpty]));
  const retry = () => setRevision(v => v + 1);
  if (demoMode) {
    const ids = new Set(friendIds);
    groups.filter(g => groupIds.includes(g.id)).forEach(g => g.memberIds.forEach(id => ids.add(id)));
    return { state: 'verified' as const, audience: people.filter(p => ids.has(p.id)), remaining: 100, retry };
  }
  if (!previewEmpty && !friendIds.length && !groupIds.length) return { state: 'verified' as const, audience: [], retry };
  const current = result?.key === key ? result : undefined;
  if (current?.error) return { state: 'failed' as const, issue: current.error, retry };
  const value = current?.value;
  if (!value) return { state: 'checking' as const, retry };
  const issue = value.newCount > value.remaining
    ? `You selected ${value.newCount} new friends. There is room for ${value.remaining}.` : undefined;
  return { state: 'verified' as const, audience: issue ? undefined : value.recipients, remaining: value.remaining, issue, retry };
}

export function AudienceCount({ count, remaining }: { count: number; remaining?: number }) {
  const styles = useStyles();
  const available = remaining === undefined ? undefined : remaining - count;
  const message = `Private · ${count} unique ${count === 1 ? 'friend' : 'friends'}`
    + (available === undefined ? '' : ` · Room for ${available} more`);
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  }, [message]);
  return <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text>;
}

export function RecipientPicker({ friendIds, groupIds, setFriendIds, setGroupIds, disabled, header, expanded }: Props) {
  const router = useRouter();
  const styles = useStyles();
  const { sessionId } = useSession();
  const [search, setSearch] = useState('');
  const people = useDirectory('friends', search);
  const groups = useDirectory('groups', search);
  return <View style={expanded ? styles.expanded : styles.picker}>
    <SearchField label="Search friends and groups" value={search} onChangeText={setSearch} maxLength={120} autoCapitalize="none" editable={!disabled} />
    <SectionList<Choice>
      style={expanded ? styles.expanded : styles.list}
      sections={[{ title: 'Saved groups', data: groups.items }, { title: 'Friends', data: people.items }]}
      keyExtractor={item => item.id}
      stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled"
      onEndReached={() => { people.more(); groups.more(); }}
      ListHeaderComponent={header}
      renderSectionHeader={({ section }) => section.title === 'Saved groups' && !section.data.length ? null
        : <Text accessibilityRole="header" style={styles.label}>{section.title}</Text>}
      renderSectionFooter={({ section }) => section.title === 'Saved groups' ? <PageControls page={groups} label="Show more groups" /> : <>
        <PageControls page={people} label="Show more friends" />
        {!people.items.length && !people.loading && !people.error && <Text style={styles.detail}>{search ? 'No matching friends.' : 'No friends yet.'}</Text>}
        {!people.items.length && !people.loading && !people.error && !search && !disabled && <Button label="Add friends" variant="secondary"
          onPress={() => router.push({ pathname: '/friends', params: { view: 'add' } })} />}
      </>}
      renderItem={({ item }) => 'username' in item ? (
        <ChoiceRow label={item.displayName} detail={`@${item.username}`}
          leading={<ProfileAvatar label={item.displayName} assetId={item.avatarId} sessionId={sessionId} />}
          checked={friendIds.includes(item.id)} disabled={disabled} onPress={() => setFriendIds(toggle(friendIds, item.id))} />
      ) : (
        <ChoiceRow label={item.name} detail={`${item.memberCount} ${item.memberCount === 1 ? 'member' : 'members'}`}
          checked={groupIds.includes(item.id)} disabled={disabled || !item.memberCount} onPress={() => setGroupIds(toggle(groupIds, item.id))} />
      )} />
  </View>;
}

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
}

const useStyles = themedStyles((colors) => ({
  expanded: { flex: 1 },
  picker: { flexShrink: 1 },
  list: { maxHeight: 360, flexGrow: 0, flexShrink: 1 },
  label: { ...typography.item, color: colors.ink, marginTop: spacing.sm },
  detail: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
}));
