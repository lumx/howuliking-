import { Redirect, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Screen } from '@/components/ui';
import { useSession } from '@/state';
import { useColors } from '@/theme';

export default function TabsLayout() {
  const colors = useColors();
  const { user, loading } = useSession();
  if (loading) return <Screen />;
  if (!user) return <Redirect href="/" />;
  if (!user.username) return <Redirect href="/(auth)/profile-setup" />;

  return <Tabs screenOptions={{
    headerShown: false,
    tabBarActiveTintColor: colors.coral,
    tabBarInactiveTintColor: colors.muted,
    tabBarStyle: { backgroundColor: colors.paper, borderTopColor: colors.line },
  }}>
    <Tabs.Screen name="index" options={{
      title: 'Home', tabBarIcon: ({ color, size }) => <Ionicons name="home-outline" style={{ color }} size={size} />,
    }} />
    <Tabs.Screen name="activity" options={{
      title: 'Activity', tabBarIcon: ({ color, size }) => <Ionicons name="notifications-outline" style={{ color }} size={size} />,
    }} />
    <Tabs.Screen name="profile" options={{
      title: 'Profile', tabBarIcon: ({ color, size }) => <Ionicons name="person-outline" style={{ color }} size={size} />,
    }} />
  </Tabs>;
}
