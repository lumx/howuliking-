import { useRouter, type Href } from 'expo-router';
import { Button } from '@/design-system/ui';

export function exitScreen(router: ReturnType<typeof useRouter>, fallback: Href = '/(tabs)') {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

export function DoneButton({ label = 'Done', disabled, fallback }: { label?: string; disabled?: boolean; fallback?: Href }) {
  const router = useRouter();
  return <Button label={label} variant="ghost" disabled={disabled} onPress={() => exitScreen(router, fallback)} />;
}
