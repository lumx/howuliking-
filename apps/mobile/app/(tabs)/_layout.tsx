import { Platform } from 'react-native';
import { RetainedTabs } from '@/features/navigation/retained-tabs';
import { Redirect, Tabs, usePathname } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { MainTabBar } from '@/features/navigation/main-tab-bar';
import { AccountLoadingScreen } from '@/features/account/account-loading-screen';
import { useSession } from '@/state';

const screenOptions = { headerShown: false };

function renderTabBar(props: BottomTabBarProps) {
  return <MainTabBar {...props} />;
}

export default function TabsLayout() {
  const { user, loading, sessionError } = useSession();
  const pathname = usePathname();
  const redirect = pathname === '/profile' ? '/profile' : undefined;
  if (loading) return <AccountLoadingScreen />;
  if (sessionError || !user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect } }} />;
  if (!user.username) return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect } }} />;

  if (Platform.OS === 'android') return <RetainedTabs />;
  return (
    <Tabs screenOptions={screenOptions} tabBar={renderTabBar}>
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}
