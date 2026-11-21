import * as SecureStore from 'expo-secure-store';
import type { Score } from '@howuliking/api-client';

function key(accountId: string, roundId: string) {
  return `howuliking.ballot.${accountId}.${roundId}`;
}

export async function readPendingBallot(accountId: string, roundId: string): Promise<Score[] | undefined> {
  const saved = await SecureStore.getItemAsync(key(accountId, roundId));
  if (!saved) return undefined;
  try {
    const scores = JSON.parse(saved);
    if (Array.isArray(scores) && scores.length > 0 && scores.every((item) =>
      typeof item?.questionId === 'string' && Number.isInteger(item.score) && item.score >= 0 && item.score <= 5)) {
      return scores;
    }
  } catch { /* A malformed saved ballot cannot be retried. */ }
}

export function savePendingBallot(accountId: string, roundId: string, scores: Score[]) {
  return SecureStore.setItemAsync(key(accountId, roundId), JSON.stringify(scores), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export function clearPendingBallot(accountId: string, roundId: string) {
  return SecureStore.deleteItemAsync(key(accountId, roundId));
}
