import { useCallback, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import type { GroupSummary } from '@howuliking/api-client';
import { ActionFooter, Button, Divider, ErrorState, LoadingState, Header, Screen } from '@/design-system/ui';
import { api, isApiSessionCurrent } from '@/api';
import { describeApiError } from '@/api-errors';
import { GalleryBack } from '@/design-system/art';
import { ProfileAvatar } from '@/features/profile/profile-avatar';
import { useFocusedReload } from '@/use-focused-reload';
import { useData, useSession } from '@/state';
import { PageControls, useDirectory } from '@/use-directory';
import { memberCount } from './group-actions';
import { useStyles } from './styles';

export function GroupRoster({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (group: GroupSummary) => void }) {
  const { sessionId, demoMode } = useSession();
  const { groups } = useData();
  const styles = useStyles();
  const [group, setGroup] = useState<GroupSummary>();
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const retry = useFocusedReload(useCallback(() => {
    if (demoMode || !sessionId) return;
    const request = new AbortController();
    const current = () => !request.signal.aborted && isApiSessionCurrent(sessionId);
    setGroup(undefined);
    setError('');
    setUnavailable(false);
    void api.clients(sessionId).groups.getGroup({ id }, { signal: request.signal }).then(value => {
      if (current()) setGroup({ id: value.id, name: value.name, memberCount: value.memberIds.length });
    }).catch(async cause => {
      const failure = await describeApiError(cause, 'Couldn’t load this group. Try again.');
      if (!current()) return;
      if (failure.status === 403 || failure.status === 404) setUnavailable(true);
      else setError(failure.message);
    });
    return () => {
      request.abort();
      setGroup(undefined);
    };
  }, [demoMode, id, sessionId]));

  const demoGroup = demoMode ? groups.find(value => value.id === id) : undefined;
  const current = demoGroup ? { id, name: demoGroup.name, memberCount: demoGroup.members.length } : group;
  const members = useDirectory('friends', '', Boolean(current), id, { membersOnly: true });
  const count = !current || members.loading || members.hasMore || members.error ? current?.memberCount : members.items.length;

  return <Screen accent="groups">
    <GalleryBack onPress={onClose} />
    <FlatList onViewableItemsChanged={members.onViewableItemsChanged} data={members.items} keyExtractor={person => person.id} ItemSeparatorComponent={Divider}
      onEndReached={members.more} contentContainerStyle={styles.content}
      ListHeaderComponent={<>
        <Header banner="groups" title={current?.name ?? 'Group'} subtitle={count === undefined ? undefined : memberCount(count)} />
        {!unavailable && !error && <PageControls page={members} placement="header" section />}
      </>}
      renderItem={({ item }) => <View style={styles.member}>
        <ProfileAvatar label={item.displayName} assetId={item.avatarId} sessionId={sessionId} size={38} />
        <View style={styles.tileCopy}>
          <Text style={styles.memberName}>{item.displayName}</Text>
          <Text style={styles.detail}>@{item.username}</Text>
        </View>
      </View>}
      ListFooterComponent={<>
        {unavailable ? <ErrorState message="This group is no longer available."
          action={{ label: 'Back to Groups', onPress: onClose }} />
          : error ? <ErrorState message={error} action={{ label: 'Retry', onPress: retry }} />
          : (!current || members.loading) && <LoadingState message="Loading members" />}
        {!unavailable && !error && <PageControls page={members} label="Load more members" placement="footer" section />}
        {current && <View style={styles.actions}>
          <ActionFooter><Button label="Edit group" variant="secondary" onPress={() => onEdit(current)} /></ActionFooter>
        </View>}
      </>}
    />
  </Screen>;
}
