import { useRouter } from 'expo-router';
import { exitScreen } from '@/features/navigation/done-button';
import { GalleryBack } from '@/design-system/art';
import { ErrorState, Header, ScrollScreen } from '@/design-system/ui';

export function RoundUnavailable({ fromNotification = false }: { fromNotification?: boolean } = {}) {
  const router = useRouter();
  const destination = fromNotification ? '/activity' : '/(tabs)';
  return <ScrollScreen accent="round">
    <GalleryBack onPress={() => exitScreen(router, destination)} />
    <Header banner="round" title="Round unavailable" />
    <ErrorState message={fromNotification ? 'This round is unavailable for this account.'
      : 'Open the link with the account your friend invited, or ask them for a new invitation.'}
      action={{ label: fromNotification ? 'Back to Notifications' : 'Go to Home', onPress: () => router.dismissTo(destination) }} />
  </ScrollScreen>;
}
