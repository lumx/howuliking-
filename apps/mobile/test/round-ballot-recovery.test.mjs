import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';
import { seedDemoRounds } from '../src/demo-data.ts';
import { createDemoStore } from '../src/demo-store.ts';

const react = JSON.stringify(import.meta.resolve('react'));
const source = path => JSON.stringify(import.meta.resolve(path));
const fixture = globalThis.roundBallotFixture = {};
registerProvider('/round/%5Bid%5D.tsx', {
  'react-native': `
    export const AccessibilityInfo = { announceForAccessibility(message) { roundBallotFixture.announcements.push(message); }, sendAccessibilityEvent() {} },
      AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      BackHandler = AppState, Platform = { OS: 'android' }, Share = {},
      View = ({children}) => children, ScrollView = View, Pressable = View, Text = () => null, Image = Text,
      useWindowDimensions = () => ({height: 800});
  `,
  '@react-native-async-storage/async-storage': 'export default {};',
  'expo-crypto': 'export { randomUUID } from "node:crypto";',
  'expo-network': `export const addNetworkStateListener = listener => {
      roundBallotFixture.network = listener;
      return { remove() { roundBallotFixture.network = undefined; } };
    },
    getNetworkStateAsync = async () => ({isConnected: true});`,
  'expo-router': `
    import { useEffect } from ${react};
    const router = { replace: route => roundBallotFixture.navigation.push(route) };
    export const useRouter = () => router, Redirect = () => null,
      useLocalSearchParams = () => ({id: roundBallotFixture.round.id}),
      useFocusEffect = effect => useEffect(effect, [effect]);
  `,
  '@howuliking/api-client': `
    export class ResponseError extends Error {}
    export class RoundsApi { async getRound() { roundBallotFixture.reads++;
      if (roundBallotFixture.roundError) throw roundBallotFixture.roundError;
      return roundBallotFixture.round;
    }
    async sendRoundReminder() {
      roundBallotFixture.reminderCalls++;
      if (roundBallotFixture.reminderError) throw roundBallotFixture.reminderError;
      return { remindedCount: roundBallotFixture.reminderResult };
    } }
    export class VotingApi {
      async submitBallot(input) {
        roundBallotFixture.submissions.push(input.ballotInput.scores);
        roundBallotFixture.round = { ...roundBallotFixture.round, voted: true };
        if (roundBallotFixture.submitError) throw roundBallotFixture.submitError;
        return { scores: input.ballotInput.scores, submittedAt: new Date('2026-12-03T19:00:00Z'),
          summary: { invitedCount: 2, votedCount: 1, average: null, questions: [] } };
      }
      getRoundResultsRaw() {
        roundBallotFixture.resultReads++;
        if (roundBallotFixture.resultError) return Promise.reject(roundBallotFixture.resultError);
        return new Promise(() => {});
      }
    }
  `,
  '@/api': 'export const api = {}, createApiConfiguration = () => ({}), isApiSessionCurrent = () => true, newIdempotencyKey = () => "key";',
  '@/api-errors': 'export const accessDenialStatus = error => error.response?.status, describeApiError = (_error, message) => ({ message });',
  '@/auth-return': 'export const roundNotificationParams = () => ({}), roundReturnPath = id => `/r/${id}`;',
  '@/client-policy': `export * from ${source('../src/client-policy.ts')};`,
  '@/round-access': `export * from ${source('../src/round-access.ts')};`,
  '@/round-deadline': `export * from ${source('../src/round-deadline.ts')};`,
  '@/demo-data': `export { demoRoundResults } from ${source('../src/demo-data.ts')};`,
  '@/demo-photos': 'export const demoRoundPhoto = () => 1;',
  '@/test-ids': `export * from ${source('../src/test-ids.ts')};`,
  '@/use-focused-reload': `export * from ${source('../src/use-focused-reload.ts')};`,
  '@/pending-invites': 'export const pendingInvites = () => ({ discard: async () => {} });',
  '@/pending-ballot': `
    export const readPendingBallot = async () => {
      if (roundBallotFixture.storageFailed) throw new Error('Storage unavailable');
      return roundBallotFixture.pending;
    };
    export const clearPendingBallot = async () => {},
      savePendingBallot = async () => { roundBallotFixture.writes++; };
  `,
  '@/push-open': 'export const nativeNotificationVisits = { invite: () => undefined };',
  '@/product-analytics': 'export const useProductAnalytics = () => roundBallotFixture.analytics;',
  '@/activity-read': 'export const useMarkActivityAfterLoad = () => {};',
  '@/foreground-notifications': 'export const foregroundPush = { subscribe: () => () => {} };',
  '@/round-celebration': 'export const allVotesIn = () => false, justReceivedAllVotes = () => false;',
  '@/local-round-celebrations': 'export const celebrateRound = () => {}, onRoundCelebrated = () => () => {};',
  '@/haptics': 'export const playHaptic = () => {};',
  '@/state': `import { useSyncExternalStore } from ${react};
    import { submitDemoBallot } from ${source('../src/demo-data.ts')};
    const empty = () => undefined, unsubscribe = () => () => {};
    export const useSession = () => ({ user: { id: 'voter', username: 'test' }, sessionId: 'session',
      demoMode: roundBallotFixture.demoMode, signOut: roundBallotFixture.signOut });
    export function useData() {
      const store = roundBallotFixture.demoStore;
      const saved = useSyncExternalStore(store?.subscribe ?? unsubscribe, store?.getSnapshot ?? empty);
      return { demoRounds: saved?.rounds ?? roundBallotFixture.demoRounds, voteInDemoRound: (id, scores) =>
        store.update(data => ({ ...data, rounds: data.rounds.map(entry =>
          entry.round.id === id ? submitDemoBallot(entry, scores) : entry) })) };
    }`,
  '@/theme': 'export const themedStyles = () => () => ({}), radius = {}, spacing = {}, typography = {}, useColors = () => ({}), roundPhotoAspectRatio = 1;',
  '@/media': 'export const AuthenticatedImage = () => null;',
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/done-button': 'export const exitScreen = () => {};',
  '@/components/gallery-art': 'export const GalleryBack = () => null;',
  '@/components/submitted-ballots': 'export const SubmittedBallots = () => null;',
  '@/components/star-score': 'export const maxScore = 5;',
  '@/components/round-ratings': `export const RatingScoreboard = () => null,
    RatingSummary = props => { roundBallotFixture.summary = props; return null; }, RoundHighlight = () => null,
    RoundBallot = props => { roundBallotFixture.ballot = props; return null; };`,
  '@/components/all-votes-sticker': 'export const AllVotesSticker = () => null;',
  '@/components/round-unavailable': 'export const RoundUnavailable = () => { roundBallotFixture.unavailable = true; return null; };',
  '@/components/dialog': 'export const Dialog = ({children}) => children;',
  '@/components/safety-report-dialog': 'export const SafetyReportDialog = () => null;',
  '@/components/recipient-picker': 'export const AudienceCount = () => null, RecipientPicker = () => null, useAudience = () => ({});',
  '@/components/ui': `
    const container = ({children}) => children;
    const empty = () => null;
    export const Screen = container, ScrollScreen = container, KeyboardLayout = container, ActionFooter = container,
      IconButton = empty, FieldError = empty, Header = empty, ScreenHeader = empty;
    export const OptionsButton = props => { roundBallotFixture.buttons.set(props.label, props); return null; };
    export const ErrorState = props => { roundBallotFixture.errorState = props; return null; };
    export const Button = props => { roundBallotFixture.buttons.set(props.label, props); return null; };
    export const Notice = ({message, action}) => { if (message) roundBallotFixture.notices.set(message, action); return null; };
  `,
});

const { default: RoundScreen } = await import('../app/round/[id].tsx');

function prepareRemoteBallot(overrides = {}) {
  globalThis.requestAnimationFrame = setImmediate;
  globalThis.cancelAnimationFrame = clearImmediate;
  Object.assign(fixture, {
    round: {
      id: '00000000-0000-0000-0000-000000000001', role: 'VOTER', status: 'OPEN', title: 'Test round',
      closesAt: new Date('2030-01-01'), host: { displayName: 'Host' }, questions: [{ id: 'question', label: 'How is it?' }],
    },
    demoMode: false, demoStore: undefined, storageFailed: false, pending: undefined, reads: 0, writes: 0, submissions: [], announcements: [],
    resultReads: 0, resultError: new Error('Temporary outage'), submitError: undefined, roundError: undefined,
    navigation: [], signOut: async () => {},
    reminderCalls: 0, reminderError: undefined, reminderResult: undefined,
    summary: undefined, unavailable: false, buttons: new Map(), notices: new Map(),
    analytics: { begin: () => () => {}, record: () => {}, currentGrant: () => undefined },
    ...overrides,
  });
}

test('Android announces each changed ballot rating once, including zero', async t => {
  prepareRemoteBallot();
  const app = await mountProvider(RoundScreen, () => undefined);
  t.after(() => app.close());

  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.ballot.onScore('question', 4));

  assert.deepEqual(fixture.announcements, ['Selected 0 out of 5 for How is it?', 'Selected 4 out of 5 for How is it?']);
  assert.equal(fixture.ballot.scores.question, 4);
});

test('a rejected round session clears its local sign-in before returning to the invitation', async t => {
  let signOuts = 0;
  prepareRemoteBallot({
    roundError: Object.assign(new Error('Unauthorized'), { response: { status: 401 } }),
    signOut: async () => {
      assert.deepEqual(fixture.navigation, []);
      signOuts++;
    },
  });
  const app = await mountProvider(RoundScreen, () => undefined);
  t.after(() => app.close());

  assert.equal(fixture.errorState.message, 'Sign in again to continue.');
  assert.equal(signOuts, 0);
  await act(async () => fixture.errorState.action.onPress());
  assert.equal(signOuts, 1);
  assert.deepEqual(fixture.navigation, [{ pathname: '/(auth)/sign-in', params: { redirect: `/r/${fixture.round.id}` } }]);
});

test('a session storage failure opens the sign-in recovery screen with the original invitation', async t => {
  prepareRemoteBallot({
    roundError: Object.assign(new Error('Unauthorized'), { response: { status: 401 } }),
    signOut: async () => { throw new Error('Storage unavailable'); },
  });
  const app = await mountProvider(RoundScreen, () => undefined);
  t.after(() => app.close());

  await act(async () => fixture.errorState.action.onPress());
  assert.deepEqual(fixture.navigation, [{ pathname: '/(auth)/sign-in', params: { redirect: `/r/${fixture.round.id}` } }]);
});

test('a confirmed zero-score receipt survives a results outage and reconnect, and is cleared on access denial', async t => {
  t.mock.method(globalThis, 'setTimeout', () => 1);
  prepareRemoteBallot();
  const app = await mountProvider(RoundScreen, () => undefined);
  t.after(() => app.close());

  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.buttons.get('Review ratings').onPress());
  await act(async () => fixture.buttons.get('Submit ratings').onPress());

  assert.equal(fixture.reads, 1);
  assert.equal(fixture.resultReads, 1);
  assert.equal(fixture.submissions.length, 1);
  assert.equal(fixture.summary.ownBallot.scores[0].score, 0);
  assert.equal(fixture.summary.ownBallot.submittedAt.toISOString(), '2026-12-03T19:00:00.000Z');
  assert.equal(fixture.summary.summary.average, null);
  assert.equal(fixture.notices.has('This round may be out of date.'), true);

  await act(async () => fixture.network({ isConnected: false }));
  await act(async () => fixture.network({ isConnected: true }));
  assert.equal(fixture.reads, 2);
  assert.equal(fixture.resultReads, 2);
  assert.equal(fixture.summary.ownBallot.scores[0].score, 0);
  assert.equal(fixture.summary.ownBallot.submittedAt.toISOString(), '2026-12-03T19:00:00.000Z');
  assert.equal(fixture.summary.summary, undefined);

  fixture.resultError = Object.assign(new Error('Round unavailable'), { response: { status: 404 } });
  fixture.summary = undefined;
  await act(async () => fixture.notices.get('This round may be out of date.').onPress());
  assert.equal(fixture.resultReads, 3);
  assert.equal(fixture.submissions.length, 1);
  assert.equal(fixture.unavailable, true);
  assert.equal(fixture.summary, undefined);
});

test('a primary read confirms a lost receipt while results remain unavailable', async t => {
  t.mock.method(globalThis, 'setTimeout', () => 1);
  prepareRemoteBallot({ submitError: new Error('Ballot response lost') });
  const app = await mountProvider(RoundScreen, () => undefined);
  t.after(() => app.close());

  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.buttons.get('Review ratings').onPress());
  await act(async () => fixture.buttons.get('Submit ratings').onPress());
  assert.equal(fixture.notices.has('Your ratings are saved.'), false);

  await act(async () => fixture.buttons.get('Check submission').onPress());
  assert.equal(fixture.reads, 2);
  assert.equal(fixture.resultReads, 1);
  assert.deepEqual(fixture.submissions, [[{ questionId: 'question', score: 0 }]]);
  assert.equal(fixture.notices.has('Your ratings are saved.'), true);
  assert.equal(fixture.summary, undefined);
});

test('a saved receipt clears when the last successful access check expires', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  prepareRemoteBallot({ resultError: undefined });
  const app = await mountProvider(RoundScreen, () => undefined);
  t.after(() => app.close());

  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.buttons.get('Review ratings').onPress());
  await act(async () => fixture.buttons.get('Submit ratings').onPress());
  assert.equal(fixture.summary.ownBallot.scores[0].score, 0);

  fixture.summary = undefined;
  now = 30_000;
  await act(async () => t.mock.timers.tick(now));
  assert.equal(fixture.summary, undefined);
  assert.equal(fixture.resultReads, 1);
});

test('a local ballot read failure leaves the round viewable and protects an unresolved submission', async t => {
  t.mock.method(globalThis, 'setTimeout', () => 1);
  const pending = [{ questionId: 'question', score: 0 }];
  prepareRemoteBallot({ storageFailed: true, pending, resultError: undefined });
  const app = await mountProvider(RoundScreen, () => undefined);
  t.after(() => app.close());

  assert.equal(fixture.ballot.reviewing, false);
  await act(async () => fixture.ballot.onScore('question', 5));
  await act(async () => fixture.buttons.get('Review ratings').onPress());
  const blocked = fixture.buttons.get('Submit ratings');
  assert.equal(blocked.disabled, true);
  await act(async () => blocked.onPress());
  assert.deepEqual(fixture.submissions, []);
  assert.equal(fixture.writes, 0);

  fixture.storageFailed = false;
  await act(async () => fixture.notices.get('Couldn’t check for a saved submission on this device.').onPress());
  assert.equal(fixture.ballot.reviewing, true);
  assert.equal(fixture.ballot.scores.question, 0);
  await act(async () => fixture.buttons.get('Check submission').onPress());
  assert.equal(fixture.submissions.length, 0);
  await act(async () => fixture.buttons.get('Submit ratings again').onPress());
  assert.deepEqual(fixture.submissions, [pending]);
  assert.equal(fixture.writes, 0);
});

test('a demo ballot retries a storage failure and shows its original receipt after relaunch', async t => {
  let saved = null;
  let fail = false;
  const storage = {
    getItem: async () => saved,
    async setItem(_key, value) {
      if (fail) throw new Error('Storage unavailable');
      saved = value;
    },
  };
  const demoStore = createDemoStore(storage);
  const { round } = (await demoStore.load()).rounds[0];
  prepareRemoteBallot({ demoMode: true, demoStore, round });
  const app = await mountProvider(RoundScreen, () => undefined);
  let submittedAt;
  try {
    await act(async () => round.questions.forEach(({ id }, index) => fixture.ballot.onScore(id, index)));
    await act(async () => fixture.buttons.get('Review ratings').onPress());
    fail = true;
    await act(async () => fixture.buttons.get('Submit ratings').onPress());
    assert.equal(fixture.summary, undefined);
    assert.equal(fixture.notices.has('Couldn’t save your ratings on this device. Try again.'), true);
    fail = false;
    await act(async () => fixture.buttons.get('Submit ratings').onPress());
    submittedAt = fixture.summary.ownBallot.submittedAt;
  } finally {
    await app.close();
  }

  const reopened = createDemoStore(storage);
  await reopened.load();
  prepareRemoteBallot({ demoMode: true, demoStore: reopened, round });
  const relaunched = await mountProvider(RoundScreen, () => undefined);
  t.after(() => relaunched.close());
  assert.equal(fixture.summary.summary.votedCount, 3);
  assert.deepEqual(fixture.summary.ownBallot.scores.map(({ score }) => score), [0, 1, 2]);
  assert.deepEqual(fixture.summary.ownBallot.submittedAt, submittedAt);
  assert.equal(fixture.buttons.has('Submit ratings'), false);
  assert.equal(fixture.reads, 0);
  assert.equal(fixture.writes, 0);
  assert.deepEqual(fixture.submissions, []);
});

test('a missed closed demo invitation reaches the ended state with no ballot actions', async t => {
  const demoRounds = seedDemoRounds();
  const { round } = demoRounds.find(entry => entry.round.title === 'Throwback playlist');
  prepareRemoteBallot({ demoMode: true, demoRounds, round, errorState: undefined });
  const app = await mountProvider(RoundScreen, () => undefined);
  t.after(() => app.close());

  assert.equal(fixture.errorState.message, 'Voting ended before you submitted your ratings.');
  assert.equal(fixture.buttons.has('Review ratings'), false);
  assert.equal(fixture.summary, undefined);
  assert.equal(fixture.reads, 0);
});

test('a closed demo receipt keeps the voter’s zero and withholds group averages below three ballots', async t => {
  const demoRounds = seedDemoRounds();
  const { round } = demoRounds.find(entry => entry.round.title === 'Sunday sing-along');
  prepareRemoteBallot({ demoMode: true, demoRounds, round });
  const app = await mountProvider(RoundScreen, () => undefined);
  t.after(() => app.close());

  assert.equal(fixture.summary.closed, true);
  assert.equal(fixture.summary.summary.votedCount, 1);
  assert.equal(fixture.summary.summary.average, null);
  assert.deepEqual(fixture.summary.ownBallot.scores.map(({ score }) => score), [0, 4, 5]);
  assert.equal(fixture.buttons.has('Submit ratings'), false);
  assert.equal(fixture.reads, 0);
});


test('signed host round options show reminders only when the server advertises an unused capability', async () => {
  for (const [remindedCount, available] of [[undefined, false], [0, true], [2, false]]) {
    prepareRemoteBallot();
    fixture.round = { ...fixture.round, role: 'HOST', ...(remindedCount === undefined ? {} : { remindedCount }) };
    const app = await mountProvider(RoundScreen, () => undefined);
    try {
      await act(async () => fixture.buttons.get('Round options').onPress());
      assert.equal(fixture.buttons.has('Remind friends to vote'), available);
    } finally { await app.close(); }
  }
});

test('a lost reminder response is confirmed only when the latest host round has a positive count', async () => {
  for (const latestCount of [0, 2]) {
    prepareRemoteBallot({ reminderError: new Error('Temporary outage') });
    fixture.round = { ...fixture.round, role: 'HOST', remindedCount: 0 };
    const app = await mountProvider(RoundScreen, () => undefined);
    try {
      await act(async () => fixture.buttons.get('Round options').onPress());
      await act(async () => fixture.buttons.get('Remind friends to vote').onPress());
      fixture.round = { ...fixture.round, remindedCount: latestCount };
      await act(async () => fixture.buttons.get('Send reminder').onPress());
      assert.equal(fixture.reminderCalls, 1);
      assert.equal(fixture.notices.has('No friends are waiting to vote.'), false);
      assert.equal(fixture.notices.has('Couldn’t confirm the reminder. You can try again from Round options.'), latestCount === 0);
      assert.equal(fixture.notices.has('2 friends were reminded.'), latestCount === 2);
    } finally { await app.close(); }
  }
});
