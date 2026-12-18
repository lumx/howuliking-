import { Button, GalleryIcon, useContentWidth } from '@/design-system/ui';
import type { ActivityItem } from '@howuliking/api-client';
import { useRouter } from 'expo-router';
import { Image, Platform, Pressable, Text, View, useWindowDimensions, type ImageSourcePropType } from 'react-native';
import { AuthenticatedImage } from '@/media';
import { homePosterHeight } from '@/photo-framing';
import { formatVotingDeadline } from '@/features/rounds/round-deadline';
import { radius, spacing, themedStyles, typography, useColors } from '@/design-system/tokens';

export function invitationDetails(item: Pick<ActivityItem, 'roundQuestionCount' | 'roundClosesAt'>, demo: boolean) {
  return [
    item.roundQuestionCount !== undefined ? `${item.roundQuestionCount} ${item.roundQuestionCount === 1 ? 'question' : 'questions'}` : undefined,
    item.roundClosesAt ? `Closes ${formatVotingDeadline(item.roundClosesAt)}` : demo ? 'No voting deadline' : undefined,
  ].filter(Boolean).join(' · ');
}

export function FeaturedInvitation({ item, sessionId, showPhoto, demoPhoto }: {
  item: ActivityItem;
  sessionId?: string;
  showPhoto: boolean;
  demoPhoto?: ImageSourcePropType;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const image = (demoPhoto ? <Image source={demoPhoto} resizeMode="cover" style={styles.photo} accessible={false} />
    : item.roundAssetId && showPhoto && sessionId ? (
      <AuthenticatedImage assetId={item.roundAssetId} sessionId={sessionId} accessible={false}
        resizeMode="cover" style={styles.photo} fallback={status => status === 'unavailable'
          ? <Text style={styles.caption}>Photo unavailable</Text>
          : null} />
    ) : !item.roundAssetId ? <GalleryIcon name="image-outline" size={24} color={colors.muted} /> : null);

  return <InvitationCard item={item} image={image} demo={Boolean(demoPhoto)}
    onVote={() => router.push({ pathname: '/round/[id]', params: { id: item.entityId } })} />;
}

export function InvitationCard({ item, image, demo, onVote }: {
  item: Pick<ActivityItem, 'label' | 'roundHostName' | 'roundQuestionCount' | 'roundClosesAt'>;
  image: React.ReactNode;
  demo: boolean;
  onVote: () => void;
}) {
  const styles = useStyles();
  const { onLayout, textWidth, fontScale } = useContentWidth();
  const { height } = useWindowDimensions();
  const inline = textWidth >= 326;
  const compact = height / fontScale < 480;
  const title = item.label || 'Round invitation';
  const byline = item.roundHostName ? `${item.roundHostName} invited you` : 'Invited to vote';

  const details = invitationDetails(item, demo);

  return (
    <Pressable style={({ pressed }) => [styles.card, pressed && styles.pressed]} onPress={onVote} accessibilityRole="button"
      accessibilityLabel={[`Vote now. ${title}. ${byline}.`, details].filter(Boolean).join(' ')}>
      <View style={[styles.frame, { height: homePosterHeight(height, fontScale) }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {image}
      </View>
      <View key={fontScale} style={styles.body} onLayout={onLayout}>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        <View style={inline ? styles.inline : [styles.stacked, compact && styles.actionFirst]}>
          <View style={[styles.copy, inline && styles.flex]}>
            <Text style={styles.caption}>{byline}</Text>
            {details ? <Text style={styles.detail}>{details}</Text> : null}
          </View>
          <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Button label="Vote now" onPress={onVote} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}

const useStyles = themedStyles(colors => ({
  card: {
    marginBottom: spacing.md, borderRadius: radius.surface, overflow: 'hidden',
    borderWidth: 1, borderColor: colors.line,
  },
  pressed: { opacity: 0.72 },
  frame: { width: '100%', justifyContent: 'center', alignItems: 'center', backgroundColor: colors.inset },
  photo: { width: '100%', height: '100%' },
  body: { padding: spacing.md, gap: spacing.sm, backgroundColor: colors.paper },
  inline: { gap: spacing.sm, flexDirection: 'row', alignItems: 'center' },
  actionFirst: { flexDirection: 'column-reverse' },
  stacked: { gap: spacing.sm },
  flex: { flex: 1 },
  copy: { gap: spacing.xs },
  caption: { ...typography.caption, fontWeight: '700', color: colors.ink },
  title: { ...typography.title, fontSize: 24, lineHeight: 27, letterSpacing: Platform.OS === 'android' ? 0 : -1.1, fontWeight: '800', color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
}));
