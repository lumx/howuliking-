import { type FriendRequest } from '@howuliking/api-client';
import { Button, ButtonRow, Notice } from '@/design-system/ui';
import { ProfileAvatar } from '@/features/profile/profile-avatar';
import { type Person } from '@/api';
import { Text, View } from 'react-native';
import { useStyles } from './styles';

export function FriendRequestCard({ request, incoming, working, onDecision, error }: {
  request: FriendRequest;
  incoming: boolean;
  working: boolean;
  error?: string;
  onDecision: (decision: 'ACCEPT' | 'DECLINE' | 'CANCEL') => void;
}) {
  const styles = useStyles();
  const person = incoming ? request.sender : request.recipient;

  return (
    <View style={styles.request}>
      <FriendRow {...person} showHandle />
      {error ? <Notice message={error} /> : null}
      <View style={styles.requestActions}>
        {incoming ? <ButtonRow>
          <Button label="Decline" accessibilityLabel={`Decline friend request from ${person.displayName}`}
            variant="ghost" onPress={() => onDecision('DECLINE')} disabled={working} />
          <Button label="Accept" accessibilityLabel={`Accept friend request from ${person.displayName}`}
            onPress={() => onDecision('ACCEPT')} disabled={working} />
        </ButtonRow> : <View style={styles.outgoingActions}>
          <Text style={styles.username}>Requested</Text>
          <Button label="Cancel request" accessibilityLabel={`Cancel friend request to ${person.displayName}`}
            variant="ghost" disabled={working} onPress={() => onDecision('CANCEL')} />
        </View>}
      </View>
    </View>
  );
}

export function FriendRow({ displayName, username, avatarId, sessionId, showHandle }:
  Pick<Person, 'displayName' | 'username' | 'avatarId'> & { sessionId?: string; showHandle?: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.person}>
      <ProfileAvatar size={38} label={displayName} assetId={avatarId} sessionId={sessionId} />
      <View style={styles.friendCopy}>
        <Text style={styles.name}>{displayName}</Text>
        {showHandle && <Text style={styles.username}>@{username}</Text>}
      </View>
    </View>
  );
}
