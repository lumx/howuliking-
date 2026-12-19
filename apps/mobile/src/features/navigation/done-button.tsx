import type { useRouter, Href } from 'expo-router';

export function exitScreen(router: ReturnType<typeof useRouter>, fallback: Href = '/(tabs)') {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}
