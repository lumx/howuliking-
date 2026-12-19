import { useState } from 'react';
import { Text } from 'react-native';
import { ActionFooter, Button, Dialog, FieldError, Notice } from '@/design-system/ui';
import { AudienceCount, RecipientPicker, useAudience } from '@/features/rounds/recipient-picker';
import { useStyles } from './styles';
import { type RoundDetailState } from './use-round-detail';
import { ResponseError } from '@howuliking/api-client';
import { newIdempotencyKey } from '@/api';
import { invitations } from '../pending-invites';

export function InviteDialog({ state, id, accountId, sessionId, friendIds, groupIds, setFriendIds, setGroupIds }: {
  state: RoundDetailState;
  id: string;
  accountId: string;
  sessionId?: string;
  friendIds: string[];
  groupIds: string[];
  setFriendIds: (ids: string[]) => void;
  setGroupIds: (ids: string[]) => void;
}) {
  const styles = useStyles();
  const [showInviteError, setShowInviteError] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const {
    setInviting, setInviteMessage, inviteAttempt, setInviteAttempt, busy, actionError,
    setActionError, closed, run, retry,
  } = state;
  const { audience, remaining, state: audienceState, issue: audienceIssue, retry: checkAudience } =
    useAudience({ friendIds, groupIds }, id, true);

  function cancelInvites() {
    setShowInviteError(false);
    setActionError('');
    setInviting(false);
  }

  function sendInvites() {
    if (!sessionId) return;
    if (!inviteAttempt && !audience?.length) {
      setShowInviteError(true);
      return;
    }
    void run(async () => {
      const attempt = inviteAttempt ?? await invitations.begin(accountId, id, () => ({
        key: newIdempotencyKey(), friendIds: (audience ?? []).map((friend) => friend.id),
      }));
      setInviteAttempt(attempt);
      let receipt;
      try {
        receipt = await state.clients.rounds.sendRoundInvites({
          id, idempotencyKey: attempt.key, recipientSelection: { friendIds: attempt.friendIds, groupIds: [] },
        });
      } catch (cause) {
        if (cause instanceof ResponseError && [400, 403, 404, 409, 413, 422].includes(cause.response.status)) {
          await invitations.finish(accountId, id, attempt.key);
          setInviteAttempt(undefined);
          if (cause.response.status === 422) checkAudience();
        }
        throw cause;
      }
      await invitations.finish(accountId, id, attempt.key);
      setInviteAttempt(undefined);
      const { addedCount } = receipt;
      if (addedCount === 0) {
        if (closed) {
          cancelInvites();
          setInviteMessage('No new invites were sent.');
        } else {
          setActionError('No new invites sent. Choose friends who are eligible and haven’t been invited yet.');
        }
        return;
      }
      cancelInvites();
      setFriendIds([]);
      setGroupIds([]);
      setInviteMessage(addedCount === 1 ? '1 new invite sent.' : `${addedCount} new invites sent.`);
      retry();
    }, 'Couldn’t confirm delivery. Try again with the original selection.');
  }

  return (
    <Dialog title="Invite more friends" scroll={false} closeLabel="Cancel" onClose={cancelInvites}>
      {inviteAttempt ? <Text style={styles.note}>Check delivery for the original {inviteAttempt.friendIds.length === 1
        ? 'friend' : `${inviteAttempt.friendIds.length} friends`}.</Text> : (
        <RecipientPicker reviewing={reviewing} audience={audience} friendIds={friendIds} groupIds={groupIds} setFriendIds={setFriendIds} setGroupIds={setGroupIds}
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
