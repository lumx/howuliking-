import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';
import { seedDemoRounds } from '../src/demo-data.ts';
import { createDemoStore } from '../src/demo-store.ts';

const fixture = {};
jest.doMock("react-native", () => {
  const AccessibilityInfo = { announceForAccessibility(message) { fixture.announcements.push(message); }, sendAccessibilityEvent() {} },
      AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      BackHandler = AppState, Platform = { OS: 'android' }, Share = {},
      View = ({children, ref}) => { if (ref) ref.current = {}; return children; }, ScrollView = ({children, onLayout}) => { fixture.layout = onLayout; return children; }, Pressable = View, Text = ({ children }) => { if (typeof children === 'string') fixture.copy?.add(children); return null; }, Image = Text,
      useWindowDimensions = () => fixture.dimensions ?? {height: 800, width: 390, fontScale: 1};
  return { AccessibilityInfo, AppState, BackHandler, Platform, Share, View, ScrollView, Pressable, Text, Image, useWindowDimensions };
});
jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {} }));
jest.doMock("expo-crypto", () => ({ randomUUID: jest.requireActual("node:crypto").randomUUID }));
jest.doMock("expo-network", () => ({ addNetworkStateListener: listener => {
      fixture.network = listener;
      return { remove() { fixture.network = undefined; } };
    }, getNetworkStateAsync: async () => ({isConnected: true}) }));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  const router = { replace: route => fixture.navigation.push(route) };
  return { useRouter: () => router, Redirect: () => null, useLocalSearchParams: () => ({id: fixture.round.id}), useFocusEffect: effect => useEffect(effect, [effect]) };
});
jest.doMock("@howuliking/api-client", () => {
  class ResponseError extends Error {}
  class RoundsApi { async getRound(input) { fixture.reads++;
      fixture.lastDetail = input;
      if (fixture.roundError) throw fixture.roundError;
      return fixture.round;
    }
    async sendRoundInvites(input) {
      fixture.invites.push(input);
      if (fixture.invites.length === 1) throw new Error('Response lost');
      return { addedCount: 1 };
    }
    async sendRoundReminder() {
      fixture.reminderCalls++;
      if (fixture.reminderError) throw fixture.reminderError;
      return { remindedCount: fixture.reminderResult };
    }
    async declineRound() { await fixture.declineRound(); }
  }
  class VotingApi {
      async submitBallot(input) {
        fixture.submissions.push(input.ballotInput.scores);
        if (fixture.submitError?.problem?.code === 'API_BUSY') throw fixture.submitError;
        fixture.round = { ...fixture.round, voted: true };
        if (fixture.submitError) throw fixture.submitError;
        return { scores: input.ballotInput.scores, submittedAt: new Date('2026-12-03T19:00:00Z'),
          summary: { invitedCount: 2, votedCount: 1, average: null, questions: [] } };
      }
      getRoundResultsRaw(input, { signal }) {
        fixture.resultsSignal = signal;
        fixture.resultReads++;
        if (fixture.results) return fixture.results(input);
        if (fixture.resultError) return Promise.reject(fixture.resultError);
        return new Promise(() => {});
      }
    }
  return { ResponseError, RoundsApi, VotingApi };
});
jest.doMock("@/api", () => ({ createApiConfiguration: () => ({}), isApiSessionCurrent: () => true, newIdempotencyKey: () => "key" }));
jest.doMock("@/api-errors", () => ({ accessDenialStatus: error => error.response?.status, describeApiError: (error, message) => error.problem ?? ({ message }) }));
jest.doMock("@/auth-return", () => ({ roundNotificationParams: () => ({}), roundReturnPath: id => `/r/${id}` }));
jest.doMock("@/features/rounds/detail/round-photo", () => ({ RoundPhoto: props => { fixture.photo = props; return null; } }));
jest.doMock("@/demo-photos", () => ({ demoRoundPhoto: () => 1 }));
jest.doMock("@/features/rounds/pending-invites", () => ({ invitations: {
  discard: async () => {}, read: async () => undefined,
  begin: async (_, __, create) => { fixture.attempts++; return create(); },
  finish: async (_, __, key) => { fixture.finished = key; },
} }));
jest.doMock("@/features/voting/pending-ballot", () => ({ readPendingBallot: async () => {
      if (fixture.storageFailed) throw new Error('Storage unavailable');
      return fixture.pending;
    }, clearPendingBallot: async () => {}, savePendingBallot: async () => { fixture.writes++; } }));
jest.doMock("@/push-open", () => ({ nativeNotificationVisits: { invite: () => undefined } }));
jest.doMock("@/product-analytics", () => ({ useProductAnalytics: () => fixture.analytics }));
jest.doMock("@/activity-read", () => ({ useMarkActivityAfterLoad: () => {} }));
jest.doMock("@/foreground-notifications", () => ({ foregroundPush: { subscribe: () => () => {} } }));
jest.doMock("@/features/voting/round-celebration", () => ({ allVotesIn: () => false, justReceivedAllVotes: () => false }));
jest.doMock("@/local-round-celebrations", () => ({ celebrateRound: () => {}, onRoundCelebrated: () => () => {} }));
jest.doMock("@/haptics", () => ({ playHaptic: () => {} }));
jest.doMock("@/state", () => {
  const { useSyncExternalStore } = require("react");
  const { submitDemoBallot } = require("../src/demo-data.ts");
  const empty = () => undefined, unsubscribe = () => () => {};
  function useDemoRounds() {
      const store = fixture.demoStore;
      const saved = useSyncExternalStore(store?.subscribe ?? unsubscribe, store?.getSnapshot ?? empty);
      return saved?.rounds ?? fixture.demoRounds;
    }
  const voteInDemoRound = (id, scores) =>
        fixture.demoStore.update(data => ({ ...data, rounds: data.rounds.map(entry =>
          entry.round.id === id ? submitDemoBallot(entry, scores) : entry) }));
  return { useSession: () => ({ user: { id: 'voter', username: 'test' }, sessionId: 'session',
      demoMode: fixture.demoMode, signOut: fixture.signOut }), useDemoRounds, voteInDemoRound };
});
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens/semantic"), themedStyles: () => () => ({}), radius: {}, spacing: {}, typography: {}, useColors: () => ({}) }));
jest.doMock("@/media", () => ({ AuthenticatedImage: () => null }));
jest.doMock("@/features/navigation/done-button", () => ({ exitScreen: () => fixture.navigation.push('back') }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ GalleryBack: () => null }));
jest.doMock("@/features/voting/submitted-ballots", () => ({ SubmittedBallots: () => null }));
jest.doMock("@/features/voting/round-ratings", () => ({ RatingScoreboard: () => null, RatingSummary: props => { fixture.summary = props; return null; }, RoundHighlight: () => null, RoundBallot: props => { fixture.ballot = props; return null; } }));
jest.doMock("@/features/voting/all-votes-sticker", () => ({ AllVotesSticker: () => null }));
jest.doMock("@/features/rounds/round-unavailable", () => ({ RoundUnavailable: () => { fixture.unavailable = true; return null; } }));
jest.doMock("@/features/moderation/safety-report-dialog", () => ({ SafetyReportDialog: props => { fixture.report = props; return null; } }));
jest.doMock("@/features/rounds/recipient-picker", () => ({
  AudienceCount: props => { fixture.toggle = props.onToggle; return null; },
  RecipientPicker: props => { fixture.picker = props; return null; },
  useAudience: ({ friendIds }) => {
    fixture.previews++;
    return { state: 'verified', audience: friendIds.map(id => ({ id })) };
  }, }));
jest.doMock("@/design-system/ui", () => {
  const container = ({children}) => children;
  const empty = () => null;
  return {
    GalleryIcon: () => null,
    maxScore: 5,
    Dialog: ({children, title, onClose}) => {
      if (title === 'Invite more friends') fixture.cancelInvite = onClose;
      return children;
    },
    useFooterLayout: () => ({ scrollFooter: false }), LoadingState: () => null, Screen: container, ScrollScreen: container, KeyboardLayout: container, ActionFooter: container, Divider: empty, IconButton: empty, FieldError: empty, Header: empty, ScreenHeader: empty, ScreenToolbar: ({actions}) => actions, OptionsButton: props => { fixture.buttons.set(props.label, props); return null; }, ErrorState: props => { fixture.errorState = props; return null; }, Button: props => { fixture.buttons.set(props.label, props); return null; }, Notice: ({message, action}) => { if (message) fixture.notices.set(message, action); return null; } };
});

const { default: RoundScreen } = require('../app/round/[id].tsx');

function prepareRemoteBallot(overrides = {}) {
  globalThis.requestAnimationFrame = setImmediate;
  globalThis.cancelAnimationFrame = clearImmediate;
  Object.assign(fixture, {
    round: {
      id: '00000000-0000-0000-0000-000000000001', role: 'VOTER', status: 'OPEN', title: 'Test round',
      closesAt: new Date('2030-01-01'), host: { displayName: 'Host' }, questions: [{ id: 'question', label: 'How is it?' }],
    },
    dimensions: undefined, photo: undefined, demoMode: false, demoStore: undefined, storageFailed: false, pending: undefined, reads: 0, writes: 0, submissions: [], announcements: [],
    resultReads: 0, results: undefined, resultError: new Error('Temporary outage'), submitError: undefined, roundError: undefined,
    navigation: [], signOut: async () => {},
    invites: [], previews: 0, attempts: 0, finished: undefined,
    reminderCalls: 0, reminderError: undefined, reminderResult: undefined,
    summary: undefined, unavailable: false, buttons: new Map(), notices: new Map(),
    analytics: { begin: () => () => {}, record: () => {}, currentGrant: () => undefined },
    ...overrides,
  });
}

test('reviewing an incomplete ballot targets the first missing rating and respects zero', async () => {
  prepareRemoteBallot();
  fixture.round.questions.push({ id: 'missing', label: 'Second' }, { id: 'later', label: 'Third' });
  const app = await mountProvider(RoundScreen, () => undefined);
  try {
    await act(async () => fixture.ballot.onScore('question', 0));
    const measured = [];
    for (const { id } of fixture.round.questions) {
      fixture.ballot.register(id, { measureLayout: (_, callback) => { measured.push(id); callback(0, 620, 250, 90); } });
    }
    await act(async () => fixture.layout({ nativeEvent: { layout: { height: 800 } } }));
    assert.equal(fixture.buttons.has('Go to first unrated question'), false);
    await act(async () => fixture.layout({ nativeEvent: { layout: { height: 600 } } }));
    measured.length = 0;
    await act(async () => {
      fixture.buttons.get('Go to first unrated question').onPress();
      await new Promise(resolve => setImmediate(resolve));
    });
    assert.deepEqual(measured, ['missing']);
    assert.equal(fixture.ballot.guideRating, true);
    assert.equal(fixture.ballot.reviewing, false);
    assert.equal(fixture.buttons.has('Submit ratings'), false);
  } finally { await app.close(); }
});

test('Android announces each changed ballot rating once, including zero', async () => {
  prepareRemoteBallot();
  await mountProvider(RoundScreen, () => undefined);

  assert.equal(fixture.buttons.has('Review ratings'), false);
  assert.equal(fixture.buttons.get('Submit rating').disabled, true);
  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.ballot.onScore('question', 4));

  assert.deepEqual(fixture.announcements, ['Selected 0 out of 5 for How is it?', 'Selected 4 out of 5 for How is it?']);
  assert.equal(fixture.ballot.scores.question, 4);
});

test('rapid ballot edits keep the final choice even when it returns to zero before rendering', async () => {
  prepareRemoteBallot();
  await mountProvider(RoundScreen, () => undefined);
  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => {
    fixture.ballot.onScore('question', 4);
    fixture.ballot.onScore('question', 4);
    fixture.ballot.onScore('question', 0);
  });
  assert.equal(fixture.ballot.scores.question, 0);
  assert.deepEqual(fixture.announcements, [0, 4, 0].map(score => `Selected ${score} out of 5 for How is it?`));
});

test('a late decline response does not navigate away from the next screen', async () => {
  const response = Promise.withResolvers();
  const declineRound = jest.fn(() => response.promise);
  prepareRemoteBallot({ declineRound });
  const app = await mountProvider(RoundScreen, () => undefined);

  await act(async () => fixture.buttons.get('Round options').onPress());
  await act(async () => fixture.buttons.get('Decline invite').onPress());
  await act(async () => fixture.buttons.get('Decline invite').onPress());
  assert.equal(declineRound.mock.calls.length, 1);
  await app.close();
  await act(async () => response.resolve());

  assert.deepEqual(fixture.navigation, []);
});

test('a report rejecting the session stops in-flight results and reconnect reads until sign-in', async () => {
  prepareRemoteBallot({ resultError: undefined });
  fixture.round.voted = true;
  const screen = await mountProvider(RoundScreen, () => undefined);
  try {
    const pending = fixture.resultsSignal;
    assert.equal(pending.aborted, false);
    await act(async () => fixture.buttons.get('Report').onPress());
    await act(async () => fixture.report.onUnavailable(401));
    assert.equal(fixture.errorState.message, 'Sign in again to continue.');
    assert.equal(pending.aborted, true);
    assert.equal(fixture.network, undefined);
  } finally { await screen.close(); }
});

test('a rejected round session clears its local sign-in before returning to the invitation', async () => {
  let signOuts = 0;
  prepareRemoteBallot({
    roundError: Object.assign(new Error('Unauthorized'), { response: { status: 401 } }),
    signOut: async () => {
      assert.deepEqual(fixture.navigation, []);
      signOuts++;
    },
  });
  await mountProvider(RoundScreen, () => undefined);

  assert.equal(fixture.errorState.message, 'Sign in again to continue.');
  assert.equal(signOuts, 0);
  await act(async () => fixture.errorState.action.onPress());
  assert.equal(signOuts, 1);
  assert.deepEqual(fixture.navigation, [{ pathname: '/(auth)/sign-in', params: { redirect: `/r/${fixture.round.id}` } }]);
});

test('a session storage failure opens the sign-in recovery screen with the original invitation', async () => {
  prepareRemoteBallot({
    roundError: Object.assign(new Error('Unauthorized'), { response: { status: 401 } }),
    signOut: async () => { throw new Error('Storage unavailable'); },
  });
  await mountProvider(RoundScreen, () => undefined);

  await act(async () => fixture.errorState.action.onPress());
  assert.deepEqual(fixture.navigation, [{ pathname: '/(auth)/sign-in', params: { redirect: `/r/${fixture.round.id}` } }]);
});

test('a confirmed zero-score receipt survives a results outage and reconnect, and is cleared on access denial', async () => {
  jest.spyOn(globalThis, 'setTimeout').mockImplementation(() => 1);
  prepareRemoteBallot();
  await mountProvider(RoundScreen, () => undefined);

  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.buttons.get('Submit rating').onPress());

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

test('a primary read confirms a lost receipt while results remain unavailable', async () => {
  jest.spyOn(globalThis, 'setTimeout').mockImplementation(() => 1);
  prepareRemoteBallot({ submitError: new Error('Ballot response lost') });
  await mountProvider(RoundScreen, () => undefined);

  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.buttons.get('Submit rating').onPress());
  assert.equal(fixture.notices.has('Your ratings are saved.'), false);

  await act(async () => fixture.buttons.get('Check submission').onPress());
  assert.equal(fixture.reads, 2);
  assert.equal(fixture.resultReads, 1);
  assert.deepEqual(fixture.submissions, [[{ questionId: 'question', score: 0 }]]);
  assert.equal(fixture.notices.has('Your ratings are saved.'), true);
  assert.equal(fixture.summary, undefined);
});

test('a bundled round open displays the receipt and waits for the scheduled results poll', async () => {
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: new Date('2026-12-03T19:00:00Z') });
  prepareRemoteBallot();
  fixture.round = { ...fixture.round, voted: true, initialResults: {
    role: 'VOTER', status: 'OPEN',
    summary: { invitedCount: 2, votedCount: 1, average: null, questions: [] },
    ownBallotDetails: { scores: [{ questionId: 'question', score: 0 }], submittedAt: new Date('2026-12-03T18:59:00Z') },
  } };
  await mountProvider(RoundScreen, () => undefined);

  assert.equal(fixture.lastDetail.includeInitialResults, true);
  assert.equal(fixture.reads, 1);
  assert.equal(fixture.resultReads, 0);
  assert.equal(fixture.summary.ownBallot.scores[0].score, 0);
  await act(async () => jest.advanceTimersByTime(15_000));
  assert.equal(fixture.resultReads, 1);
});

test('a pre-submission overload preserves the ballot and waits before a manual retry', async () => {
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: new Date('2026-12-03T19:00:00Z') });
  const busy = Object.assign(new Error('Busy'), {
    problem: { status: 503, code: 'API_BUSY', retryAfterSeconds: 2, message: 'Try again in 2 seconds.' },
  });
  prepareRemoteBallot({ submitError: busy, resultError: undefined });
  await mountProvider(RoundScreen, () => undefined);

  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.buttons.get('Submit rating').onPress());
  assert.equal(fixture.buttons.get('Submit ratings again').disabled, true);
  await act(async () => fixture.buttons.get('Submit ratings again').onPress());
  await act(async () => jest.advanceTimersByTime(1_999));
  assert.equal(fixture.submissions.length, 1);
  assert.equal(fixture.buttons.get('Submit ratings again').disabled, true);
  await act(async () => jest.advanceTimersByTime(1));
  assert.equal(fixture.buttons.get('Submit ratings again').disabled, false);
  assert.equal(fixture.submissions.length, 1);

  fixture.submitError = undefined;
  await act(async () => fixture.buttons.get('Submit ratings again').onPress());
  assert.deepEqual(fixture.submissions, [[{ questionId: 'question', score: 0 }], [{ questionId: 'question', score: 0 }]]);
  assert.equal(fixture.writes, 1);
  assert.equal(fixture.reads, 1);
  assert.ok(fixture.announcements.includes('Your ratings are saved.'));
  assert.equal(fixture.summary.ownBallot.scores[0].score, 0);
});

test('round read cooldown survives manual refresh and preserves the 30-second access expiry', async () => {
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: new Date('2026-12-03T19:00:00Z') });
  const start = Date.now();
  jest.spyOn(performance, 'now').mockImplementation(() => Date.now() - start);
  prepareRemoteBallot();
  await mountProvider(RoundScreen, () => undefined);

  assert.equal(fixture.reads, 1);

  fixture.roundError = Object.assign(new Error('Busy'), {
    problem: { status: 503, code: 'API_BUSY', retryAfterSeconds: 35, message: 'The app is busy.' },
  });
  await act(async () => jest.advanceTimersByTime(15_000));
  assert.equal(fixture.reads, 2);
  await act(async () => jest.advanceTimersByTime(15_000));
  assert.equal(fixture.errorState.message, 'Couldn’t refresh this round.');
  await act(async () => fixture.errorState.action.onPress());
  await act(async () => jest.advanceTimersByTime(19_999));
  assert.equal(fixture.reads, 2);

  fixture.roundError = undefined;
  await act(async () => jest.advanceTimersByTime(1));
  assert.equal(fixture.reads, 3);
});

test('a saved receipt clears when the last successful access check expires', async () => {
  let now = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => now);
  jest.useFakeTimers({ doNotFake: ['Date', 'performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'] });
  prepareRemoteBallot({ resultError: undefined });
  await mountProvider(RoundScreen, () => undefined);

  await act(async () => fixture.ballot.onScore('question', 0));
  await act(async () => fixture.buttons.get('Submit rating').onPress());
  assert.equal(fixture.summary.ownBallot.scores[0].score, 0);

  fixture.summary = undefined;
  now = 30_000;
  await act(async () => jest.advanceTimersByTime(now));
  assert.equal(fixture.summary, undefined);
  assert.equal(fixture.resultReads, 1);
});

test('a local ballot read failure leaves the round viewable and protects an unresolved submission', async () => {
  jest.spyOn(globalThis, 'setTimeout').mockImplementation(() => 1);
  const pending = [{ questionId: 'question', score: 0 }];
  prepareRemoteBallot({ storageFailed: true, pending, resultError: undefined });
  await mountProvider(RoundScreen, () => undefined);

  assert.equal(fixture.ballot.reviewing, false);
  await act(async () => fixture.ballot.onScore('question', 5));
  const blocked = fixture.buttons.get('Submit rating');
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

test('a demo ballot retries a storage failure and shows its original receipt after relaunch', async () => {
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
  await mountProvider(RoundScreen, () => undefined);

  assert.equal(fixture.summary.summary.votedCount, 3);
  assert.deepEqual(fixture.summary.ownBallot.scores.map(({ score }) => score), [0, 1, 2]);
  assert.deepEqual(fixture.summary.ownBallot.submittedAt, submittedAt);
  assert.equal(fixture.buttons.has('Submit ratings'), false);
  assert.equal(fixture.reads, 0);
  assert.equal(fixture.writes, 0);
  assert.deepEqual(fixture.submissions, []);
});

test.each([
  [874, 1, false],
  [740, 1, true],
  [874, 1.4, true],
])('three-question ballot at height %i and text scale %f chooses the fitting photo', async (height, fontScale, compact) => {
  const demoRounds = seedDemoRounds();
  const { round } = demoRounds[0];
  assert.equal(round.questions.length, 3);
  prepareRemoteBallot({ demoMode: true, demoRounds, round, dimensions: { height, width: 390, fontScale } });
  await mountProvider(RoundScreen, () => undefined);
  assert.equal(fixture.photo.compact, compact);
});

test('a missed closed demo invitation reaches the ended state with no ballot actions', async () => {
  const demoRounds = seedDemoRounds();
  const { round } = demoRounds.find(entry => entry.round.title === 'Throwback playlist');
  prepareRemoteBallot({ demoMode: true, demoRounds, round, errorState: undefined, copy: new Set() });
  await mountProvider(RoundScreen, () => undefined);

  assert.equal(fixture.errorState, undefined);
  assert.ok(fixture.copy.has('This round closed before you voted.'));
  assert.ok(fixture.buttons.has('Back to Home'));
  assert.equal(fixture.buttons.has('Review ratings'), false);
  assert.equal(fixture.summary, undefined);
  assert.equal(fixture.reads, 0);
});

test('a closed demo receipt keeps the voter’s zero and withholds group averages below three ballots', async () => {
  const demoRounds = seedDemoRounds();
  const { round } = demoRounds.find(entry => entry.round.title === 'Sunday sing-along');
  prepareRemoteBallot({ demoMode: true, demoRounds, round });
  await mountProvider(RoundScreen, () => undefined);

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

test('a refused reminder waits for Retry-After without checking for a send', async () => {
  jest.useFakeTimers({ doNotFake: ['performance', 'hrtime', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'], now: new Date('2026-12-03T19:00:00Z') });
  prepareRemoteBallot({ reminderError: Object.assign(new Error('Busy'), {
    problem: { status: 503, code: 'API_BUSY', retryAfterSeconds: 2, message: 'Try again in 2 seconds.' },
  }) });
  fixture.round = { ...fixture.round, role: 'HOST', remindedCount: 0 };
  await mountProvider(RoundScreen, () => undefined);

  await act(async () => fixture.buttons.get('Round options').onPress());
  await act(async () => fixture.buttons.get('Remind friends to vote').onPress());
  const reads = fixture.reads;
  await act(async () => fixture.buttons.get('Send reminder').onPress());
  assert.equal(fixture.reads, reads);
  assert.equal(fixture.reminderCalls, 1);
  assert.equal(fixture.notices.has('Try again in 2 seconds.'), true);

  await act(async () => fixture.buttons.get('Round options').onPress());
  await act(async () => fixture.buttons.get('Remind friends to vote').onPress());
  assert.equal(fixture.buttons.get('Send reminder').disabled, true);
  await act(async () => fixture.buttons.get('Send reminder').onPress());
  assert.equal(fixture.reminderCalls, 1);
  await act(async () => jest.advanceTimersByTime(2_000));
  assert.equal(fixture.buttons.get('Send reminder').disabled, false);
  assert.equal(fixture.reminderCalls, 1);

  fixture.reminderError = undefined;
  fixture.reminderResult = 2;
  await act(async () => fixture.buttons.get('Send reminder').onPress());
  assert.equal(fixture.reminderCalls, 2);
  assert.equal(fixture.notices.has('2 friends were reminded.'), true);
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


test('a 304 renews access to the saved zero and a subsequent denial stops polling', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate'] });
  const { ResponseError } = require('@howuliking/api-client');
  const results = jest.fn()
    .mockResolvedValueOnce({
      raw: { headers: new Headers({ ETag: 'revision-one' }) },
      value: async () => ({ role: 'VOTER', status: 'OPEN', ownBallotDetails: {
        scores: [{ questionId: 'question', score: 0 }], submittedAt: new Date(),
      } }),
    })
    .mockRejectedValueOnce(Object.assign(new ResponseError(), { response: { status: 304 } }))
    .mockRejectedValueOnce(Object.assign(new ResponseError(), { response: { status: 403 } }));
  prepareRemoteBallot({ results });
  fixture.round.voted = true;
  const screen = await mountProvider(RoundScreen, () => undefined);
  try {
    assert.equal(fixture.summary.ownBallot.scores[0].score, 0);
    await act(async () => jest.advanceTimersByTime(15_000));
    assert.equal(results.mock.calls[1][0].ifNoneMatch, 'revision-one');
    assert.equal(fixture.unavailable, false);
    await act(async () => jest.advanceTimersByTime(15_000));
    assert.equal(results.mock.calls[2][0].ifNoneMatch, 'revision-one');
    assert.equal(fixture.unavailable, true);
    assert.equal(fixture.resultsSignal.aborted, true);
    await act(async () => jest.advanceTimersByTime(60_000));
    assert.equal(fixture.resultReads, 3);
    assert.equal(fixture.reads, 1);
  } finally { await screen.close(); jest.useRealTimers(); }
});

test('host previews only while inviting, keeps selection on cancel and retries the original delivery', async () => {
  prepareRemoteBallot();
  fixture.round.role = 'HOST';
  const app = await mountProvider(RoundScreen, () => undefined);
  const press = label => act(async () => fixture.buttons.get(label).onPress());
  try {
    assert.equal(fixture.previews, 0);
    await press('Round options');
    await press('Invite more friends');
    await act(async () => fixture.picker.setFriendIds(['friend']));
    await act(async () => fixture.cancelInvite());
    const previews = fixture.previews;
    await press('Round options');
    assert.equal(fixture.previews, previews);
    await press('Invite more friends');
    assert.deepEqual(fixture.picker.friendIds, ['friend']);
    await act(async () => fixture.toggle());
    await press('Send invites');
    assert.equal(fixture.finished, undefined);
    await press('Check delivery');
    assert.equal(fixture.attempts, 1);
    assert.equal(fixture.invites.length, 2);
    assert.deepEqual(fixture.invites[0], {
      id: fixture.round.id, idempotencyKey: 'key', recipientSelection: { friendIds: ['friend'], groupIds: [] },
    });
    assert.deepEqual(fixture.invites[1], fixture.invites[0]);
    assert.equal(fixture.finished, 'key');
  } finally { await app.close(); }
});
