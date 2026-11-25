import AsyncStorage from '@react-native-async-storage/async-storage';

export type GroupAttempt = {
  key: string;
  name: string;
  memberIds: string[];
};

type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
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

export function createGroupAttemptStorage(storage: Storage) {
  let writes = Promise.resolve();

  function serialize<T>(operation: () => Promise<T>) {
    const result = writes.then(operation);
    writes = result.then(() => {}, () => {});
    return result;
  }

  async function read(accountId: string) {
    return parse(await storage.getItem(groupAttemptStorageKey(accountId)));
  }

  return {
    read: (accountId: string) => serialize(() => read(accountId)),
    begin: (accountId: string, name: string, memberIds: string[], createKey: () => string) =>
      serialize(async () => {
        const input = normalize(name, memberIds);
        const existing = await read(accountId);
        if (existing && existing.name === input.name
            && existing.memberIds.length === input.memberIds.length
            && existing.memberIds.every((id, index) => id === input.memberIds[index])) {
          return existing;
        }
        const attempt = { key: createKey(), ...input };
        await storage.setItem(groupAttemptStorageKey(accountId), JSON.stringify(attempt));
        return attempt;
      }),
    finish: (accountId: string, key: string) => serialize(async () => {
      if ((await read(accountId))?.key === key) await storage.removeItem(groupAttemptStorageKey(accountId));
    }),
    clear: (accountId: string) => serialize(() => storage.removeItem(groupAttemptStorageKey(accountId))),
  };
}

export const pendingGroupAttempts = createGroupAttemptStorage(AsyncStorage);
