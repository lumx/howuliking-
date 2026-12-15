import { ResponseError } from '@howuliking/api-client';
import { isApiSessionCurrent } from '@/api';
import { exitScreen } from '@/features/navigation/done-button';
import { Button } from '@/design-system/ui';
import { invitations } from './model';
import { type RoundDetailState } from './use-round-detail';

export function RoundOptions({ state, round, canShareLink, shareInviteLink, openReport }: {
  state: RoundDetailState;
  round: NonNullable<RoundDetailState['round']>;
  canShareLink: boolean;
  shareInviteLink: () => void;
  openReport: (target: 'report') => void;
}) {
  const {
    id, sessionId, accountId, router, setInviting, setInviteMessage, inviteAttempt,
    setActionError, setDialog, watchingRef, isHost, closed, canVote, clients,
    clearPrivateRound, retry, showReminderResult,
  } = state;

  if (isHost) return <>
    {(!closed || inviteAttempt) && <Button label={inviteAttempt ? 'Check invite delivery' : 'Invite more friends'}
      variant="secondary" onPress={() => {
        setDialog(undefined);
        setActionError('');
        setInviteMessage('');
        setInviting(true);
      }} />}
    {canShareLink && <Button label="Share round link" variant="secondary" onPress={() => {
      setDialog(undefined);
      shareInviteLink();
    }} />}
    {!closed && sessionId && round.remindedCount === 0 && <Button label="Remind friends to vote" variant="secondary"
      onPress={() => setDialog({
        label: 'Send reminder',
        variant: 'primary',
        reminder: true,
        message: 'Friends who can still vote will get one reminder. You can send one reminder per round.',
        action: async () => {
          setInviteMessage('');
          const { remindedCount } = await clients.rounds.sendRoundReminder({ id });
          if (sessionId && isApiSessionCurrent(sessionId)) showReminderResult(remindedCount);
        },
      })} />}
    {!closed && (
      <Button label="End voting" variant="danger" onPress={() => setDialog({
        label: 'End voting',
        message: 'Friends who already voted can still see the results.',
        action: async () => {
          await clients.rounds.closeRound({ id });
          retry();
        },
      })} />
    )}
    <Button label="Delete round" variant="danger" onPress={() => setDialog({
      label: 'Delete round',
      message: 'This removes the photo and ratings for everyone.',
      action: async () => {
        await clients.rounds.deleteRound({ id });
        await invitations.discard(accountId, id).catch(() => {});
        if (watchingRef.current && sessionId && isApiSessionCurrent(sessionId)) exitScreen(router);
      },
    })} />
  </>;
  return <>
    {canVote && <Button label="Decline invite" variant="danger" onPress={() => setDialog({
      label: 'Decline invite',
      message: 'You’ll lose access to the round and its photo.',
      action: async () => {
        try {
          await clients.rounds.declineRound({ id });
        } catch (cause) {
          if (!(cause instanceof ResponseError && cause.response.status === 404)) throw cause;
        }
        clearPrivateRound(true);
        if (watchingRef.current && sessionId && isApiSessionCurrent(sessionId)) exitScreen(router);
      },
    })} />}
    <Button label="Report this round" variant="secondary" onPress={() => openReport('report')} />
  </>;
}
