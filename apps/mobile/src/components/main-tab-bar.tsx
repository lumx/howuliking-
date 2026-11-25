import { useRouter } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { spacing, themedStyles, typography, useColors } from '@/theme';
import { testIds } from '@/test-ids';

const barEdges = { bottom: 'maximum', left: 'maximum', right: 'maximum' } as const;
const labelScaleLimit = 1.8;

export function MainTabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();

  function tab(name: 'index' | 'profile', label: string) {
    const route = state.routes.find((item) => item.name === name);
    if (!route) return null;
    const selected = state.routes[state.index]?.key === route.key;
    const icon = name === 'index'
      ? (selected ? 'home' : 'home-outline')
      : (selected ? 'person' : 'person-outline');
    return (
      <Pressable
        accessibilityRole="tab"
        testID={name === 'index' ? testIds.tabs.home : testIds.tabs.profile}
        accessibilityLabel={label}
        accessibilityState={{ selected }}
        onPress={() => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!selected && !event.defaultPrevented) navigateToTab(route.key);
        }}
        onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
        style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
      >
        <View style={[styles.iconTile, selected && styles.selectedTile]}>
          <Ionicons accessible={false} name={icon} size={21} color={selected ? colors.onGold : colors.muted} />
        </View>
        <Text maxFontSizeMultiplier={labelScaleLimit} style={[styles.label, selected && styles.activeLabel]}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <SafeAreaView edges={barEdges} style={styles.bar}>
      {tab('index', 'Home')}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="New round"
        testID={testIds.tabs.newRound}
        onPress={() => router.push('/new-round')}
        style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
      >
        <View style={[styles.iconTile, styles.createTile]}><Ionicons accessible={false} name="add" size={21} color={colors.action} /></View>
        <Text maxFontSizeMultiplier={labelScaleLimit} style={styles.label}>New round</Text>
      </Pressable>
      {tab('profile', 'Profile')}
    </SafeAreaView>
  );
}

const useStyles = themedStyles((colors) => ({
  bar: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs, paddingBottom: spacing.xs,
    backgroundColor: colors.paper, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line,
  },
  iconTile: { minWidth: 38, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  selectedTile: { backgroundColor: colors.goldSurface },
  createTile: { backgroundColor: colors.actionSoft },
  tab: { minHeight: 48, flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, paddingHorizontal: 3 },
  label: { ...typography.caption, fontSize: 12, lineHeight: 16, color: colors.muted, textAlign: 'center' },
  activeLabel: { color: colors.ink, fontWeight: '700' },
  pressed: { opacity: 0.65 },
}));
