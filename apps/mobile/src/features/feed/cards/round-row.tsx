import { useCallback, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions, type ImageSourcePropType } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import type { RoundCard } from '@howuliking/api-client';
import { Button, Dialog, GalleryIcon, Notice, IconButton } from '@/design-system/ui';
import { averageFormat } from '@/score-format';
import type { DemoRoundCard } from '@/demo-data';
import { votingTimeLeft } from '@/features/rounds/round-deadline';
import { useColors } from '@/design-system/tokens';
import { Thumbnail } from './thumbnail';
import { useStyles } from './styles';

export function RoundRow({ round, sessionId, onChangeVisibility, updatePending, updateError, demoPhoto }: {
  round: RoundCard | DemoRoundCard; sessionId?: string; onChangeVisibility: () => Promise<void>;
  updatePending: boolean; updateError?: string; demoPhoto?: ImageSourcePropType;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { fontScale, width } = useWindowDimensions();
  const compact = width / fontScale < 280;
  const [showOptions, setShowOptions] = useState(false);
  const [now, setNow] = useState(Date.now);
  useFocusEffect(useCallback(() => () => setShowOptions(false), []));
  const closesAt = round.closesAt?.getTime();
  const open = round.status === 'OPEN';
  useFocusEffect(useCallback(() => {
    if (!open || closesAt === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      const remaining = closesAt - current;
      if (remaining > 0) {
        const nextChange = remaining < 60_000 ? remaining : remaining % 60_000 + 1;
        timer = setTimeout(tick, nextChange);
      }
    };
    tick();
    return () => clearTimeout(timer);
  }, [open, closesAt]));
  const stillOpen = open && (closesAt === undefined || closesAt > now);
  const timeLeft = stillOpen && round.closesAt ? votingTimeLeft(round.closesAt, now) : undefined;
  const participation = `${round.votedCount} of ${round.invitedCount} voted`;
  const label = round.hidden ? 'Unhide' : 'Hide';
  const average = round.average == null ? 'No ratings yet' : `Average ${averageFormat.format(round.average)}\u00a0/\u00a05`;
  const status = round.hidden ? 'Hidden' : stillOpen ? 'Open' : 'Closed';

  const confirmLabel = `${label} round`;
  const confirmation = round.hidden ? `“${round.title}” will appear in My rounds again.`
    : `“${round.title}” will be hidden from My rounds. You can find it again with Include hidden.${stillOpen ? ' Friends can still vote.' : ''}`;

  return (<>
    <Swipeable
      leftThreshold={40}
      renderLeftActions={(_, __, methods) => (
        <Pressable
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          disabled={updatePending}
          onPress={() => { methods.close(); setShowOptions(true); }}
          style={styles.swipe}
        >
          <GalleryIcon name={round.hidden ? 'eye-outline' : 'eye-off-outline'} size={19} color={colors.action} />
          <Text style={styles.action}>{label}</Text>
        </Pressable>
      )}
    >
      <View style={styles.roundForeground}>
        <Pressable
          style={({ pressed }) => [styles.roundLink, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={[round.title, status, participation, timeLeft?.spoken, average].filter(Boolean).join(', ')}
          onPress={() => router.push({ pathname: '/round/[id]', params: { id: round.id } })}
        />
        <View style={styles.copy} pointerEvents="none"
          accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[styles.roundHeading, compact && styles.compactHeading]}>
            <Text numberOfLines={fontScale <= 1 ? 2 : undefined} style={styles.title}>{round.title}</Text>
            <Text style={[styles.badge, !round.hidden && stillOpen && styles.open]}>{status}</Text>
          </View>
          <Text style={styles.caption}>
            <Text style={styles.count}>{round.votedCount}</Text>
            {' of '}
            <Text style={styles.count}>{round.invitedCount}</Text>
            {' voted'}
            {timeLeft && ` · ${timeLeft.text}`}
          </Text>
          <Text style={styles.average}>{average}</Text>
        </View>
        <IconButton icon={round.hidden ? 'eye-outline' : 'eye-off-outline'} label={`${label} ${round.title}`} disabled={updatePending} onPress={() => setShowOptions(true)} />
        {!compact && <Thumbnail assetId={round.assetId} sessionId={sessionId} icon="image-outline" demoPhoto={demoPhoto} />}
      </View>
    </Swipeable>
    {updateError ? <Notice message={updateError} action={updatePending ? undefined : {
      label: `Retry ${label.toLowerCase()}`, onPress: () => { void onChangeVisibility(); },
    }} /> : null}
    {showOptions && <Dialog title={`${confirmLabel}?`} message={confirmation} onClose={() => setShowOptions(false)}>
      <Button label={confirmLabel} disabled={updatePending} onPress={() => {
        setShowOptions(false);
        void onChangeVisibility();
      }} />
    </Dialog>}
  </>);
}
