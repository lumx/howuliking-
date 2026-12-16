import { TabSlot, useTabTrigger, useTabsWithTriggers, type TabSlotProps } from 'expo-router/ui';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { DestinationBar } from './main-tab-bar';

// Keep visited Android scenes in a fixed order. Changing zIndex reattaches the native views.
const renderScene: NonNullable<TabSlotProps['renderFn']> = (descriptor, { isFocused, loaded }) => {
  if (!loaded && !isFocused) return null;
  return (
    <View collapsable={false} style={isFocused ? styles.active : styles.hidden}
      pointerEvents={isFocused ? 'auto' : 'none'}
      importantForAccessibility={isFocused ? 'auto' : 'no-hide-descendants'}>
      {descriptor.render()}
    </View>
  );
};

function AndroidTabBar() {
  const router = useRouter();
  // On cold launch an unvisited tab may not have a route key yet.
  const { getTrigger, switchTab } = useTabTrigger({ name: 'index' });
  return <DestinationBar active={getTrigger('profile')?.isFocused ? 'profile' : 'index'}
    onPress={key => {
      if (key === 'newRound') router.push('/new-round');
      else if (!getTrigger(key)?.isFocused) switchTab(key, {});
    }} />;
}

export function RetainedTabs() {
  const { NavigationContent } = useTabsWithTriggers({
    activityEnabled: false,
    triggers: [
      { type: 'internal', name: 'index', href: '/(tabs)' },
      { type: 'internal', name: 'profile', href: '/(tabs)/profile' },
    ],
  });
  return (
    <NavigationContent>
      <TabSlot detachInactiveScreens={false} renderFn={renderScene} style={styles.slot} />
      <AndroidTabBar />
    </NavigationContent>
  );
}

const styles = StyleSheet.create({
  slot: { flex: 1, overflow: 'hidden' },
  active: { ...StyleSheet.absoluteFill, opacity: 1 },
  hidden: { ...StyleSheet.absoluteFill, opacity: 0 },
});
