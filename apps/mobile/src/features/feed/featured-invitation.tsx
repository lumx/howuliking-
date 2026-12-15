import { Button, GalleryIcon } from '@/design-system/ui';
import type { ActivityItem } from '@howuliking/api-client';
import { useRouter } from 'expo-router';
import { Image, Platform, Text, View, type ImageSourcePropType } from 'react-native';
import { AuthenticatedImage } from '@/media';
import { HOME_POSTER_HEIGHT } from '@/photo-framing';
import { formatVotingDeadline } from '@/features/rounds/round-deadline';
import { radius, spacing, themedStyles, typography, useColors } from '@/design-system/tokens';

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
  const title = item.label || 'Round invitation';
  const byline = item.roundHostName ? `${item.roundHostName} invited you` : 'Invited to vote';

  const details = [
    item.roundQuestionCount !== undefined ? `${item.roundQuestionCount} ${item.roundQuestionCount === 1 ? 'question' : 'questions'}` : undefined,
    item.roundClosesAt ? `Closes ${formatVotingDeadline(item.roundClosesAt)}` : demo ? 'No voting deadline' : undefined,
  ].filter(Boolean).join(' · ');

  return (
    <View style={styles.card}>
      <View style={styles.frame} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {image}
      </View>
      <View style={styles.body}>
        <Text style={styles.caption}>{byline}</Text>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {details ? <Text style={styles.detail}>{details}</Text> : null}
        <Button label="Vote now" accessibilityLabel={`Vote now. ${title}. ${byline}.`}
          onPress={onVote} />
      </View>
    </View>
  );
}

const useStyles = themedStyles(colors => ({
  card: {
    marginBottom: 15, borderRadius: radius.surface, overflow: 'hidden',
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper,
  },
  frame: { width: '100%', height: HOME_POSTER_HEIGHT, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.inset },
  photo: { width: '100%', height: '100%' },
  body: { padding: 13, gap: spacing.xs },
  caption: { ...typography.caption, fontSize: 12, fontWeight: '700', color: colors.ink },
  title: { ...typography.title, fontSize: 28, lineHeight: 31, letterSpacing: Platform.OS === 'android' ? 0 : -1.7, fontWeight: '800', color: colors.ink },
  detail: { fontSize: 14, lineHeight: 20, color: colors.muted, marginBottom: spacing.xs },
}));
