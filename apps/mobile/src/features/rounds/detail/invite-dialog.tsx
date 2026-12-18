import { useState } from 'react';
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
  const [reviewing, setReviewing] = useState(false);
  const {
    showInviteError, friendIds, setFriendIds, groupIds, setGroupIds, audience, remaining,
    audienceState, audienceIssue, checkAudience, inviteAttempt, busy, actionError,
  } = state;

  return (
    <Dialog title="Invite more friends" scroll={false} closeLabel="Cancel" onClose={cancelInvites}>
      {inviteAttempt ? <Text style={styles.note}>Check delivery for the original {inviteAttempt.friendIds.length === 1
        ? 'friend' : `${inviteAttempt.friendIds.length} friends`}.</Text> : (
        <RecipientPicker onReview={() => setReviewing(true)} reviewing={reviewing} audience={audience} friendIds={friendIds} groupIds={groupIds} setFriendIds={setFriendIds} setGroupIds={setGroupIds}
          chooseIndividually={ids => { setFriendIds(ids); setGroupIds([]); }}
          disabled={busy} header={audienceIssue ? <Notice message={audienceIssue}
            action={audienceState === 'failed' ? { label: 'Check friends again', onPress: checkAudience } : undefined} /> : undefined} />
      )}
      <ActionFooter>
        {!inviteAttempt && <AudienceCount checking={audienceState === 'checking'} count={audience?.length} remaining={remaining} reviewing={reviewing} disabled={busy}
          onToggle={friendIds.length || groupIds.length || reviewing ? () => setReviewing(!reviewing) : undefined} />}
        <Notice message={actionError} />
        {showInviteError && !inviteAttempt && !audienceIssue && !audience?.length && <FieldError message="Choose at least one friend." />}
        {(inviteAttempt || reviewing) && <Button label={busy ? 'Sending…' : inviteAttempt ? 'Check delivery' : 'Send invites'}
          disabled={busy || (!inviteAttempt && (!audience?.length || Boolean(audienceIssue)))} onPress={sendInvites} />}
      </ActionFooter>
    </Dialog>
  );
}
