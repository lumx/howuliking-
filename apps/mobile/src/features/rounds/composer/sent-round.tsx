import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, Text } from 'react-native';
import Animated, { Keyframe } from 'react-native-reanimated';
import { VotingApi } from '@howuliking/api-client';
import { useFocusEffect, useRouter } from 'expo-router';
import { Button, ScrollScreen } from '@/design-system/ui';
import { Bulletin, GalleryBack, Sticker } from '@/design-system/art';
import { createApiConfiguration } from '@/api';
import { motionDurations, motionEasing, motionScales, systemReduceMotion } from '@/design-system/motion';
import { bannerFills } from '@/design-system/tokens';
import { useRoundUpload } from '@/round-upload';
import { useStyles } from './styles';

const sentStar = new Keyframe({
  0: { transform: [{ scale: motionScales.sentStar }, { rotate: '-6deg' }] },
  100: { transform: [{ scale: 1 }, { rotate: '0deg' }], easing: motionEasing.out() },
}).duration(motionDurations.sentStar).reduceMotion(systemReduceMotion());

export function ReturnToRounds() {
  const router = useRouter();
  const { dismissReceipt } = useRoundUpload();
  useFocusEffect(useCallback(() => {
    router.dismissTo({ pathname: '/(tabs)', params: { view: 'rounds' } });
    return dismissReceipt;
  }, [router, dismissReceipt]));
  return null;
}

export function SentRound({ id, title, sessionId, onExit }: {
  id: string; title?: string; sessionId?: string | null; onExit: () => void;
}) {
  const router = useRouter();
  const styles = useStyles();
  const { dismissReceipt } = useRoundUpload();
  const [invited, setInvited] = useState<number>();
  const receiptTitle = 'Round sent';
  useEffect(() => { AccessibilityInfo.announceForAccessibility(receiptTitle); }, [receiptTitle]);
  useEffect(() => dismissReceipt, [dismissReceipt]);
  useFocusEffect(useCallback(() => {
    const request = new AbortController();
    setInvited(undefined);
    if (sessionId) void new VotingApi(createApiConfiguration({ sessionId })).getRoundResults({ id, includeBallots: false }, { signal: request.signal })
      .then(result => { if (!request.signal.aborted && result.role === 'HOST') setInvited(result.summary.invitedCount); })
      .catch(() => { /* Publication is confirmed even if the latest headcount is unavailable. */ });
    return () => request.abort();
  }, [id, sessionId]));
  const myRounds = () => { onExit(); router.dismissTo({ pathname: '/(tabs)', params: { view: 'rounds' } }); };
  return <ScrollScreen accent="newRound" mainAccent>
    <GalleryBack onPress={myRounds} />
    <Bulletin title={receiptTitle} fill={bannerFills.newRound.main} art={
      <Animated.View entering={sentStar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Sticker kind="star" size={74} />
      </Animated.View>
    } />
    {title ? <Text style={styles.heading}>{title}</Text> : null}
    {invited !== undefined ? <Text style={styles.note}>{invited} {invited === 1 ? 'friend invited' : 'friends invited'}.</Text> : null}
    <Button label="Go to My rounds" onPress={myRounds} />
    <Button label="View round" variant="secondary" onPress={() => {
      onExit(); router.replace({ pathname: '/round/[id]', params: { id } });
    }} />
  </ScrollScreen>;
}
