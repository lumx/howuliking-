import { FetchError } from '@howuliking/api-client';
import { getNetworkStateAsync } from 'expo-network';

export async function failedOffline(cause: unknown) {
  if (!(cause instanceof FetchError)) return false;
  const network = await getNetworkStateAsync().catch(() => undefined);
  return network?.isConnected === false;
}

export function offlineMessage(subject: string) {
  return `You’re offline. Reconnect to load ${subject}.`;
}
