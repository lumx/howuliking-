import { useRouter } from 'expo-router';
import { DoneButton } from '@/components/done-button';
import { ErrorState, Header, ScrollScreen } from '@/components/ui';

export function RoundUnavailable() {
  const router = useRouter();
  return <ScrollScreen accent="round">
    <Header banner="round" title="Round unavailable" right={<DoneButton label="Back" />} />
    <ErrorState message="Open the link with the account your friend invited, or ask them for a new invitation."
      action={{ label: 'Go to Home', onPress: () => router.dismissTo('/(tabs)') }} />
  </ScrollScreen>;
}
