import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { AccountLoadingScreen } from '@/components/account-loading-screen';
import { exitScreen } from '@/components/done-button';
import { GalleryBack, IdentityPoster } from '@/components/gallery-art';
import { RoundUnavailable } from '@/components/round-unavailable';
import { Button, Header, ScrollScreen } from '@/components/ui';
import { roundNotificationParams, roundReturnPath } from '@/auth-return';
import { roundRouteId } from '@/round-access';
import { useSession } from '@/state';

export default function RoundUniversalLink() {
  const { id: routeId, ...route } = useLocalSearchParams<{ id: string; source?: string; readNotificationId?: string; pushInvite?: string }>();
  const id = roundRouteId(routeId);
  const { loading, sessionId, sessionError, demoMode } = useSession();
  const router = useRouter();
  const context = roundNotificationParams(route);
  const fromNotification = context.source === 'notification';
  if (!id) return <RoundUnavailable fromNotification={fromNotification} />;
  if (loading) return <AccountLoadingScreen message="Loading invitation…" />;
  if (sessionId || sessionError || demoMode) {
    return <Redirect href={{ pathname: '/round/[id]', params: { id, ...context } }} />;
  }
  return (
    <ScrollScreen>
      <GalleryBack onPress={() => exitScreen(router)} />
      <IdentityPoster />
      <Header title="Round invitation" subtitle="Sign in with the account your friend invited." />
      <Button label="Continue with email" onPress={() =>
        router.push({ pathname: '/(auth)/sign-in', params: { redirect: roundReturnPath(id, context) } })} />
    </ScrollScreen>
  );
}
