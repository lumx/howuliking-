import { SerialQueue } from './serial-queue.ts';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type GroupAttempt = {
  key: string;
  name: string;
  memberIds: string[];
};

export const groupAttemptStorageKey = (accountId: string) => `hul-pending-group-${accountId}`;

function normalize(name: string, memberIds: string[]) {
  return { name: name.trim(), memberIds: [...new Set(memberIds)].sort() };
}

function parse(value: string | null): GroupAttempt | undefined {
  if (!value) return undefined;
  try {
    const attempt = JSON.parse(value) as Partial<GroupAttempt>;
    if (typeof attempt.key !== 'string' || !attempt.key || typeof attempt.name !== 'string'
      || !Array.isArray(attempt.memberIds) || !attempt.memberIds.every((id) => typeof id === 'string')) return undefined;
    return { key: attempt.key, name: attempt.name, memberIds: [...new Set(attempt.memberIds)].sort() };
  } catch {
    return undefined;
  }
}

const queue = new SerialQueue();

async function read(accountId: string) {
  return parse(await AsyncStorage.getItem(groupAttemptStorageKey(accountId)));
}

export const pendingGroupAttempts = {
  read: (accountId: string) => queue.run(() => read(accountId)),
  begin: (accountId: string, name: string, memberIds: string[], createKey: () => string) =>
    queue.run(async () => {
      const input = normalize(name, memberIds);
      const existing = await read(accountId);
      if (existing && existing.name === input.name
          && existing.memberIds.length === input.memberIds.length
          && existing.memberIds.every((id, index) => id === input.memberIds[index])) {
        return existing;
      }
      const attempt = { key: createKey(), ...input };
      await AsyncStorage.setItem(groupAttemptStorageKey(accountId), JSON.stringify(attempt));
      return attempt;
    }),
  finish: (accountId: string, key: string) => queue.run(async () => {
    if ((await read(accountId))?.key === key) await AsyncStorage.removeItem(groupAttemptStorageKey(accountId));
  }),
  clear: (accountId: string) => queue.run(() => AsyncStorage.removeItem(groupAttemptStorageKey(accountId))),
};
