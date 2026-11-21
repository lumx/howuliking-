import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ChoiceRow } from '@/components/action-row';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, Notice, TextField } from '@/components/ui';
import { type ListStatus, useData, useSession } from '@/state';
import { spacing, themedStyles, typography } from '@/theme';

const pageSize = 20;

type Selection = { friendIds: string[]; groupIds: string[] };
type Props = Selection & {
  disabled?: boolean;
  onOpenFriends?: () => void;
  setFriendIds: (value: string[]) => void;
  setGroupIds: (value: string[]) => void;
};

export function useAudience({ friendIds, groupIds }: Selection) {
  const { people, groups, listStatus } = useData();
  return useMemo(() => {
    if (listStatus.friends !== 'ready' || (groupIds.length && listStatus.groups !== 'ready')) return undefined;
    const selected = new Set(friendIds);
    for (const group of groups) {
      if (groupIds.includes(group.id)) {
        for (const member of group.memberIds) selected.add(member);
      }
    }
    return people.filter((friend) => selected.has(friend.id));
  }, [people, groups, listStatus, friendIds, groupIds]);
}

export function RecipientPicker({ friendIds, groupIds, setFriendIds, setGroupIds, onOpenFriends, disabled }: Props) {
  const router = useRouter();
  const styles = useStyles();
  const { sessionId } = useSession();
  const { people, groups, listStatus, refresh } = useData();
  const [search, setSearch] = useState('');
  const [peopleLimit, setPeopleLimit] = useState(pageSize);
  const [groupLimit, setGroupLimit] = useState(pageSize);
  function searchFor(value: string) {
    setSearch(value);
    setPeopleLimit(pageSize);
    setGroupLimit(pageSize);
  }
  const query = search.trim().replace(/^@/, '').toLowerCase();
  const friendsReady = listStatus.friends === 'ready';
  const groupsReady = listStatus.groups === 'ready';
  const visiblePeople = people.filter((person) =>
    `${person.displayName} ${person.username}`.toLowerCase().includes(query));
  const visibleGroups = groups.filter((group) =>
    (friendsReady ? group.members : group.memberIds).length && group.name.toLowerCase().includes(query));

  return <View>
    <TextField label="Search friends and groups" value={search} onChangeText={searchFor} autoCapitalize="none" editable={!disabled} />
    <Text accessibilityRole="header" style={styles.label}>Friends</Text>
    <ListFeedback name="friends" status={listStatus.friends} empty={!visiblePeople.length}
      emptyMessage={query ? 'No matching friends.' : 'No friends yet.'} retry={() => void refresh('friends')} />
    {friendsReady && visiblePeople.slice(0, peopleLimit).map((friend) => (
      <ChoiceRow key={friend.id} label={friend.displayName} detail={`@${friend.username}`}
        leading={<ProfileAvatar label={friend.displayName} assetId={friend.avatarId} sessionId={sessionId} />}
        checked={friendIds.includes(friend.id)} disabled={disabled} onPress={() => setFriendIds(toggle(friendIds, friend.id))} />
    ))}
    {friendsReady && visiblePeople.length > peopleLimit && <Button label="Show more friends" variant="ghost"
      disabled={disabled} onPress={() => setPeopleLimit((limit) => limit + pageSize)} />}
    {friendsReady && !people.length && !query && !disabled
      ? <Button label="Add friends" variant="secondary" disabled={disabled} onPress={() => {
        onOpenFriends?.();
        router.push('/friends');
      }} /> : null}
    <Text accessibilityRole="header" style={styles.label}>Groups</Text>
    <ListFeedback name="groups" status={listStatus.groups} empty={!visibleGroups.length}
      emptyMessage={query ? 'No matching groups.' : 'No groups with friends yet.'} retry={() => void refresh('groups')} />
    {groupsReady && visibleGroups.slice(0, groupLimit).map((group) => (
      <ChoiceRow key={group.id} label={group.name} detail={friendsReady ? `${group.members.length} ${group.members.length === 1 ? 'friend' : 'friends'}` : undefined}
        checked={groupIds.includes(group.id)} disabled={disabled || !friendsReady} onPress={() => setGroupIds(toggle(groupIds, group.id))} />
    ))}
    {groupsReady && visibleGroups.length > groupLimit && <Button label="Show more groups" variant="ghost"
      disabled={disabled} onPress={() => setGroupLimit((limit) => limit + pageSize)} />}
  </View>;
}

function ListFeedback({ name, status, empty, emptyMessage, retry }: {
  name: string; status: ListStatus; empty: boolean; emptyMessage: string; retry: () => void;
}) {
  const styles = useStyles();
  if (status === 'error') return <Notice message={`Couldn’t load ${name}.`}
    action={{ label: `Retry loading ${name}`, onPress: retry }} />;
  if (status === 'loading' || empty) return <Text accessibilityLiveRegion="polite" style={styles.detail}>
    {status === 'loading' ? `Loading ${name}…` : emptyMessage}
  </Text>;
  return null;
}

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
}

const useStyles = themedStyles((colors) => ({
  label: { ...typography.item, color: colors.ink, marginTop: spacing.sm },
  detail: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
}));
