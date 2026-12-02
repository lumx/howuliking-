import { useRouter } from 'expo-router';
import { DoneButton } from '@/components/done-button';
import { ErrorState, Header, ScrollScreen } from '@/components/ui';

export function RoundUnavailable() {
  const router = useRouter();
  return <ScrollScreen accent="round">
    <Header banner="round" title="Round unavailable" right={<DoneButton label="Back" />} />
    <ErrorState message="You can’t open this invitation with this account."
      action={{ label: 'Go to Home', onPress: () => router.dismissTo('/(tabs)') }} />
  </ScrollScreen>;
}
