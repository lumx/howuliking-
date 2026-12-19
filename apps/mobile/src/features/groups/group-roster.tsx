import { FlatList, Text, View } from 'react-native';
import type { GroupSummary } from '@howuliking/api-client';
import { ActionFooter, Button, Divider, ErrorState, LoadingState, Header, Screen } from '@/design-system/ui';
import { GalleryBack } from '@/design-system/art';
import { ProfileAvatar } from '@/features/profile/profile-avatar';
import { useSession } from '@/state';
import { PageControls, useDirectory } from '@/use-directory';
import { memberCount } from './group-actions';
import { useStyles } from './styles';

export function GroupRoster({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (group: GroupSummary) => void }) {
  const { sessionId } = useSession();
  const styles = useStyles();
  const members = useDirectory('friends', '', true, id, { membersOnly: true });
  const current = members.group;
  const unavailable = members.unavailable && !members.termsRequired;

  return <Screen accent="groups">
    <GalleryBack onPress={onClose} />
    <FlatList onViewableItemsChanged={members.onViewableItemsChanged} data={members.items} keyExtractor={person => person.id} ItemSeparatorComponent={Divider}
      onEndReached={members.more} contentContainerStyle={styles.content}
      ListHeaderComponent={<>
        <Header banner="groups" title={current?.name ?? 'Group'} subtitle={current && memberCount(current.memberCount)} />
        {!unavailable && <PageControls page={members} placement="header" section />}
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
          : members.loading && <LoadingState message="Loading members" />}
        {!unavailable && <PageControls page={members} label="Load more members" placement="footer" section />}
        {current && <View style={styles.actions}>
          <ActionFooter><Button label="Edit group" variant="secondary" onPress={() => onEdit(current)} /></ActionFooter>
        </View>}
      </>}
    />
  </Screen>;
}
