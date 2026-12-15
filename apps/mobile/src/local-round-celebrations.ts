import AsyncStorage from '@react-native-async-storage/async-storage';
import { AccessibilityInfo } from 'react-native';
import { playHaptic } from '@/haptics';
import { roundCelebrations } from '@/features/voting/round-celebration';

export const localRoundCelebrations = roundCelebrations(AsyncStorage);

const listeners = new Set<{ accountId: string; roundId: string; show: () => void }>();

export function onRoundCelebrated(accountId: string, roundId: string, show: () => void) {
  const listener = { accountId, roundId, show };
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function celebrateRound(accountId: string, roundId: string, firstBallot: boolean, stillCurrent: () => boolean) {
  if (!await localRoundCelebrations.claim(accountId, roundId, firstBallot, stillCurrent) || !stillCurrent()) return;
  for (const listener of listeners) {
    if (listener.accountId === accountId && listener.roundId === roundId) listener.show();
  }
  playHaptic('celebration');
  AccessibilityInfo.announceForAccessibility('All votes in.');
}
