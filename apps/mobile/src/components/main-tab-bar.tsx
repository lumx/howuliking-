import { useRouter } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { spacing, themedStyles, typography, useColors } from '@/theme';
import { testIds } from '@/test-ids';

const barEdges = { bottom: 'maximum', left: 'maximum', right: 'maximum' } as const;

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
        <View style={[styles.tabIcon, selected && styles.activeIcon]}>
          <Ionicons accessible={false} name={icon} size={21} color={selected ? colors.coral : colors.muted} />
        </View>
        <Text style={[styles.label, selected && styles.activeLabel]}>{label}</Text>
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
        onPress={() => router.navigate('/new-round')}
        style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
      >
        <View style={styles.createIcon}>
          <Ionicons accessible={false} name="add" size={27} color={colors.paper} />
        </View>
        <Text style={styles.createLabel}>New round</Text>
      </Pressable>
      {tab('profile', 'Profile')}
    </SafeAreaView>
  );
}

const useStyles = themedStyles((colors) => ({
  bar: { flexDirection: 'row', alignItems: 'center', padding: spacing.sm, backgroundColor: colors.paper, borderTopWidth: 1, borderTopColor: colors.line },
  tab: { minHeight: 52, flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, paddingHorizontal: 3 },
  tabIcon: { width: 52, height: 30, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  activeIcon: { backgroundColor: colors.coralSoft },
  createIcon: { width: 60, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.coral },
  label: { ...typography.caption, color: colors.muted, textAlign: 'center' },
  activeLabel: { color: colors.coral },
  createLabel: { ...typography.caption, color: colors.coral, fontWeight: '800', textAlign: 'center' },
  pressed: { opacity: 0.65 },
}));
