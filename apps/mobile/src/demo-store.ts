import type { Group, Person, Template } from './api';
import { demoGroups, seedDemoRounds, type DemoRoundEntry } from './demo-data.ts';

const storageKey = 'hul-demo-data';
export const initialDemoPreferences = { friendActivity: true, roundInvites: true, roundUpdates: true };
export type DemoPreference = keyof typeof initialDemoPreferences;
type DemoData = {
  version: 1;
  rounds: DemoRoundEntry[];
  groups: Omit<Group, 'members'>[];
  templates: Template[];
  notificationPreferences: Record<DemoPreference, boolean>;
  profile?: Person;
};
type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

function savedDate(value: unknown) {
  if (typeof value !== 'string') throw new Error('Invalid saved demo date');
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid saved demo date');
  return date;
}

function readData(raw: string): DemoData {
  const data = JSON.parse(raw) as Partial<DemoData> | null;
  if (data?.version !== 1 || !Array.isArray(data.rounds) || !Array.isArray(data.groups)
    || !Array.isArray(data.templates) || !data.notificationPreferences) {
    throw new Error('Could not read the saved demo data');
  }
  return {
    ...data,
    version: 1,
    groups: data.groups,
    // Older demo snapshots included five read-only starters alongside personal UUIDs.
    templates: data.templates.filter(item => !/^t-[1-5]$/.test(item.id)),
    notificationPreferences: data.notificationPreferences,
    rounds: data.rounds.map(({ round, ballots, ownBallot, ...entry }) => ({
      ...entry,
      round: { ...round, openedAt: savedDate(round.openedAt), closesAt: round.closesAt === null ? null : savedDate(round.closesAt) },
      ballots: ballots.map(ballot => ({ ...ballot, submittedAt: savedDate(ballot.submittedAt) })),
      ...(ownBallot && { ownBallot: { ...ownBallot, submittedAt: savedDate(ownBallot.submittedAt) } }),
    })),
  };
}

export function createDemoStore(storage: Storage) {
  let data: DemoData | undefined;
  let pending = Promise.resolve();
  const listeners = new Set<() => void>();

  function serialize<T>(operation: () => Promise<T>) {
    const result = pending.then(operation);
    pending = result.then(() => {}, () => {});
    return result;
  }

  function publish(next?: DemoData) {
    data = next;
    for (const listener of listeners) listener();
  }

  async function load(): Promise<DemoData> {
    if (data) return data;
    const raw = await storage.getItem(storageKey);
    const next = raw === null ? {
      version: 1 as const, rounds: seedDemoRounds(), groups: demoGroups, templates: [],
      notificationPreferences: initialDemoPreferences,
    } : readData(raw);
    if (raw === null) await storage.setItem(storageKey, JSON.stringify(next));
    publish(next);
    return next;
  }

  return {
    getSnapshot: () => data,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    load: () => serialize(load),
    update: (change: (current: DemoData) => DemoData) => serialize(async () => {
      const current = await load();
      const next = change(current);
      if (next === current) return;
      await storage.setItem(storageKey, JSON.stringify(next));
      publish(next);
    }),
    publishRound: (key: string, prepare: () => Promise<{ entry: DemoRoundEntry; discardPhotos: () => void }>) => serialize(async () => {
      const current = await load();
      const saved = current.rounds.find(entry => entry.publishKey === key);
      if (saved) return saved;
      const { entry, discardPhotos } = await prepare();
      const next = { ...current, rounds: [...current.rounds, entry] };
      try {
        await storage.setItem(storageKey, JSON.stringify(next));
      } catch (error) {
        discardPhotos();
        throw error;
      }
      publish(next);
      return entry;
    }),
    deleteAccount: () => serialize(async () => {
      await storage.removeItem(storageKey);
      publish();
    }),
  };
}
