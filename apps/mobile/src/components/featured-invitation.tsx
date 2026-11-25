import { Ionicons } from '@expo/vector-icons';
import type { ActivityItem } from '@howuliking/api-client';
import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { AuthenticatedImage } from '@/media';
import { radius, roundPhotoAspectRatio, spacing, themedStyles, typography, useColors } from '@/theme';

export function FeaturedInvitation({ item, sessionId, showPhoto }: {
  item: ActivityItem;
  sessionId?: string;
  showPhoto: boolean;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const title = item.label || 'Round invitation';
  const byline = item.roundHostName ? `${item.roundHostName} invited you` : 'Invited to vote';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${byline}. ${title}. Vote now.`}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={() => router.push({ pathname: '/round/[id]', params: { id: item.entityId } })}
    >
      {item.roundAssetId ? (
        <View style={styles.frame} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {showPhoto && sessionId ? (
            <AuthenticatedImage assetId={item.roundAssetId} sessionId={sessionId} accessible={false}
              resizeMode="contain" style={styles.photo} fallback={status => status === 'unavailable'
                ? <Text style={styles.caption}>Photo unavailable</Text>
                : null} />
          ) : null}
        </View>
      ) : null}
      <View style={styles.body}>
        <View style={styles.byline}>
          <Ionicons accessible={false} name="mail-open-outline" size={17} color={colors.muted} />
          <Text style={styles.caption}>{byline}</Text>
        </View>
        <Text style={styles.title}>{title}</Text>
        <View style={styles.vote}>
          <Text style={styles.voteLabel}>Vote now</Text>
          <Ionicons accessible={false} name="arrow-forward" size={19} color={colors.onAction} />
        </View>
      </View>
    </Pressable>
  );
}

const useStyles = themedStyles(colors => ({
  card: {
    marginVertical: spacing.sm, borderRadius: radius.surface, overflow: 'hidden',
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper,
  },
  pressed: { backgroundColor: colors.actionSoft },
  frame: { width: '100%', aspectRatio: roundPhotoAspectRatio, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.inset },
  photo: { width: '100%', height: '100%' },
  body: { padding: spacing.md, alignItems: 'stretch', gap: spacing.sm },
  byline: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  caption: { ...typography.caption, color: colors.muted, flexShrink: 1 },
  title: { ...typography.title, color: colors.ink },
  vote: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, minHeight: 48,
    marginTop: spacing.xs, padding: spacing.sm, borderRadius: radius.control, backgroundColor: colors.action,
  },
  voteLabel: { ...typography.button, color: colors.onAction, flexShrink: 1 },
}));
