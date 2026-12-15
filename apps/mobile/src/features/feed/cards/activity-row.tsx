import { useCallback } from 'react';
import { Pressable, Text, View, useWindowDimensions, type ImageSourcePropType } from 'react-native';
import { useRouter } from 'expo-router';
import type { ActivityItem } from '@howuliking/api-client';
import { GalleryIcon, IconButton, type GalleryIconName } from '@/design-system/ui';
import { showNotificationDot } from '@/feed-pages';
import { formatVotingDeadline } from '@/features/rounds/round-deadline';
import { useActivityRead } from '@/activity-read';
import type { ActivityView } from '@/use-home-feed';
import { useColors } from '@/design-system/tokens';
import { Thumbnail } from './thumbnail';
import { useStyles } from './styles';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const inboxTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
export const inboxDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const activityLabels = {
  FRIEND_REQUEST: { label: 'Friend request', icon: 'person-add-outline' },
  FRIEND_ACCEPTED: { label: 'Friend request accepted', icon: 'people-outline' },
  ROUND_INVITE: { label: 'Round invite', icon: 'mail-outline' },
  FIRST_BALLOT: { label: 'Your round has its first vote', icon: 'star-outline' },
  ALL_VOTES_IN: { label: 'All votes in', icon: 'star-outline' },
  ROUND_CLOSED: { label: 'Voting ended', icon: 'checkmark-circle-outline' },
  MODERATION_DECISION: { label: 'Content removed', icon: 'information-outline' },
  MODERATION_APPEAL_RESULT: { label: 'Moderation appeal reviewed', icon: 'information-outline' },
  DATA_EXPORT_READY: { label: 'Your data download is ready', icon: 'mail-outline' },
  ROUND_APPROVED: { label: 'Round approved', icon: 'checkmark-circle-outline' },
  ROUND_SENT: { label: 'Round sent', icon: 'checkmark-circle-outline' },
  ROUND_REMINDER: { label: 'Reminder to vote', icon: 'mail-outline' },
} as const satisfies Record<ActivityItem['kind'], { label: string; icon: GalleryIconName }>;

export function ActivityRow({ item, view, sessionId, when, markedReadAt, demoPhoto }: {
  item: ActivityItem; view: ActivityView; sessionId?: string; when?: string; markedReadAt?: string; demoPhoto?: ImageSourcePropType;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { fontScale } = useWindowDimensions();
  const lines = fontScale <= 1 ? 1 : undefined;
  const { label, icon } = activityLabels[item.kind];
  const friend = item.kind === 'FRIEND_REQUEST' || item.kind === 'FRIEND_ACCEPTED';
  const title = friend && view === 'notifications' ? label : item.label || label;
  const host = item.roundHostName ? `Hosted by ${item.roundHostName}` : undefined;
  const timestamp = view === 'submitted' && item.submittedAt ? item.submittedAt : item.createdAt;
  const person = friend ? item.label : item.roundHostName;
  const initials = person?.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase();
  const active = view === 'active';
  const inbox = view === 'notifications';
  const unread = inbox && item.unread === true;
  const showDot = inbox && showNotificationDot(item, markedReadAt);
  const { markRead, readStatuses } = useActivityRead();
  const readStatus = unread ? readStatuses?.[item.id] : undefined;
  const readMessage = readStatus === 'pending' ? 'Marking as read…' : readStatus === 'failed' ? 'Couldn’t mark as read.' : undefined;
  const readNotificationId = unread ? item.id : undefined;
  let detail: string;
  if (active) detail = [host, !item.pending ? 'Voting ended'
    : item.roundClosesAt ? `Closes ${formatVotingDeadline(item.roundClosesAt)}` : 'Vote now'].filter(Boolean).join(' · ');
  else if (item.submittedAt || view === 'submitted') detail = person ? `${person} · Your ratings saved` : 'Your ratings saved';
  else if (item.kind === 'ROUND_INVITE' && !item.pending) detail = 'Voting ended';
  else if (item.kind === 'ROUND_REMINDER' && person) detail = `You still have time to vote on ${person}’s round`;
  else if (item.kind === 'ROUND_INVITE' && person) detail = `${person} invited you to vote`;
  else if (item.kind === 'FRIEND_REQUEST' && person && item.pending) detail = `${person} wants to be friends`;
  else if (item.kind === 'FRIEND_ACCEPTED' && person) detail = `${person} accepted your friend request`;
  else if (item.kind === 'MODERATION_DECISION') detail = 'View the reason and appeal options';
  else if (item.kind === 'MODERATION_APPEAL_RESULT') detail = 'View the reviewer’s decision';
  else if (item.kind === 'DATA_EXPORT_READY') detail = 'View download status and link options';
  else detail = (friend ? person : label) || dateTime.format(timestamp);

  const openItem = useCallback(() => {
    if (item.kind === 'FRIEND_REQUEST') router.push({ pathname: '/friends', params: {
      view: 'requests', requestId: item.entityId, readNotificationId,
    } });
    else if (friend) router.push({ pathname: '/friends', params: { readNotificationId } });
    else if (item.kind === 'MODERATION_DECISION' || item.kind === 'MODERATION_APPEAL_RESULT') {
      router.push({ pathname: '/moderation-decisions', params: { id: item.entityId, readNotificationId } });
    }
    else if (item.kind === 'DATA_EXPORT_READY') {
      if (readNotificationId) markRead(readNotificationId);
      router.push({ pathname: '/data-download', params: { request: item.entityId } });
    }
    else router.push({ pathname: '/round/[id]', params: { id: item.entityId, readNotificationId,
      ...(inbox && { source: 'notification' }) } });
  }, [friend, inbox, item, markRead, readNotificationId, router]);

  return (
    <View style={styles.eventContainer}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${unread ? 'Unread, ' : showDot ? 'New, ' : ''}${title}, ${detail}, ${dateTime.format(timestamp)}${readMessage ? `, ${readMessage}` : ''}`}
        style={({ pressed }) => [styles.eventRow, unread && styles.eventRowWithAction, pressed && styles.pressed]}
        onPress={openItem}
      >
        {!active && <View style={styles.eventAvatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {initials ? <Text maxFontSizeMultiplier={1.2} style={styles.eventInitials}>{initials}</Text>
            : <GalleryIcon name={icon} size={17} color={colors.onGold} />}
        </View>}
        <View style={styles.copy}>
          <View style={styles.eventHeading}>
            <Text numberOfLines={lines === 1 ? 2 : undefined} style={styles.eventTitle}>{title}</Text>
            {inbox && <View style={[styles.unreadDot, showDot && styles.visibleDot]} />}
          </View>
          {active && item.pending && !item.roundClosesAt ? <>
            {host && <Text style={styles.eventDetail}>{host}</Text>}
            <Text style={styles.vote}>Vote now</Text>
          </> : <Text numberOfLines={lines === 1 ? 2 : undefined} style={styles.eventDetail}>{detail}</Text>}
          {view === 'submitted' && item.submittedAt && <Text style={styles.eventDetail}>{inboxDate.format(item.submittedAt)}</Text>}
          {when && <Text style={styles.eventDetail}>{when}</Text>}
          {readMessage && <Text accessibilityLiveRegion="polite" style={styles.eventDetail}>{readMessage}</Text>}
        </View>
        {active ? <Thumbnail assetId={item.roundAssetId ?? undefined} sessionId={sessionId} icon={icon} demoPhoto={demoPhoto} />
          : !unread && <View pointerEvents="none" style={inbox && styles.eventIndicator}>
            <GalleryIcon name="chevron-forward" size={15} color={colors.muted} />
          </View>}
      </Pressable>
      {unread && <View style={styles.eventAction}>
        <IconButton label={readStatus === 'pending' ? `Marking ${title} as read`
          : readStatus === 'failed' ? `Retry marking ${title} as read` : `Mark ${title} as read`}
          icon={readStatus === 'pending' ? 'time-outline' : 'checkmark'} disabled={readStatus === 'pending'} onPress={() => markRead(item.id)} />
      </View>}
    </View>
  );
}
