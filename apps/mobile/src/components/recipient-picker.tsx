import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ChoiceRow } from '@/components/action-row';
import { Button, TextField } from '@/components/ui';
import { useData } from '@/state';
import { themedStyles, typography } from '@/theme';

type Props = {
  friendIds: string[];
  groupIds: string[];
  disabled?: boolean;
  setFriendIds: (value: string[]) => void;
  setGroupIds: (value: string[]) => void;
};

export function RecipientPicker({ friendIds, groupIds, setFriendIds, setGroupIds, disabled }: Props) {
  const router = useRouter();
  const styles = useStyles();
  const { people, groups } = useData();
  const [search, setSearch] = useState('');
  const query = search.trim().replace(/^@/, '').toLowerCase();
  const visiblePeople = useMemo(() => people.filter((person) =>
    `${person.displayName} ${person.username}`.toLowerCase().includes(query)), [people, query]);
  const visibleGroups = useMemo(() => groups.filter((group) =>
    group.members.length && group.name.toLowerCase().includes(query)), [groups, query]);
  const friends = useMemo(() => new Set(friendIds), [friendIds]);
  const selectedGroups = useMemo(() => new Set(groupIds), [groupIds]);
  const recipients = useMemo(() => new Set([
    ...people.filter((friend) => friends.has(friend.id)).map((friend) => friend.id),
    ...groups.filter((group) => selectedGroups.has(group.id)).flatMap((group) => group.members.map((friend) => friend.id)),
  ]).size, [friends, groups, people, selectedGroups]);

  if (!people.length) return <Button label="Add friends" variant="secondary" disabled={disabled} onPress={() => router.push('/friends')} />;
  return <View>
    <TextField label="Search friends and groups" value={search} onChangeText={setSearch} autoCapitalize="none" editable={!disabled} />
    <Text style={styles.detail}>{recipients} {recipients === 1 ? 'friend' : 'friends'} selected</Text>
    {visiblePeople.map((friend) => (
      <ChoiceRow key={friend.id} label={friend.displayName} detail={`@${friend.username}`}
        checked={friends.has(friend.id)} disabled={disabled} onPress={() => setFriendIds(toggle(friendIds, friends.has(friend.id), friend.id))} />
    ))}
    {visibleGroups.map((group) => (
      <ChoiceRow key={group.id} label={group.name} detail={`${group.members.length} ${group.members.length === 1 ? 'friend' : 'friends'}`}
        checked={selectedGroups.has(group.id)} disabled={disabled} onPress={() => setGroupIds(toggle(groupIds, selectedGroups.has(group.id), group.id))} />
    ))}
    {!visiblePeople.length && !visibleGroups.length ? <Text style={styles.detail}>No matches.</Text> : null}
  </View>;
}

function toggle(ids: string[], selected: boolean, id: string) {
  return selected ? ids.filter((value) => value !== id) : [...ids, id];
}

const useStyles = themedStyles((colors) => ({
  detail: { ...typography.caption, color: colors.muted },
}));
