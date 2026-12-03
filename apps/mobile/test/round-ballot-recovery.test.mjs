import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
const source = path => JSON.stringify(import.meta.resolve(path));
const fixture = globalThis.roundBallotFixture = {};
registerProvider('/round/%5Bid%5D.tsx', {
  'react-native': `
    export const AccessibilityInfo = { announceForAccessibility() {}, sendAccessibilityEvent() {} },
      AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      BackHandler = AppState, Platform = { OS: 'android' }, Share = {},
      View = ({children}) => children, ScrollView = View, Pressable = View, Text = () => null,
      useWindowDimensions = () => ({height: 800});
  `,
  '@react-native-async-storage/async-storage': 'export default {};',
  'expo-crypto': 'export { randomUUID } from "node:crypto";',
  'expo-network': `export const addNetworkStateListener = () => ({ remove() {} }),
    getNetworkStateAsync = async () => ({isConnected: true});`,
  'expo-router': `
    import { useEffect } from ${react};
    const router = {};
    export const useRouter = () => router, Redirect = () => null,
      useLocalSearchParams = () => ({id: roundBallotFixture.round.id}),
      useFocusEffect = effect => useEffect(effect, [effect]);
  `,
  '@howuliking/api-client': `
    export class ResponseError extends Error {}
    export class RoundsApi { async getRound() { return roundBallotFixture.round; } }
    export class VotingApi {
      async submitBallot(input) {
        roundBallotFixture.submissions.push(input.ballotInput.scores);
        roundBallotFixture.round = { ...roundBallotFixture.round, voted: true };
      }
      getRoundResultsRaw() { return new Promise(() => {}); }
    }
  `,
  '@/api': 'export const api = {}, createApiConfiguration = () => ({}), isApiSessionCurrent = () => true, newIdempotencyKey = () => "key";',
  '@/api-errors': 'export const accessDenialStatus = () => undefined, describeApiError = (_error, message) => ({ message });',
  '@/auth-return': 'export const roundNotificationParams = () => ({}), roundReturnPath = () => "";',
  '@/client-policy': `export * from ${source('../src/client-policy.ts')};`,
  '@/round-access': `export * from ${source('../src/round-access.ts')};`,
  '@/round-deadline': `export * from ${source('../src/round-deadline.ts')};`,
  '@/test-ids': `export * from ${source('../src/test-ids.ts')};`,
  '@/use-focused-reload': `export * from ${source('../src/use-focused-reload.ts')};`,
  '@/pending-invites': 'export const pendingInvites = () => ({});',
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
  '@/state': 'export const useSession = () => ({ user: { id: "voter", username: "test" }, sessionId: "session" });',
  '@/theme': 'export const themedStyles = () => () => ({}), radius = {}, spacing = {}, typography = {}, useColors = () => ({}), roundPhotoAspectRatio = 1;',
  '@/media': 'export const AuthenticatedImage = () => null;',
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/done-button': 'export const exitScreen = () => {};',
  '@/components/gallery-art': 'export const GalleryBack = () => null;',
  '@/components/submitted-ballots': 'export const SubmittedBallots = () => null;',
  '@/components/round-ratings': `export const RatingScoreboard = () => null, RatingSummary = () => null, RoundHighlight = () => null,
    RoundBallot = props => { roundBallotFixture.ballot = props; return null; };`,
  '@/components/all-votes-sticker': 'export const AllVotesSticker = () => null;',
  '@/components/round-unavailable': 'export const RoundUnavailable = () => null;',
  '@/components/dialog': 'export const Dialog = ({children}) => children;',
  '@/components/safety-report-dialog': 'export const SafetyReportDialog = () => null;',
  '@/components/recipient-picker': 'export const AudienceCount = () => null, RecipientPicker = () => null, useAudience = () => ({});',
  '@/components/ui': `
    const container = ({children}) => children;
    const empty = () => null;
    export const Screen = container, ScrollScreen = container, KeyboardLayout = container, ActionFooter = container,
      IconButton = empty, FieldError = empty, ErrorState = empty, Header = empty, ScreenHeader = empty, OptionsButton = empty;
    export const Button = props => { roundBallotFixture.buttons.set(props.label, props); return null; };
    export const Notice = ({message, action}) => { if (action) roundBallotFixture.notices.set(message, action); return null; };
  `,
});

const { default: RoundScreen } = await import('../app/round/[id].tsx');

test('a local ballot read failure leaves the round viewable and protects an unresolved submission', async t => {
  t.mock.method(globalThis, 'setTimeout', () => 1);
  globalThis.requestAnimationFrame = setImmediate;
  globalThis.cancelAnimationFrame = clearImmediate;
  const pending = [{ questionId: 'question', score: 0 }];
  Object.assign(fixture, {
    round: {
      id: '00000000-0000-0000-0000-000000000001', role: 'VOTER', status: 'OPEN', title: 'Test round',
      closesAt: new Date('2030-01-01'), host: { displayName: 'Host' }, questions: [{ id: 'question', label: 'How is it?' }],
    },
    storageFailed: true, pending, writes: 0, submissions: [], buttons: new Map(), notices: new Map(),
    analytics: { begin: () => () => {}, record: () => {}, currentGrant: () => undefined },
  });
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
