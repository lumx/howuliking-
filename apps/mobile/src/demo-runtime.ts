import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { randomUUID } from 'expo-crypto';
import type { Group, Score } from '@howuliking/api-client';
import type { Person, Template } from '@/api';
import type { RoundDraft } from '@/features/rounds/round-draft';
import { createDemoPublishedRound, currentDemoRound, demoPeople, submitDemoBallot, type DemoRoundEntry } from './demo-data';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { createDemoStore, initialDemoPreferences, type DemoPreference } from './demo-store';

export const demoMode = __DEV__ && Constants.expoConfig?.extra?.profile === 'local' && process.env.EXPO_PUBLIC_DEMO_MODE === 'true';
export const demoStore = createDemoStore(AsyncStorage);

const empty = { groups: [] as Group[], templates: [] as Template[], rounds: [] as DemoRoundEntry[],
  notificationPreferences: initialDemoPreferences };
const people: Person[] = demoMode ? demoPeople : [];
const subscribe = demoMode ? demoStore.subscribe : () => () => {};

export function useDemoData() {
  const snapshot = useSyncExternalStore(subscribe, demoStore.getSnapshot, demoStore.getSnapshot);
  const data = demoMode && snapshot ? snapshot : empty;
  return { people, groups: data.groups, templates: data.templates,
    demoPreferences: data.notificationPreferences, rounds: data.rounds };
}

export function useDemoRounds() {
  const { rounds: storedRounds } = useDemoData();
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
  return useMemo(() => storedRounds.map(entry => currentDemoRound(entry, demoClock)),
    [storedRounds, demoClock]);
}

export async function saveDemoGroup(id: string | undefined, name: string, add: string[], remove: string[]) {
  const key = id ?? `g-${randomUUID()}`;
  await demoStore.update(current => {
    const groups = id ? current.groups.map(group => {
      if (group.id !== id) return group;
      const members = new Set([...group.memberIds, ...add]);
      remove.forEach(member => members.delete(member));
      return { ...group, name, memberIds: [...members] };
    }) : [...current.groups, { id: key, name, memberIds: add }];
    return { ...current, groups };
  });
  return key;
}

export const deleteDemoGroup = (id: string) => demoStore.update(current => ({
  ...current, groups: current.groups.filter(group => group.id !== id),
}));

export async function publishDemoRound(draft: RoundDraft, friendIds: string[], user: Person | null, sessionId: string) {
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
}

export const hideDemoRound = (id: string, hidden: boolean) => demoStore.update(current => ({
  ...current,
  rounds: current.rounds.map(entry => entry.round.id === id && entry.round.role === 'HOST'
    ? { ...entry, round: { ...entry.round, hidden } } : entry),
}));
export const voteInDemoRound = (id: string, scores: Score[]) => demoStore.update(current => ({
  ...current,
  rounds: current.rounds.map(entry => entry.round.id === id ? submitDemoBallot(entry, scores) : entry),
}));
export const setDemoTemplates = (change: (current: Template[]) => Template[]) => demoStore.update(current => ({
  ...current, templates: change(current.templates),
}));
export const saveDemoPreference = (key: DemoPreference, value: boolean) => demoStore.update(current => ({
  ...current, notificationPreferences: { ...current.notificationPreferences, [key]: value },
}));
