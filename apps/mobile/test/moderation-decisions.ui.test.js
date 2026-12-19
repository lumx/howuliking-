import assert from 'node:assert/strict';
import { act } from 'react';
import { waitFor } from '@testing-library/react-native';
import { mountProvider } from './mount-provider';

const fixture = {};
jest.doMock('react-native', () => ({
  AppState: { addEventListener: (_name, listener) => { fixture.appState = listener; return { remove() {} }; } },
  ActivityIndicator: () => null,
  Text: ({ children }) => { fixture.text.push([children].flat().join('')); return null; },
}));
jest.doMock('expo-router', () => ({
  Redirect: ({ href }) => { fixture.redirect = href; return null; },
  useRouter: () => ({}), useLocalSearchParams: () => fixture.params ?? { id: 'decision' },
  useFocusEffect: effect => require('react').useEffect(effect, [effect]),
}));
jest.doMock('@/activity-read', () => ({ useMarkActivityAfterLoad: () => {} }));
jest.doMock('@/api', () => ({ createApiConfiguration: () => ({}), isApiSessionCurrent: () => true }));
jest.doMock('@/state', () => ({ useSession: () => ({ sessionId: fixture.signedOut ? undefined : 'owner' }) }));
jest.doMock('@/features/navigation/done-button', () => ({ exitScreen: () => {} }));
jest.doMock('@/settings-action', () => ({
  useSettingsAction: () => ({ perform: action => action() }), useSettingsStyles: () => ({}),
}));
jest.doMock('@/design-system/ui', () => ({
  ActionRow: props => { fixture.row = props; return null; },
  Notice: props => { fixture.notice = props; fixture.text.push(props.message); return null; },
  RowGroup: ({ children }) => children,
  ScrollScreen: ({ children }) => children, ScreenHeader: () => null,
  TextField: props => { fixture.field = props; return null; },
  Button: props => { fixture.button = props; return null; },
}));
jest.doMock('@howuliking/api-client', () => ({
  CreatorModerationApi: class {
    async listMyModerationDecisionsRaw({ cursor }, { signal }) {
      if (cursor && fixture.more) return fixture.more(signal);
      fixture.cursor = cursor;
      return { raw: { headers: { get: () => cursor ? null : 'next' } },
        value: async () => [{ ...fixture.item, id: cursor || 'first', roundTitle: cursor ? 'Older' : 'Recent' }] };
    }
    async listMyModerationWarnings() { return fixture.warnings ?? []; }
    async getMyModerationDecision() { return fixture.item; }
    async appealMyModerationDecision(request) {
      fixture.request = request;
      return { ...fixture.item, state: 'PENDING' };
    }
  },
}));
const Screen = require('../app/moderation-decisions.tsx').default;

test('shows the reason, submits the creator’s explanation and displays the pending decision', async () => {
  fixture.text = [];
  fixture.item = { surface: 'ROUND', state: 'REMOVED', reason: 'Wording matched a rule.',
    decidedAt: new Date(), appealUntil: new Date(Date.now() + 86400000) };
  const page = await mountProvider(Screen, () => undefined);
  try {
    await waitFor(() => assert.ok(fixture.text.some(line => line.includes(fixture.item.reason))));
    assert.equal(fixture.button.label, 'Request review');
    await act(async () => fixture.field.onChangeText('  Please recheck  '));
    await act(async () => fixture.appState('background'));
    fixture.field = undefined;
    await act(async () => fixture.appState('active'));
    await waitFor(() => assert.ok(fixture.field));
    assert.equal(fixture.field.value, '  Please recheck  ');
    await act(async () => fixture.button.onPress());
    assert.deepEqual(fixture.request, { id: 'decision', creatorAppealInput: { explanation: 'Please recheck' } });
    await waitFor(() => assert.ok(fixture.text.some(line => line.includes('Appeal awaiting review'))));
  } finally { await page.close(); }
});

test('expired decisions show the deadline state and omit the appeal action', async () => {
  fixture.text = [];
  fixture.button = undefined;
  fixture.item = { surface: 'PHOTO', state: 'REMOVED', reason: 'Image policy', decidedAt: new Date(0), appealUntil: new Date(0) };
  const page = await mountProvider(Screen, () => undefined);
  try {
    await waitFor(() => assert.ok(fixture.text.includes('The appeal window has ended.')));
    assert.equal(fixture.button, undefined);
  } finally { await page.close(); }
});

test('sign-in preserves the moderation decision and unread activity only on a valid return route', async () => {
  const { profileReturnPath, moderationReturnPath } = require('../src/auth-return.ts');
  const id = '00000000-0000-4000-8000-000000000001';
  const readNotificationId = '00000000-0000-4000-8000-000000000002';
  fixture.signedOut = true;
  fixture.params = { id, readNotificationId };
  const page = await mountProvider(Screen, () => undefined);
  try {
    const path = `/moderation-decisions?id=${id}&readNotificationId=${readNotificationId}`;
    assert.deepEqual(fixture.redirect, { pathname: '/(auth)/sign-in', params: { redirect: path } });
    assert.equal(profileReturnPath(path), path);
    assert.equal(profileReturnPath(moderationReturnPath(id, 'bad')), '/moderation-decisions?id=' + id);
    assert.equal(profileReturnPath(moderationReturnPath(undefined, readNotificationId)), '/moderation-decisions');
    for (const invalid of [path + '&id=' + id, path + '&next=/settings', path.replace(id, 'bad'),
      path.replace(readNotificationId, 'bad'), '/moderation-decisions?readNotificationId=' + readNotificationId]) {
      assert.equal(profileReturnPath(invalid), undefined);
    }
  } finally { fixture.signedOut = false; fixture.params = undefined; await page.close(); }
});

test('load older decisions follows the server cursor and shows the right title', async () => {
  fixture.text = [];
  fixture.params = {};
  fixture.item = { surface: 'ROUND', state: 'REMOVED', decidedAt: new Date(), appealUntil: new Date(Date.now() + 86400000) };
  const page = await mountProvider(Screen, () => undefined);
  try {
    await waitFor(() => assert.equal(fixture.button.label, 'Load older decisions'));
    await act(async () => fixture.button.onPress());
    assert.equal(fixture.cursor, 'next');
    await waitFor(() => assert.equal(fixture.row.label, 'Older'));
    assert.match(fixture.row.detail, /Round · Removed .*Appeal by/);
  } finally { fixture.params = undefined; await page.close(); }
});

test('policy warnings appear on the list and clear when the app leaves the foreground', async () => {
  fixture.text = [];
  fixture.params = {};
  fixture.warnings = [{ id: 'notice', issuedAt: new Date(), message: 'Please ask permission first.' }];
  const page = await mountProvider(Screen, () => undefined);
  try {
    await waitFor(() => assert.ok(fixture.text.some(line => line.includes('Please ask permission first.'))));
    assert.equal(fixture.notice.persistent, true);
    fixture.text = [];
    await act(async () => fixture.appState('background'));
    assert.equal(fixture.text.length, 0);
  } finally { fixture.params = undefined; fixture.warnings = undefined; await page.close(); }
});

test('an older page can be retried and a late response cannot restore hidden decisions', async () => {
  fixture.params = {};
  fixture.text = [];
  fixture.button = fixture.row = undefined;
  fixture.item = { surface: 'ROUND', state: 'REMOVED', decidedAt: new Date(), appealUntil: new Date(0) };
  fixture.more = async () => { throw new Error('Offline'); };
  const view = await mountProvider(Screen, () => undefined);
  try {
    await waitFor(() => assert.equal(fixture.button.label, 'Load older decisions'));
    await act(async () => fixture.button.onPress());
    await waitFor(() => assert.equal(fixture.button.label, 'Retry loading older decisions'));
    assert.equal(fixture.row.label, 'Recent');
    const pending = Promise.withResolvers();
    let request;
    fixture.more = signal => { request = signal; return pending.promise; };
    await act(async () => fixture.button.onPress());
    await act(async () => fixture.appState('background'));
    assert.equal(request.aborted, true);
    fixture.row = undefined;
    await act(async () => pending.resolve({ raw: { headers: { get: () => null } },
      value: async () => [{ ...fixture.item, id: 'late', roundTitle: 'Private' }] }));
    assert.equal(fixture.row, undefined);
  } finally { fixture.params = fixture.more = undefined; await view.close(); }
});
