import { RoundsApi } from '@howuliking/api-client';
import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, SectionList, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Button, ChoiceRow, Divider, SearchEmpty, SearchField, useKeyboardVisible } from '@/design-system/ui';
import { TermsRecovery } from '@/features/account/terms-consent';
import { ProfileAvatar } from '@/features/profile/profile-avatar';
import { createApiConfiguration } from '@/api';
import type { AudiencePreview, GroupSummary, Person } from '@howuliking/api-client';
import { useDirectory, PageControls } from '@/use-directory';
import { useDemoData, useSession } from '@/state';
import { spacing, themedStyles, typography, useColors } from '@/design-system/tokens';

type Selection = { friendIds: string[]; groupIds: string[] };
type Choice = Person | GroupSummary;
type Props = Selection & {
  audience?: readonly Pick<Person, 'id' | 'displayName' | 'username'>[];
  reviewing: boolean;
  intro?: ReactElement;
  header?: ReactElement;
  footer?: ReactElement;
  expanded?: boolean;
  disabled?: boolean;
  chooseIndividually?: (ids: string[]) => void;
  setFriendIds: (value: string[]) => void;
  setGroupIds: (value: string[]) => void;
};

export function useAudience({ friendIds, groupIds }: Selection, roundId?: string, previewEmpty = false) {
  const { sessionId, demoMode, user } = useSession();
  const terms = user?.acceptedTermsVersion;
  const { people, groups } = useDemoData();
  const [result, setResult] = useState<{ key: string; value?: AudiencePreview; error?: string }>();
  const [revision, setRevision] = useState(0);
  const key = useMemo(() => demoMode ? '' : JSON.stringify([sessionId, terms, roundId, friendIds, groupIds, revision]),
    [demoMode, sessionId, terms, roundId, friendIds, groupIds, revision]);
  const selected = useMemo(() => ({ friendIds, groupIds }), [friendIds, groupIds]);
  useFocusEffect(useCallback(() => {
    if (demoMode || !sessionId || (!previewEmpty && !selected.friendIds.length && !selected.groupIds.length)) return;
    const request = new AbortController();
    setResult(undefined);
    const timer = setTimeout(() => {
      void new RoundsApi(createApiConfiguration({ sessionId })).previewAudience({ roundId, recipientSelection: selected }, { signal: request.signal })
        .then(value => { if (!request.signal.aborted) setResult({ key, value }); })
        .catch(() => { if (!request.signal.aborted) setResult({ key, error: 'Couldn’t confirm the selected friends.' }); });
    }, 120);
    return () => { clearTimeout(timer); request.abort(); };
  }, [key, selected, roundId, sessionId, demoMode, previewEmpty]));
  const retry = () => setRevision(v => v + 1);
  const demoAudience = useMemo(() => {
    if (!demoMode) return;
    const ids = new Set(friendIds);
    const selectedGroups = new Set(groupIds);
    for (const group of groups) {
      if (selectedGroups.has(group.id)) group.memberIds.forEach(id => ids.add(id));
    }
    return people.filter(person => ids.has(person.id));
  }, [demoMode, friendIds, groupIds, groups, people]);
  if (demoAudience) return { state: 'verified' as const, audience: demoAudience, remaining: 100, retry };
  if (!previewEmpty && !friendIds.length && !groupIds.length) return { state: 'verified' as const, audience: [], retry };
  const current = result?.key === key ? result : undefined;
  if (current?.error) return { state: 'failed' as const, issue: current.error, retry };
  const value = current?.value;
  if (!value) return { state: 'checking' as const, retry };
  const issue = value.newCount > value.remaining
    ? `You selected ${value.newCount} new friends. There is room for ${value.remaining}.` : undefined;
  return { state: 'verified' as const, audience: issue ? undefined : value.recipients, remaining: value.remaining, issue, retry };
}

export function AudienceCount({ count, remaining, reviewing, checking, onToggle, disabled }: {
  count?: number; remaining?: number; reviewing: boolean; checking: boolean; onToggle?: () => void; disabled?: boolean;
}) {
  const styles = useStyles();
  const available = remaining === undefined || count === undefined ? undefined : remaining - count;
  const capacity = available === 0 ? ' · Invite limit reached'
    : available !== undefined && available > 0 && available <= 10 ? ` · Room for ${available} more` : '';
  const message = checking ? 'Checking friends…' : count === undefined ? 'Review selection'
    : count === 0 ? 'Select at least one friend.' : `${count} selected${capacity}`;
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  }, [message]);
  if (onToggle) return <Button variant={reviewing ? 'ghost' : 'primary'} disabled={disabled || (!reviewing && (checking || !count))} onPress={onToggle}
    label={reviewing ? 'Back to selection' : checking ? 'Checking friends…' : count ? `Review ${count} ${count === 1 ? 'friend' : 'friends'}${capacity}` : 'Review selection'} />;
  return <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text>;
}

export function RecipientPicker({ reviewing, chooseIndividually, audience, friendIds, groupIds, setFriendIds, setGroupIds, disabled, intro, header, footer, expanded }: Props) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { sessionId } = useSession();
  const [search, setSearch] = useState('');
  const typing = useKeyboardVisible(!reviewing && !!intro);
  const people = useDirectory('friends', search);
  const groups = useDirectory('groups', search);
  const showPeople = people.setVisible;
  const showGroups = groups.setVisible;
  const onVisible = useCallback(({ viewableItems }: { viewableItems: { item: Choice; index?: number | null }[] }) => {
    const ids = viewableItems.flatMap(({ item, index }) => index == null ? [] : [item.id]);
    showPeople(ids);
    showGroups(ids);
  }, [showGroups, showPeople]);
  const searching = Boolean(search.trim());
  const included = useMemo(() => new Set(groupIds.length ? audience?.map(person => person.id) : []), [audience, groupIds.length]);
  const selectedGroup = groupIds.length === 1 ? groups.items.find(group => group.id === groupIds[0]) : undefined;
  const noFriends = !people.loading && !people.error && !people.items.length && !people.hasMore;
  const noGroups = !groups.loading && !groups.error && !groups.items.length && !groups.hasMore;
  // Directory pages disappear while searching. Retain labels only, never eligibility.
  const [labels, setLabels] = useState(() => new Map<string, string>());
  function remember(id: string, label: string) {
    setLabels(previous => new Map(previous).set(id, label));
  }

  function changeSearch(value: string) {
    if (selectedGroup && labels.get(selectedGroup.id) !== selectedGroup.name) {
      remember(selectedGroup.id, selectedGroup.name);
    }
    setSearch(value);
  }

  function removeRecipient(id: string) {
    if (!groupIds.length) return setFriendIds(toggle(friendIds, id));
    if (!audience || !chooseIndividually) return;
    const others = audience.filter(friend => friend.id !== id);
    setLabels(new Map(others.map(friend => [friend.id, `${friend.displayName} · @${friend.username}`])));
    chooseIndividually(others.map(friend => friend.id));
  }

  const groupName = selectedGroup?.name ?? (groupIds.length === 1 ? labels.get(groupIds[0]) : undefined);
  const recipientDetail = (username: string, viaGroup: boolean) =>
    viaGroup ? `@${username} · ${groupName ?? 'Via group'}` : `@${username}`;

  if (groups.termsRequired || people.termsRequired) return <View style={expanded ? styles.expanded : styles.list}>
    {intro}
    <TermsRecovery />
  </View>;

  if (reviewing) {
    const eligible = new Set(audience?.map(friend => friend.id));
    const unavailable = friendIds.filter(id => !eligible.has(id));
    return <SectionList key="review" style={expanded ? styles.expanded : styles.list}
      sections={[{ data: audience ?? [] }]} keyExtractor={friend => friend.id} keyboardShouldPersistTaps="handled"
      ItemSeparatorComponent={Divider} ListFooterComponent={footer} ListHeaderComponent={<>
        {intro}
        {header}
        {unavailable.map((id, index) => <ChoiceRow key={id} checked label={labels.get(id) ?? `Selected friend ${index + 1}`}
          detail={audience ? 'Cannot receive this invite · Tap to remove' : 'Not confirmed · Tap to remove'}
          disabled={disabled} onPress={() => setFriendIds(toggle(friendIds, id))} />)}
        {!expanded && !!audience?.length && <Text style={styles.label}>{audience.length} {audience.length === 1 ? 'friend' : 'friends'}</Text>}
        {!!audience?.length && groupIds.length > 0 && <Text style={styles.detail}>Your saved groups won’t change.</Text>}
        {audience?.length === 0 && <Text style={styles.detail}>No eligible friends selected.</Text>}
      </>} renderItem={({ item }) => <ChoiceRow label={item.displayName} detail={recipientDetail(item.username, groupIds.length > 0 && !friendIds.includes(item.id))}
        leading={<ProfileAvatar label={item.displayName} sessionId={sessionId} />}
        checked disabled={disabled || (groupIds.length > 0 && !chooseIndividually)} onPress={() => removeRecipient(item.id)} />} />;
  }
  return (
    <SectionList<Choice>
      onViewableItemsChanged={onVisible}
      style={expanded ? styles.expanded : styles.list}
      sections={[{ title: 'Saved groups', data: groups.items }, { title: 'Friends', data: people.items }]}
      ItemSeparatorComponent={Divider}
      keyExtractor={item => item.id}
      stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled"
      onEndReached={() => { people.more(); groups.more(); }}
      ListHeaderComponent={<>
        {!typing && intro}
        <SearchField wrapLabel label="Search friends and groups" value={search} onChangeText={changeSearch} maxLength={120} autoCapitalize="none" editable={!disabled} />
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
        if ('username' in item) {
          const selected = friendIds.includes(item.id);
          const viaGroup = !selected && included.has(item.id);
          return <ChoiceRow label={item.displayName} detail={recipientDetail(item.username, viaGroup)}
            leading={<ProfileAvatar label={item.displayName} assetId={item.avatarId} sessionId={sessionId} />}
            checked={selected || viaGroup} disabled={disabled} onPress={() => {
              if (included.has(item.id)) return removeRecipient(item.id);
              if (!selected) remember(item.id, `${item.displayName} · @${item.username}`);
              setFriendIds(toggle(friendIds, item.id));
            }} />;
        }
        const checked = groupIds.includes(item.id);
        return <ChoiceRow label={item.name} detail={`${item.memberCount} ${item.memberCount === 1 ? 'member' : 'members'}`}
          checked={checked} disabled={disabled || (!checked && item.memberCount === 0)} onPress={() => {
            if (!checked) remember(item.id, item.name);
            setGroupIds(toggle(groupIds, item.id));
          }} />;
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
