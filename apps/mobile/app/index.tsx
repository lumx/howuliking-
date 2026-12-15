import { AccountLoadingScreen } from '@/features/account/account-loading-screen';
import { Redirect } from 'expo-router';
import { useSession } from '@/state';

export default function Index() {
  const { user, loading, sessionError } = useSession();

  if (loading) return <AccountLoadingScreen />;
  if (sessionError || !user) return <Redirect href="/(auth)/sign-in" />;
  if (!user.username) return <Redirect href="/(auth)/profile-setup" />;
  return <Redirect href="/(tabs)" />;
}
