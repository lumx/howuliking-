import { GalleryIcon } from '@/components/gallery-icon';
import { useRouter } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { bannerFills, bannerInk, spacing, themedStyles, typography, useColors } from '@/theme';
import { testIds } from '@/test-ids';

const barEdges = { bottom: 'maximum', left: 'maximum', right: 'maximum' } as const;
const labelScaleLimit = 1.8;

const destinations = [
  { key: 'index', label: 'Home', icon: 'home-outline', activeIcon: 'home', testID: testIds.tabs.home },
  { key: 'newRound', label: 'New round', icon: 'new-round', activeIcon: 'new-round', testID: testIds.tabs.newRound },
  { key: 'profile', label: 'Profile', icon: 'person-outline', activeIcon: 'person', testID: testIds.tabs.profile },
] as const;
type Destination = typeof destinations[number]['key'];

function DestinationBar({ active, onPress, onLongPress, disabled = false }: {
  active: Destination; onPress: (key: Destination) => void; onLongPress?: (key: Destination) => void; disabled?: boolean;
}) {
  const styles = useStyles();
  const colors = useColors();
  const fills = { index: colors.goldSurface, newRound: bannerFills.newRound.main, profile: bannerFills.profile.main };
  return <SafeAreaView edges={barEdges} style={styles.bar}>
    {destinations.map(({ key, label, icon, activeIcon, testID }) => {
      const selected = key === active;
      return <Pressable key={key} accessibilityRole="tab" testID={testID} accessibilityLabel={label}
        accessibilityState={{ selected, disabled }} disabled={disabled} onPress={() => onPress(key)}
        onLongPress={onLongPress && key !== 'newRound' ? () => onLongPress(key) : undefined}
        style={({ pressed }) => [styles.tab, pressed && styles.pressed]}>
        <View style={[styles.iconTile, selected && { backgroundColor: fills[key] }]}>
          <GalleryIcon name={selected ? activeIcon : icon} size={key === 'newRound' ? 22 : 20} color={selected ? bannerInk : colors.muted} />
        </View>
        <Text maxFontSizeMultiplier={labelScaleLimit} style={[styles.label, selected && styles.activeLabel]}>{label}</Text>
      </Pressable>;
    })}
  </SafeAreaView>;
}

export function MainTabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const router = useRouter();
  const active = state.routes[state.index]?.name === 'profile' ? 'profile' : 'index';
  return <DestinationBar active={active} onPress={key => {
    if (key === 'newRound') return router.push('/new-round');
    const route = state.routes.find(item => item.name === key);
    if (!route) return;
    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (key !== active && !event.defaultPrevented) navigateToTab(route.key);
  }} onLongPress={key => {
    const route = state.routes.find(item => item.name === key);
    if (route) emitter.emit({ type: 'tabLongPress', target: route.key });
  }} />;
}

export function ComposerTabBar({ disabled }: { disabled: boolean }) {
  const router = useRouter();
  const [typing, setTyping] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  if (typing) return null;
  return <DestinationBar active="newRound" disabled={disabled} onPress={key => {
    if (key !== 'newRound') router.dismissTo(key === 'profile' ? '/(tabs)/profile' : '/(tabs)');
  }} />;
}

const useStyles = themedStyles((colors) => ({
  bar: {
    flexDirection: 'row', alignItems: 'stretch', paddingHorizontal: 6,
    backgroundColor: colors.paper, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line,
  },
  iconTile: { minWidth: 38, height: 24, borderRadius: 8, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  tab: { minHeight: 56, flex: 1, alignItems: 'center', gap: 2, paddingHorizontal: 3, paddingVertical: spacing.sm },
  label: { ...typography.caption, fontSize: 11, lineHeight: 15, color: colors.muted, textAlign: 'center' },
  activeLabel: { color: colors.ink, fontWeight: '700' },
  pressed: { opacity: 0.65 },
}));
