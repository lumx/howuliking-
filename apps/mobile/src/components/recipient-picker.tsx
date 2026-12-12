import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, SectionList, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { ChoiceRow } from '@/components/action-row';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, Divider, SearchEmpty, SearchField } from '@/components/ui';
import { api } from '@/api';
import type { AudiencePreview, GroupSummary, Person } from '@howuliking/api-client';
import { useDirectory, PageControls } from '@/use-directory';
import { useData, useSession } from '@/state';
import { spacing, themedStyles, typography, useColors } from '@/theme';

type Selection = { friendIds: string[]; groupIds: string[] };
type Choice = Person | GroupSummary;
type Props = Selection & {
  intro?: ReactElement;
  header?: ReactElement;
  footer?: ReactElement;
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
  }, [key, selected, roundId, sessionId, demoMode, previewEmpty]));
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
  const capacity = available === 0 ? ' · Audience limit reached'
    : available !== undefined && available > 0 && available <= 10 ? ` · Room for ${available} more` : '';
  const message = `Private · ${count} selected${capacity}`;
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  }, [message]);
  return <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text>;
}

export function RecipientPicker({ friendIds, groupIds, setFriendIds, setGroupIds, disabled, intro, header, footer, expanded }: Props) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { sessionId } = useSession();
  const [search, setSearch] = useState('');
  const people = useDirectory('friends', search);
  const groups = useDirectory('groups', search);
  const searching = Boolean(search.trim());
  const noFriends = !people.loading && !people.error && !people.items.length && !people.hasMore;
  const noGroups = !groups.loading && !groups.error && !groups.items.length && !groups.hasMore;
  return (
    <SectionList<Choice>
      style={expanded ? styles.expanded : styles.list}
      sections={[{ title: 'Saved groups', data: groups.items }, { title: 'Friends', data: people.items }]}
      ItemSeparatorComponent={Divider}
      keyExtractor={item => item.id}
      stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled"
      onEndReached={() => { people.more(); groups.more(); }}
      ListHeaderComponent={<>
        {intro}
        <SearchField label="Search friends and groups" value={search} onChangeText={setSearch} maxLength={120} autoCapitalize="none" editable={!disabled} />
        {header}
      </>}
      ListFooterComponent={<>
        {searching && noFriends && noGroups && <SearchEmpty message="No matching friends or groups."
          disabled={disabled} onClear={() => setSearch('')} />}
        {footer}
      </>}
      ListFooterComponentStyle={footer ? styles.footerSpacing : undefined}
      renderSectionHeader={({ section }) => (section.title === 'Saved groups' && !section.data.length && !groups.error)
        || (section.title === 'Friends' && searching && noFriends) ? null
        : <View style={styles.section}>
          {section.data.length > 0 && <Divider />}
          <Text accessibilityRole="header" style={styles.label}>{section.title}</Text>
        </View>}
      renderSectionFooter={({ section }) => section.title === 'Saved groups' ? <>
        <PageControls page={groups} label="Show more groups" section />
        {groups.loading && !groups.items.length && !people.loading && <ActivityIndicator accessibilityLabel="Loading groups" color={colors.action} />}
      </> : <>
        <PageControls page={people} label="Show more friends" section />
        {people.loading && !people.items.length ? <ActivityIndicator accessibilityLabel="Loading friends" color={colors.action} />
          : !searching && noFriends && <>
            <Text style={styles.detail}>No friends yet.</Text>
            {!disabled && <Button label="Add friends" variant="secondary"
              onPress={() => router.push({ pathname: '/friends', params: { view: 'add' } })} />}
          </>}
      </>}
      renderItem={({ item }) => {
        if ('username' in item) return <ChoiceRow label={item.displayName} detail={`@${item.username}`}
          leading={<ProfileAvatar label={item.displayName} assetId={item.avatarId} sessionId={sessionId} />}
          checked={friendIds.includes(item.id)} disabled={disabled} onPress={() => setFriendIds(toggle(friendIds, item.id))} />;
        const checked = groupIds.includes(item.id);
        return <ChoiceRow label={item.name} detail={`${item.memberCount} ${item.memberCount === 1 ? 'member' : 'members'}`}
          checked={checked} disabled={disabled || (!checked && item.memberCount === 0)} onPress={() => setGroupIds(toggle(groupIds, item.id))} />;
      }} />
  );
}

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
}

const useStyles = themedStyles((colors) => ({
  expanded: { flex: 1 },
  list: { maxHeight: 360, flexGrow: 0, flexShrink: 1 },
  footerSpacing: { paddingBottom: spacing.md },
  section: { gap: spacing.sm, paddingBottom: spacing.sm },
  label: { ...typography.section, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
}));
