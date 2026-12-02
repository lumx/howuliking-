type Participation = { invitedCount: number; votedCount: number };

export function allVotesIn(summary?: Participation) {
  return Boolean(summary && summary.votedCount > 0 && summary.votedCount === summary.invitedCount);
}

export function justReceivedAllVotes(previous: Participation | undefined, current: Participation) {
  return Boolean(previous && current.votedCount > previous.votedCount && !allVotesIn(previous) && allVotesIn(current));
}

export async function confirmRoundCompletion(
  read: () => Promise<{ role: string; summary: Participation }>, stillCurrent: () => boolean,
) {
  if (!stillCurrent()) return;
  try {
    const { role, summary } = await read();
    if (stillCurrent() && role === 'HOST' && allVotesIn(summary)) return summary;
  } catch { /* An unavailable result cannot confirm the celebration. */ }
}

type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

export const roundCelebrationStoragePrefix = (accountId: string) => `round.celebrated.${accountId}.`;

export function roundCelebrations(storage: Storage) {
  const pending = new Map<string, Promise<boolean>>();
  const keyFor = (accountId: string, roundId: string) => roundCelebrationStoragePrefix(accountId) + roundId;

  return {
    async claim(accountId: string, roundId: string, firstBallot: boolean, stillWatching: () => boolean) {
      const key = keyFor(accountId, roundId);
      if (pending.has(key)) return false;
      const save = async () => {
        if (await storage.getItem(key) || !stillWatching()) return false;
        await storage.setItem(key, firstBallot ? 'first-ballot' : 'complete');
        return stillWatching();
      };
      // The sticker still renders from the API when local storage is unavailable.
      const claim = save().catch(() => false);
      pending.set(key, claim);
      try {
        return await claim;
      } finally {
        pending.delete(key);
      }
    },
    async celebratedFirstBallot(accountId: string, roundId: string) {
      const key = keyFor(accountId, roundId);
      await pending.get(key);
      return await storage.getItem(key).catch(() => null) === 'first-ballot';
    },
  };
}
