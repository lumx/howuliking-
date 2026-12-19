import { SerialQueue } from '../../serial-queue.ts';
import * as SecureStore from 'expo-secure-store';
import type { Score } from '@howuliking/api-client';
import { eraseAccountBallots } from '@/ballot-erasure';

export function pendingBallotStorageKey(accountId: string, roundId: string) {
  return `howuliking.ballot.${accountId}.${roundId}`;
}

function parseScores(value: string | null): Score[] | undefined {
  if (!value) return undefined;
  try {
    const scores: unknown = JSON.parse(value);
    if (Array.isArray(scores) && scores.length > 0 && scores.every((item) =>
      typeof item?.questionId === 'string' && Number.isInteger(item.score) && item.score >= 0 && item.score <= 5)) {
      return scores as Score[];
    }
  } catch { /* A malformed saved ballot cannot be retried. */ }
}

// SecureStore writes and account deletion must not interleave. This also keeps
// two mounted copies of the round from racing their pending ballot state.
const queue = new SerialQueue();

export function readPendingBallot(accountId: string, roundId: string): Promise<Score[] | undefined> {
  return queue.run(async () => parseScores(
    await SecureStore.getItemAsync(pendingBallotStorageKey(accountId, roundId))), accountId);
}

export function savePendingBallot(accountId: string, roundId: string, scores: Score[]) {
  return queue.run(() => SecureStore.setItemAsync(
    pendingBallotStorageKey(accountId, roundId), JSON.stringify(scores), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }), accountId);
}

export function clearPendingBallot(accountId: string, roundId: string) {
  return queue.run(() => SecureStore.deleteItemAsync(pendingBallotStorageKey(accountId, roundId)), accountId);
}

/** Erase all account-owned ballot keys, including legacy per-round entries. */
export function clearPendingBallots(accountId: string) {
  return queue.run(() => eraseAccountBallots(accountId), accountId);
}
