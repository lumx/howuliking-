import { useState } from 'react';
import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { ResponseError } from '@howuliking/api-client';
import { isApiSessionCurrent } from '@/api';
import { exitScreen } from '@/features/navigation/done-button';
import { Button, Dialog } from '@/design-system/ui';
import { invitations } from '../pending-invites';
import { type RoundDetailState } from './use-round-detail';
import { useStyles } from './styles';

const confirmations = {
  'Send reminder': 'Friends who can still vote will get one reminder. You can send one reminder per round.',
  'End voting': 'Friends who already voted can still see the results.',
  'Delete round': 'This removes the photo and ratings for everyone.',
  'Decline invite': 'You’ll lose access to the round and its photo.',
};

export function RoundOptions({ state, accountId, sessionId, openReport }: {
  accountId: string; sessionId?: string;
  state: RoundDetailState;
  openReport: (target: 'report') => void;
}) {
  const router = useRouter();
  const styles = useStyles();
  const [choice, choose] = useState<keyof typeof confirmations>();
  const { round, setInviting, setInviteMessage, inviteAttempt, setActionError, setDialog, watchingRef,
    isHost, closed, canVote, clients, denyAccess, retry, run, sendReminder, writeRetryAt } = state;
  if (!round) return null;
  const { id } = round;
  const blocked = choice === 'Send reminder' && writeRetryAt !== undefined;
  const close = () => setDialog(undefined);

  async function confirm() {
    if (choice === 'Send reminder') return sendReminder();
    if (choice === 'End voting') {
      await clients.rounds.closeRound({ id });
      return retry();
    }
    if (choice === 'Delete round') {
      await clients.rounds.deleteRound({ id });
      await invitations.discard(accountId, id).catch(() => {});
    } else if (choice === 'Decline invite') {
      try {
        await clients.rounds.declineRound({ id });
      } catch (cause) {
        if (!(cause instanceof ResponseError && cause.response.status === 404)) throw cause;
      }
      denyAccess(404);
    }
    if (watchingRef.current && sessionId && isApiSessionCurrent(sessionId)) exitScreen(router);
  }

  return <Dialog title={choice ?? 'Round options'} onClose={close}>
    {choice ? <>
      <Text style={styles.note}>{confirmations[choice]}</Text>
      <Button label={choice} variant={choice === 'Send reminder' ? 'primary' : 'danger'} disabled={blocked}
        onPress={() => {
          if (blocked) return;
          close();
          void run(confirm, 'Could not update this round');
        }} />
    </> : isHost ? <>
      {(!closed || inviteAttempt) && <Button label={inviteAttempt ? 'Check invite delivery' : 'Invite more friends'}
        variant="secondary" onPress={() => {
          close();
          setActionError('');
          setInviteMessage('');
          setInviting(true);
        }} />}
      {!closed && sessionId && round.remindedCount === 0 && <Button label="Remind friends to vote" variant="secondary"
        onPress={() => choose('Send reminder')} />}
      {!closed && <Button label="End voting" variant="danger" onPress={() => choose('End voting')} />}
      <Button label="Delete round" variant="danger" onPress={() => choose('Delete round')} />
    </> : <>
      {canVote && <Button label="Decline invite" variant="danger" onPress={() => choose('Decline invite')} />}
      <Button label="Report this round" variant="secondary" onPress={() => openReport('report')} />
    </>}
  </Dialog>;
}
