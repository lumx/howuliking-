import { Redirect, Tabs } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { MainTabBar } from '@/components/main-tab-bar';
import { Screen } from '@/components/ui';
import { useSession } from '@/state';

const screenOptions = { headerShown: false };

function renderTabBar(props: BottomTabBarProps) {
  return <MainTabBar {...props} />;
}

export default function TabsLayout() {
  const { user, loading } = useSession();
  if (loading) return <Screen />;
  if (!user) return <Redirect href="/" />;
  if (!user.username) return <Redirect href="/(auth)/profile-setup" />;

  return (
    <Tabs screenOptions={screenOptions} tabBar={renderTabBar}>
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}
