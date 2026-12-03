import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AccessibilityInfo, Platform, View, StyleSheet } from 'react-native';
import Animated, { FadeInDown, FadeOutUp, ReduceMotion } from 'react-native-reanimated';
import { ButtonControl } from '@/components/button';
import { GalleryIcon, type GalleryIconName } from '@/components/gallery-icon';
import { IconLabel } from '@/components/icon-label';
import { bannerFills, bannerInk, spacing, typography, useColors } from '@/theme';

export type FeedbackTone = 'error' | 'info' | 'success';
export type FeedbackAction = { label: string; onPress: () => void; disabled?: boolean };
type Feedback = { message: string; tone: FeedbackTone; action?: FeedbackAction; persistent?: boolean };

const appearance = {
  success: { fill: bannerFills.mint.detail, badge: bannerFills.mint.main, icon: 'checkmark' },
  error: { fill: bannerFills.yellow.detail, badge: bannerFills.yellow.main, icon: 'warning-outline' },
  info: { fill: bannerFills.sky.detail, badge: bannerFills.sky.main, icon: 'information-outline' },
} satisfies Record<FeedbackTone, { fill: string; badge: string; icon: GalleryIconName }>;

const FeedbackContext = createContext<((feedback: Feedback) => () => void) | undefined>(undefined);
const enter = FadeInDown.duration(220).reduceMotion(ReduceMotion.System);
const exit = FadeOutUp.duration(180).reduceMotion(ReduceMotion.System);
const badgeSize = 26;
const fieldBadgeSize = 20;

export function FeedbackScope({ children, modal = false }: PropsWithChildren<{ modal?: boolean }>) {
  const [entries, setEntries] = useState<Feedback[]>([]);
  const feedback = entries.findLast(entry => entry.tone === 'error') ?? entries.at(-1);
  const remove = useCallback((entry: Feedback) => {
    setEntries(current => current.filter(item => item !== entry));
  }, []);
  const publish = useCallback((next: Feedback) => {
    setEntries(current => [...current, next]);
    return () => remove(next);
  }, [remove]);

  useEffect(() => {
    if (!feedback) return;
    const urgent = feedback.tone === 'error';
    const duration = urgent ? 6500 : 3600;
    if (Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibilityWithOptions(feedback.message, { queue: !urgent });
    }
    if (feedback.action || feedback.persistent) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expire = (delay: number) => {
      if (active) timer = setTimeout(() => remove(feedback), delay);
    };
    if (Platform.OS === 'android') {
      void AccessibilityInfo.getRecommendedTimeoutMillis(duration).then(delay => expire(Math.max(duration, delay)), () => expire(duration));
    } else expire(duration);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [feedback, remove]);

  return <FeedbackContext.Provider value={publish}>
    {children}
    <View collapsable={false} pointerEvents="box-none" style={[styles.overlay, modal && styles.modalOverlay]}>
      {feedback && <Animated.View entering={enter} exiting={exit} style={styles.bubble}
        pointerEvents={feedback.action ? 'auto' : 'none'}>
          <FeedbackMessage message={feedback.message} tone={feedback.tone} action={feedback.action} />
      </Animated.View>}
    </View>
  </FeedbackContext.Provider>;
}

export function useFloatingFeedback(message: string, tone: FeedbackTone, floating: boolean, action?: FeedbackAction, persistent?: boolean) {
  const publish = useContext(FeedbackContext);
  const onPress = action?.onPress;
  const handler = useRef(onPress);
  useLayoutEffect(() => { handler.current = onPress; }, [onPress]);
  const label = action?.label;
  const disabled = action?.disabled;
  useEffect(() => {
    if (publish && message && floating) {
      return publish({ message, tone, persistent,
        action: label ? { label, disabled, onPress: () => handler.current?.() } : undefined });
    }
  }, [publish, message, tone, floating, persistent, label, disabled]);
  return Boolean(publish && floating);
}

export function FeedbackMessage({ message, tone, action, actionAccent, variant = 'notice', announce = true }:
  Pick<Feedback, 'message' | 'tone' | 'action'> & { actionAccent?: string; variant?: 'notice' | 'field' | 'recovery'; announce?: boolean }) {
  const { fill, badge, icon } = appearance[tone];
  const colors = useColors();
  const field = variant === 'field';
  const recovery = variant === 'recovery';
  const type = field ? typography.caption : recovery ? typography.body : typography.item;
  const size = field ? fieldBadgeSize : badgeSize;
  const liveRegion = field || tone !== 'error' ? 'polite' : 'assertive';
  const surface = {
    backgroundColor: recovery ? colors.paper : fill,
    borderColor: recovery ? colors.line : bannerInk,
  };
  const badgeFill = { backgroundColor: badge };
  const labelInk = { color: variant === 'notice' ? bannerInk : colors.ink };
  return <View style={field ? styles.field : [styles.message, recovery && styles.recovery, surface]}>
    <IconLabel label={message} lineHeight={type.lineHeight} iconSize={size}
      icon={<View style={[styles.badge, field && styles.fieldBadge, badgeFill]}>
        <GalleryIcon name={icon} color={bannerInk} size={field ? 14 : 17} />
      </View>}
      accessibilityRole={recovery && Platform.OS === 'ios' ? 'alert' : undefined}
      accessibilityLiveRegion={announce ? liveRegion : undefined}
      labelStyle={[type, field && styles.fieldLabel, labelInk]} />
    {action && (recovery ? <View style={styles.recoveryAction}><ButtonControl {...action} variant="secondary" accent={actionAccent} /></View>
      : <ButtonControl {...action} variant="ghost" inNotice />)}
  </View>;
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', start: spacing.md, end: spacing.md, top: 56, alignItems: 'center', zIndex: 2 },
  modalOverlay: { top: spacing.sm },
  bubble: { maxWidth: 480, borderRadius: 22, boxShadow: '0px 4px 0px #211B2B, 0px 7px 14px #211B2B42' },
  message: { borderWidth: 1, borderRadius: 22, paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm + spacing.xs, gap: spacing.xs },
  recovery: { padding: spacing.md, gap: spacing.sm },
  field: { marginTop: spacing.xs },
  badge: { width: badgeSize, height: badgeSize, borderRadius: 9, borderWidth: 1, borderColor: bannerInk, alignItems: 'center',
    justifyContent: 'center', transform: [{ rotate: '-7deg' }] },
  fieldBadge: { width: fieldBadgeSize, height: fieldBadgeSize, borderRadius: 7 },
  fieldLabel: { fontWeight: '600' },
  recoveryAction: { alignSelf: 'flex-start', maxWidth: '100%' },
});
