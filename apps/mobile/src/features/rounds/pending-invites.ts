import { SerialQueue } from '../../serial-queue.ts';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type InviteAttempt = { key: string; friendIds: string[] };

export const inviteStoragePrefix = (account: string) => `hul-pending-invites-${account}:`;

// Navigation can briefly mount two copies of the same round. Serialize local
// state changes so both sends carry the same receipt key.
const queue = new SerialQueue();

async function read(account: string, round: string): Promise<InviteAttempt | undefined> {
  const saved = await AsyncStorage.getItem(inviteStoragePrefix(account) + round);
  if (saved === null) return;
  const attempt = JSON.parse(saved);
  if (typeof attempt?.key !== 'string' || !attempt.key || !Array.isArray(attempt.friendIds)
    || !attempt.friendIds.length || !attempt.friendIds.every((id: unknown) => typeof id === 'string')) {
    throw new Error('Could not read the saved invitations.');
  }
  return attempt;
}

export const invitations = {
  read: (account: string, round: string) => queue.run(() => read(account, round)),
  begin: (account: string, round: string, create: () => InviteAttempt) => queue.run(async () => {
    const existing = await read(account, round);
    if (existing) return existing;
    const attempt = create();
    if (!attempt.friendIds.length) throw new Error('Choose at least one friend.');
    await AsyncStorage.setItem(inviteStoragePrefix(account) + round, JSON.stringify(attempt));
    return attempt;
  }),
  discard: (account: string, round: string) => queue.run(() => AsyncStorage.removeItem(inviteStoragePrefix(account) + round)),
  finish: (account: string, round: string, key: string) => queue.run(async () => {
    if ((await read(account, round))?.key === key) await AsyncStorage.removeItem(inviteStoragePrefix(account) + round);
  }),
};
