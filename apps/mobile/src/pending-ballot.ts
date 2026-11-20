import * as SecureStore from 'expo-secure-store';
import type { Score } from '@howuliking/api-client';

function key(accountId: string, roundId: string) {
  return `howuliking.ballot.${accountId}.${roundId}`;
}

export async function readPendingBallot(accountId: string, roundId: string): Promise<Score[] | undefined> {
  const saved = await SecureStore.getItemAsync(key(accountId, roundId));
  return saved ? JSON.parse(saved) : undefined;
}

export function savePendingBallot(accountId: string, roundId: string, scores: Score[]) {
  return SecureStore.setItemAsync(key(accountId, roundId), JSON.stringify(scores), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export function clearPendingBallot(accountId: string, roundId: string) {
  return SecureStore.deleteItemAsync(key(accountId, roundId));
}
