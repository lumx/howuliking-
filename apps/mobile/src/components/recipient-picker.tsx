import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button, TextField } from '@/components/ui';
import { useData } from '@/state';
import { themedStyles, spacing, typography } from '@/theme';

type Props = {
  friendIds: string[];
  groupIds: string[];
  setFriendIds: (value: string[]) => void;
  setGroupIds: (value: string[]) => void;
};

export function RecipientPicker({ friendIds, groupIds, setFriendIds, setGroupIds }: Props) {
  const styles = useStyles();
  const { people, groups } = useData();
  const [search, setSearch] = useState('');
  const query = search.trim().replace(/^@/, '').toLowerCase();
  const visiblePeople = people.filter((person) => `${person.displayName} ${person.username}`.toLowerCase().includes(query));
  const visibleGroups = groups.filter((group) => group.members.length && group.name.toLowerCase().includes(query));
  const recipients = new Set([
    ...people.filter((friend) => friendIds.includes(friend.id)).map((friend) => friend.id),
    ...groups.filter((group) => groupIds.includes(group.id)).flatMap((group) => group.members.map((friend) => friend.id)),
  ]).size;

  function option(id: string, label: string, detail: string, ids: string[], select: (value: string[]) => void) {
    const selected = ids.includes(id);
    return <Pressable key={id} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}
      onPress={() => select(selected ? ids.filter((value) => value !== id) : [...ids, id])}
      style={[styles.option, selected && styles.selected]}>
      <Text style={styles.label}>{label} <Text style={styles.detail}>{detail}</Text></Text>
      <Text style={styles.detail}>{selected ? '✓' : ''}</Text>
    </Pressable>;
  }

  if (!people.length) return <Button label="Add friends" variant="secondary" onPress={() => router.push('/friends')} />;
  return <View>
    <TextField label="Search friends and groups" value={search} onChangeText={setSearch} autoCapitalize="none" />
    <Text style={styles.detail}>{recipients} {recipients === 1 ? 'friend' : 'friends'} selected</Text>
    {visiblePeople.map((friend) => option(friend.id, friend.displayName, `@${friend.username}`, friendIds, setFriendIds))}
    {visibleGroups.map((group) =>
      option(group.id, group.name, `${group.members.length} ${group.members.length === 1 ? 'friend' : 'friends'}`, groupIds, setGroupIds))}
    {!visiblePeople.length && !visibleGroups.length ? <Text style={styles.detail}>No matches.</Text> : null}
  </View>;
}

const useStyles = themedStyles((colors) => ({
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, marginVertical: 3, borderRadius: 12, borderColor: colors.line, borderWidth: 1, backgroundColor: colors.paper },
  selected: { backgroundColor: colors.coralSoft, borderColor: colors.coral },
  label: { ...typography.body, color: colors.ink, flexShrink: 1 },
  detail: { ...typography.caption, color: colors.muted },
}));
