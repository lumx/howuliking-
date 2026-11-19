import { Redirect } from 'expo-router';
import { Button, Header, Screen } from '@/components/ui';
import { useSession } from '@/state';

export default function Index() {
  const { user, loading, sessionError, reloadProfile, signOut } = useSession();

  if (loading) return <Screen />;
  if (sessionError) return (
    <Screen>
      <Header title={sessionError} subtitle="Try again when your device is unlocked and online." />
      <Button label="Try again" onPress={() => { void reloadProfile(); }} />
      <Button label="Sign out" variant="ghost" onPress={() => { void signOut().catch(() => {}); }} />
    </Screen>
  );
  if (!user) return <Redirect href="/(auth)/sign-in" />;
  if (!user.username) return <Redirect href="/(auth)/profile-setup" />;
  return <Redirect href="/(tabs)" />;
}
