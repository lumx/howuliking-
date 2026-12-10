import assert from 'node:assert/strict';
import { act } from 'react';
import { mountProvider } from './mount-provider';

const fixture = {};
jest.doMock('react-native', () => ({
  AppState: { addEventListener: (_name, listener) => { fixture.appState = listener; return { remove() {} }; } },
  ActivityIndicator: () => null,
  Text: ({ children }) => { fixture.text.push([children].flat().join('')); return null; },
}));
jest.doMock('expo-router', () => ({
  useRouter: () => ({}), useLocalSearchParams: () => ({ id: 'decision' }),
  useFocusEffect: effect => require('react').useEffect(effect, [effect]),
}));
jest.doMock('@/activity-read', () => ({ useMarkActivityAfterLoad: () => {} }));
jest.doMock('@/api', () => ({ createApiConfiguration: () => ({}), isApiSessionCurrent: () => true }));
jest.doMock('@/state', () => ({ useSession: () => ({ sessionId: 'owner' }) }));
jest.doMock('@/components/done-button', () => ({ exitScreen: () => {} }));
jest.doMock('@/settings-action', () => ({
  useSettingsAction: () => ({ perform: action => action() }), useSettingsStyles: () => ({}),
}));
jest.doMock('@/components/ui', () => ({
  ScrollScreen: ({ children }) => children, ScreenHeader: () => null,
  TextField: props => { fixture.field = props; return null; },
  Button: props => { fixture.button = props; return null; },
}));
jest.doMock('@howuliking/api-client', () => ({
  CreatorModerationApi: class {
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
    assert.ok(fixture.text.some(line => line.includes(fixture.item.reason)));
    assert.equal(fixture.button.label, 'Request review');
    await act(async () => fixture.field.onChangeText('  Please recheck  '));
    await act(async () => fixture.button.onPress());
    assert.deepEqual(fixture.request, { id: 'decision', creatorAppealInput: { explanation: 'Please recheck' } });
    assert.ok(fixture.text.some(line => line.includes('Appeal awaiting review')));
  } finally { await page.close(); }
});

test('expired decisions show the deadline state and omit the appeal action', async () => {
  fixture.text = [];
  fixture.button = undefined;
  fixture.item = { surface: 'PHOTO', state: 'REMOVED', reason: 'Image policy', decidedAt: new Date(0), appealUntil: new Date(0) };
  const page = await mountProvider(Screen, () => undefined);
  try {
    assert.ok(fixture.text.includes('The appeal window has ended.'));
    assert.equal(fixture.button, undefined);
  } finally { await page.close(); }
});
