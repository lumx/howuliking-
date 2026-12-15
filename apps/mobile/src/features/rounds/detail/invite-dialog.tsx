import { Text } from 'react-native';
import { ActionFooter, Button, Dialog, FieldError, Notice } from '@/design-system/ui';
import { AudienceCount, RecipientPicker } from '@/features/rounds/recipient-picker';
import { useStyles } from './styles';
import { type RoundDetailState } from './use-round-detail';

export function InviteDialog({ state, cancelInvites, sendInvites }: {
  state: RoundDetailState;
  cancelInvites: () => void;
  sendInvites: () => void;
}) {
  const styles = useStyles();
  const {
    showInviteError, friendIds, setFriendIds, groupIds, setGroupIds, audience, remaining,
    audienceState, audienceIssue, checkAudience, inviteAttempt, busy, actionError,
  } = state;

  return (
    <Dialog title="Invite more friends" scroll={false} closeLabel="Done" onClose={cancelInvites}>
      {inviteAttempt ? <Text style={styles.note}>Check delivery for the original {inviteAttempt.friendIds.length === 1
        ? 'friend' : `${inviteAttempt.friendIds.length} friends`}.</Text> : (
        <RecipientPicker audience={inviteAttempt ? undefined : audience} friendIds={friendIds} groupIds={groupIds} setFriendIds={setFriendIds} setGroupIds={setGroupIds}
          disabled={busy} header={audienceIssue ? <Notice message={audienceIssue}
            action={audienceState === 'failed' ? { label: 'Check audience', onPress: checkAudience } : undefined} /> : undefined} />
      )}
      <ActionFooter>
        {!inviteAttempt && (audience ? <AudienceCount count={audience.length} remaining={remaining} />
          : audienceState === 'checking' ? <Text style={styles.note} accessibilityLiveRegion="polite">Checking audience…</Text> : null)}
        <Notice message={actionError} />
        {showInviteError && !inviteAttempt && !audienceIssue && !audience?.length && <FieldError message="Choose at least one friend." />}
        <Button label={busy ? 'Sending…' : inviteAttempt ? 'Check delivery' : 'Send invites'}
          disabled={busy || (!inviteAttempt && (audienceState === 'checking' || Boolean(audienceIssue)))} onPress={sendInvites} />
      </ActionFooter>
    </Dialog>
  );
}
