import { LoadingState, Screen } from '@/design-system/ui';

export function AccountLoadingScreen({ message = 'Loading your account…' }: { message?: string }) {
  return <Screen><LoadingState fill message={message} /></Screen>;
}
