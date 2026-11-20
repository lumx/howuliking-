import { Alert, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import type { ActivityItem, RoundCard } from '@howuliking/api-client';
import { AuthenticatedImage } from '@/media';
import { Card, Pill } from '@/components/ui';
import { spacing, themedStyles, typography, useColors } from '@/theme';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const activityLabels = {
  FRIEND_REQUEST: { label: 'Friend request', icon: 'person-add-outline' },
  FRIEND_ACCEPTED: { label: 'Friend request accepted', icon: 'people-outline' },
  ROUND_INVITE: { label: 'Round invite', icon: 'mail-outline' },
  FIRST_BALLOT: { label: 'Your round has its first rating', icon: 'star-outline' },
  ROUND_CLOSED: { label: 'Voting ended', icon: 'checkmark-circle-outline' },
} as const satisfies Record<ActivityItem['kind'], { label: string; icon: string }>;

export function ActivityRow({ item }: { item: ActivityItem }) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { label, icon } = activityLabels[item.kind];
  const inviting = item.kind === 'ROUND_INVITE' && item.pending;
  const title = item.label || label;
  const detail = inviting ? 'Vote now' : item.label ? label : undefined;
  const timestamp = inviting ? undefined : dateTime.format(item.createdAt);

  return (
    <Card style={styles.activityCard}>
      <Pressable accessibilityRole="button" accessibilityLabel={[title, detail, timestamp].filter(Boolean).join(', ')}
        style={({ pressed }) => [styles.activityRow, pressed && styles.pressed]}
        onPress={() => {
          if (item.kind === 'FRIEND_REQUEST' || item.kind === 'FRIEND_ACCEPTED') router.push('/friends');
          else router.push({ pathname: '/r/[id]', params: { id: item.entityId } });
        }}>
        <View style={styles.activityIcon}>
          <Ionicons accessible={false} name={icon} size={22} color={colors.coral} />
        </View>
        <View style={styles.activityCopy}>
          <Text style={styles.roundTitle}>{title}</Text>
          {detail ? <Text style={styles.caption}>{detail}</Text> : null}
          {timestamp ? <Text style={styles.caption}>{timestamp}</Text> : null}
        </View>
        <Ionicons accessible={false} name="chevron-forward" size={17} color={colors.muted} />
      </Pressable>
    </Card>
  );
}

export function RoundRow({ round, sessionId, onChangeVisibility }: {
  round: RoundCard; sessionId?: string; onChangeVisibility: () => Promise<void>;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const label = round.hidden ? 'Unhide' : 'Hide';
  return (
    <Swipeable
      leftThreshold={40}
      renderLeftActions={(_, __, methods) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label} ${round.title}`}
          onPress={() => { methods.close(); void onChangeVisibility(); }}
          style={styles.swipe}
        >
          <Ionicons accessible={false} name={round.hidden ? 'eye-outline' : 'eye-off-outline'} size={19} color={colors.ink} />
          <Text style={styles.menuLabel}>{label}</Text>
        </Pressable>
      )}
    >
      <Card style={styles.card}>
        <Pressable
          style={styles.round}
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/round/[id]', params: { id: round.id } })}
        >
          <AuthenticatedImage
            accessible={false}
            style={styles.photo}
            assetId={round.assetId}
            sessionId={sessionId}
          />
          <View style={styles.roundInfo}>
            <Text style={styles.roundTitle} numberOfLines={2}>{round.title}</Text>
            <Text style={styles.caption}>
              {round.average == null ? 'No ratings yet' : `★ ${round.average.toFixed(1)}`}
              {`  ·  ${round.votedCount} of ${round.invitedCount} voted`}
            </Text>
            <Pill tone={round.status === 'OPEN' ? 'green' : 'neutral'}>
              {round.hidden ? 'Hidden' : round.status === 'OPEN' ? 'Open' : 'Closed'}
            </Pill>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${round.title} options`}
          hitSlop={8}
          style={styles.menu}
          onPress={() => Alert.alert(round.title, undefined, [
            { text: 'Cancel', style: 'cancel' }, { text: label, onPress: () => { void onChangeVisibility(); } },
          ])}
        >
          <Ionicons accessible={false} name="ellipsis-horizontal" size={20} color={colors.ink} />
        </Pressable>
      </Card>
    </Swipeable>
  );
}

const useStyles = themedStyles((colors) => ({
  caption: { ...typography.caption, color: colors.muted },
  pressed: { opacity: 0.65 },
  activityCard: { padding: 0 },
  activityRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md },
  activityIcon: { width: 44, height: 44, borderRadius: 15, backgroundColor: colors.coralSoft, alignItems: 'center', justifyContent: 'center' },
  activityCopy: { flex: 1, gap: 2 },
  card: { padding: spacing.xs },
  round: { gap: spacing.sm },
  photo: { width: '100%', aspectRatio: 2, borderRadius: 16, backgroundColor: colors.line },
  roundInfo: { gap: spacing.xs, padding: spacing.sm, paddingRight: 52 },
  roundTitle: { ...typography.body, fontWeight: '800', color: colors.ink },
  menuLabel: { ...typography.caption, color: colors.ink },
  menu: { position: 'absolute', bottom: spacing.sm, right: spacing.sm, width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  swipe: { width: 84, gap: 4, alignItems: 'center', justifyContent: 'center', marginRight: spacing.xs, marginBottom: spacing.md, borderRadius: 20, backgroundColor: colors.coralSoft },
}));
