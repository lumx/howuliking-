import { DirectoryProvider } from './directory-query';
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { randomUUID } from 'expo-crypto';
import type { Score } from '@howuliking/api-client';
import { api, newIdempotencyKey, type Group, type Person, type Template } from '@/api';
import { pendingGroupAttempts } from '@/group-attempt';
import type { RoundDraft } from '@/features/rounds/round-draft';
import { createDemoPublishedRound, currentDemoRound, demoPeople, submitDemoBallot, type DemoRoundEntry } from './demo-data.ts';
import { initialDemoPreferences, type DemoPreference } from './demo-store.ts';
import { demoMode, demoStore } from './demo-runtime';
import { useSession } from './session-state';

type DataContextValue = {
  people: Person[];
  groups: Group[];
  templates: Template[];
  setDemoTemplates: (change: (current: Template[]) => Template[]) => Promise<void>;
  demoRounds: DemoRoundEntry[];
  publishDemoRound: (draft: RoundDraft, friendIds: string[]) => Promise<DemoRoundEntry>;
  hideDemoRound: (id: string, hidden: boolean) => Promise<void>;
  voteInDemoRound: (id: string, scores: Score[]) => Promise<void>;
  demoPreferences: typeof initialDemoPreferences;
  saveDemoPreference: (key: DemoPreference, value: boolean) => Promise<void>;
  addGroup: (name: string, memberIds?: string[]) => Promise<string>;
  editGroup: (id: string, name: string, add: string[], remove: string[]) => Promise<void>;
  deleteGroup: (id: string) => Promise<void>;
};
const DataContext = createContext<DataContextValue | null>(null);
const noPeople: Person[] = [];
const noGroups: Omit<Group, 'members'>[] = [];
const noRounds: DemoRoundEntry[] = [];

export function DataProvider({ children }: PropsWithChildren) {
  const { user, sessionId, sessionAccountId } = useSession();
  const persistedDemo = useSyncExternalStore(demoStore.subscribe, demoStore.getSnapshot, demoStore.getSnapshot);
  const demo = demoMode ? persistedDemo : undefined;
  const people = demoMode ? demoPeople : noPeople;
  const storedGroups = demo?.groups ?? noGroups;
  const storedRounds = demo?.rounds ?? noRounds;
  const [demoClock, setDemoClock] = useState(Date.now);
  useEffect(() => {
    const deadlines = storedRounds.flatMap(({ round }) => round.status === 'OPEN' && round.closesAt ? [round.closesAt.getTime()] : []);
    if (!deadlines.length) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timer);
      const now = Date.now();
      setDemoClock(now);
      const next = Math.min(...deadlines.filter(deadline => deadline > now));
      if (Number.isFinite(next)) timer = setTimeout(schedule, Math.min(next - now, 2_147_483_647));
    }
    schedule();
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') schedule(); });
    return () => { clearTimeout(timer); foreground.remove(); };
  }, [storedRounds]);
  const demoRounds = useMemo(() => storedRounds.map(entry => currentDemoRound(entry, demoClock)),
    [storedRounds, demoClock]);
  const groups = useMemo(() => {
    const friends = new Map(people.map((person) => [person.id, person]));
    return storedGroups.map((item) => ({
      ...item,
      members: item.memberIds.map((id) => friends.get(id)).filter((person): person is Person => Boolean(person)),
    }));
  }, [people, storedGroups]);

  const addGroup = async (name: string, memberIds: string[] = []) => {
    if (demoMode) {
      const id = `g-${randomUUID()}`;
      await demoStore.update(current => ({ ...current, groups: [...current.groups, { id, name, memberIds }] }));
      return id;
    }
    if (!sessionId || !sessionAccountId) throw new Error('Your session expired. Please sign in again.');
    const attempt = await pendingGroupAttempts.begin(sessionAccountId, name, memberIds, newIdempotencyKey);
    const created = await api.createGroup(name, memberIds, sessionId, attempt.key);
    await pendingGroupAttempts.finish(sessionAccountId, attempt.key);
    return created.id;
  };

  const editGroup = async (id: string, name: string, add: string[], remove: string[]) => {
    if (demoMode) {
      await demoStore.update(current => ({
        ...current,
        groups: current.groups.map(group => {
          if (group.id !== id) return group;
          const members = new Set([...group.memberIds, ...add]);
          remove.forEach(member => members.delete(member));
          return { ...group, name, memberIds: [...members] };
        }),
      }));
      return;
    }
    if (!sessionId) throw new Error('Your session expired. Please sign in again.');
    await api.clients(sessionId).groups.editGroupMembers({ id, groupChanges: { name, add, remove } });
  };

  const deleteGroup = async (id: string) => {
    if (demoMode) {
      await demoStore.update(current => ({ ...current, groups: current.groups.filter(group => group.id !== id) }));
      return;
    }
    if (!sessionId) throw new Error('Your session expired. Please sign in again.');
    await api.deleteGroup(id, sessionId);
  };

  const publishDemoRound = async (draft: RoundDraft, friendIds: string[]) => {
    if (!demoMode || !user?.username || sessionId !== 'demo:me') throw new Error('Sign in to your demo profile.');
    return demoStore.publishRound(draft.idempotencyKey, async () => {
      const { saveDemoRoundPhotos } = await import('@/demo-photos');
      const { id, discardPhotos } = await saveDemoRoundPhotos(user.id, draft);
      try {
        return { entry: createDemoPublishedRound({
          id, publishKey: draft.idempotencyKey, host: user, title: draft.title,
          questions: draft.questions, friendIds, closesAt: draft.closesAt, votingDurationMinutes: draft.votingDurationMinutes,
        }), discardPhotos };
      } catch (error) {
        discardPhotos();
        throw error;
      }
    });
  };
  const hideDemoRound = (id: string, hidden: boolean) => demoStore.update(current => ({
    ...current,
    rounds: current.rounds.map(entry => entry.round.id === id && entry.round.role === 'HOST'
      ? { ...entry, round: { ...entry.round, hidden } } : entry),
  }));
  const voteInDemoRound = (id: string, scores: Score[]) => demoStore.update(current => ({
    ...current,
    rounds: current.rounds.map(entry => entry.round.id === id ? submitDemoBallot(entry, scores) : entry),
  }));
  const setDemoTemplates = (change: (current: Template[]) => Template[]) => demoStore.update(current => ({
    ...current, templates: change(current.templates),
  }));
  const saveDemoPreference = (key: DemoPreference, value: boolean) => demoStore.update(current => ({
    ...current, notificationPreferences: { ...current.notificationPreferences, [key]: value },
  }));

  return <DirectoryProvider><DataContext.Provider value={{ people, groups, templates: demo?.templates ?? [], setDemoTemplates,
    demoRounds, publishDemoRound, hideDemoRound, voteInDemoRound, demoPreferences: demo?.notificationPreferences ?? initialDemoPreferences, saveDemoPreference,
    addGroup, editGroup, deleteGroup }}>{children}</DataContext.Provider></DirectoryProvider>;
}
export function useData() { const context = useContext(DataContext); if (!context) throw new Error('DataProvider is missing'); return context; }
