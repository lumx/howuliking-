export type InviteAttempt = { key: string; friendIds: string[] };

type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

export const inviteStoragePrefix = (account: string) => `hul-pending-invites-${account}:`;

export function pendingInvites(storage: Storage) {
  // Navigation can briefly mount two copies of the same round. Serialize local
  // state changes so both sends carry the same receipt key.
  let writes = Promise.resolve();
  function serialize<T>(action: () => Promise<T>) {
    const result = writes.then(action);
    writes = result.then(() => {}, () => {});
    return result;
  }

  async function read(account: string, round: string): Promise<InviteAttempt | undefined> {
    const saved = await storage.getItem(inviteStoragePrefix(account) + round);
    if (saved === null) return;
    const attempt = JSON.parse(saved);
    if (typeof attempt?.key !== 'string' || !attempt.key || !Array.isArray(attempt.friendIds)
      || !attempt.friendIds.length || !attempt.friendIds.every((id: unknown) => typeof id === 'string')) {
      throw new Error('Could not read the saved invitations.');
    }
    return attempt;
  }

  return {
    read: (account: string, round: string) => serialize(() => read(account, round)),
    begin: (account: string, round: string, create: () => InviteAttempt) => serialize(async () => {
      const existing = await read(account, round);
      if (existing) return existing;
      const attempt = create();
      if (!attempt.friendIds.length) throw new Error('Choose at least one friend.');
      await storage.setItem(inviteStoragePrefix(account) + round, JSON.stringify(attempt));
      return attempt;
    }),
    discard: (account: string, round: string) => serialize(() => storage.removeItem(inviteStoragePrefix(account) + round)),
    finish: (account: string, round: string, key: string) => serialize(async () => {
      if ((await read(account, round))?.key === key) await storage.removeItem(inviteStoragePrefix(account) + round);
    }),
  };
}
