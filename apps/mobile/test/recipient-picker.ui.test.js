import assert from 'node:assert/strict';

import { act, createElement, useState } from 'react';
import { renderHook } from '@testing-library/react-native';
import { mountProvider } from './mount-provider';

jest.doMock("expo-router", () => ({ useFocusEffect: effect => require("react").useEffect(effect, [effect]), useRouter: () => ({}) }));
jest.doMock("react-native", () => {
  const { createElement, Fragment } = require("react");
  return { View: ({children}) => children, AccessibilityInfo: {}, ActivityIndicator: () => null, Platform: {}, Text: props => {
      fixture.count = props;
      return null;
    }, SectionList: ({ sections, renderItem, ItemSeparatorComponent, ListHeaderComponent }) => {
      fixture.usesItemSeparator = Boolean(ItemSeparatorComponent);
      return createElement(Fragment, null, ListHeaderComponent,
        sections.flatMap(({ data }) => data.map(item => createElement(Fragment, { key: item.id }, renderItem({ item })))));
    } };
});
jest.doMock("@/features/profile/profile-avatar", () => ({ ProfileAvatar: () => null }));
jest.doMock("@/design-system/ui", () => ({
    useKeyboardVisible: () => false,
    ChoiceRow: props => { fixture.rows.set(props.label, props); return null; },
    Button: props => { fixture.individual = props; return null; }, Divider: () => null, SearchEmpty: () => null, SearchField: props => { fixture.search = props.onChangeText; return null; } }));
jest.doMock("@/api", () => ({ createApiConfiguration: config => config }));
jest.doMock('@howuliking/api-client', () => ({
  RoundsApi: class {
    constructor(config) { this.sessionId = config.sessionId; }
    previewAudience(input, { signal }) { return fixture.preview(this.sessionId, input, signal); }
  },
}));
jest.doMock("@/use-directory", () => ({ useDirectory: kind => ({ items: kind === "groups" ? fixture.groups : fixture.friends ?? [] }), PageControls: () => null }));
jest.doMock("@/state", () => ({ useSession: () => ({ sessionId: "session" }), useDemoData: () => ({}) }));
jest.doMock("@/design-system/tokens", () => ({ spacing: {}, typography: {}, themedStyles: () => () => ({}), useColors: () => ({}) }));

const { AudienceCount, RecipientPicker, useAudience } = require('../src/features/rounds/recipient-picker.tsx');

test('preview uses the signed-in session and aborts when leaving the audience', async () => {
  const selected = { friendIds: ['friend'], groupIds: ['group'] };
  const fixture = globalThis.fixture = { preview: jest.fn(() => new Promise(() => {})) };
  jest.useFakeTimers();
  try {
    const view = await renderHook(() => useAudience(selected, 'round'));
    await act(async () => jest.advanceTimersByTime(120));
    const [session, input, signal] = fixture.preview.mock.calls[0];
    assert.equal(session, 'session');
    assert.deepEqual(input, { roundId: 'round', recipientSelection: selected });
    assert.equal(signal.aborted, false);
    await view.unmount();
    assert.equal(signal.aborted, true);
  } finally {
    jest.useRealTimers();
    delete globalThis.fixture;
  }
});

test('the audience count shows available room whenever it is known', async () => {
  const cases = [
    [1, 100, '1 selected'],
    [4, 5, '4 selected · Room for 1 more'],
    [5, 5, '5 selected · Invite limit reached'],
    [2, undefined, '2 selected'],
    [2, 1, '2 selected'],
  ];
  const fixture = globalThis.fixture = {};
  try {
    for (const [count, remaining, label] of cases) {
      const page = await mountProvider(AudienceCount, () => {}, { count, remaining });
      try {
        assert.equal(fixture.count.children, label);
        assert.equal(fixture.count.accessibilityLiveRegion, 'polite');
      } finally { await page.close(); }
    }
  } finally { delete globalThis.fixture; }
});

test('a saved empty group can be deselected and cannot be selected again', async () => {
  const fixture = globalThis.fixture = {
    groups: [{ id: 'existing', name: 'Friday crew', memberCount: 0 }, { id: 'other', name: 'Weekend crew', memberCount: 0 }],
    rows: new Map(),
  };
  function Draft() {
    const [groupIds, setGroupIds] = useState(['existing']);
    return createElement(RecipientPicker, { friendIds: [], groupIds, setFriendIds() {}, setGroupIds });
  }
  const page = await mountProvider(Draft, () => {});
  try {
    const selected = fixture.rows.get('Friday crew');
    assert.equal(fixture.usesItemSeparator, true);
    assert.equal(selected.checked, true);
    assert.equal(selected.disabled, false);
    assert.equal(fixture.rows.get('Weekend crew').disabled, true);
    await act(async () => selected.onPress());
    assert.equal(fixture.rows.get('Friday crew').checked, false);
    assert.equal(fixture.rows.get('Friday crew').disabled, true);
  } finally {
    await page.close();
    delete globalThis.fixture;
  }
});

test('search preserves the group label and tapping a member removes them in place', async () => {
  const fixture = globalThis.fixture = {
    groups: [{ id: 'group', name: 'Crew', memberCount: 2 }],
    friends: [{ id: 'a', displayName: 'Alex', username: 'alex' }, { id: 'b', displayName: 'Bo', username: 'bo' }],
    rows: new Map(),
  };
  function Draft() {
    const [groupIds, setGroupIds] = useState(['group']);
    fixture.filter = () => { fixture.groups = []; fixture.search('alex'); };
    return createElement(RecipientPicker, { reviewing: false, disabled: false, friendIds: ['b'], groupIds, setGroupIds, chooseIndividually: ids => { fixture.ids = ids; }, audience: fixture.friends });
  }
  const page = await mountProvider(Draft, () => {});
  try {
    assert.equal(fixture.rows.get('Alex').checked, true);
    assert.equal(fixture.rows.get('Alex').disabled, false);
    assert.match(fixture.rows.get('Alex').detail, /Crew/);
    await act(async () => fixture.filter());
    assert.match(fixture.rows.get('Alex').detail, /Crew/);
    assert.equal(fixture.ids, undefined);
    await act(async () => fixture.rows.get('Alex').onPress());
    assert.deepEqual(fixture.ids, ['b']);
    assert.equal(fixture.rows.get('Bo').checked, true);
  } finally {
    await page.close();
    delete globalThis.fixture;
  }
});

test('review is available only for confirmed nonempty selections', async () => {
  const fixture = globalThis.fixture = {};
  for (const [count, checking, label, disabled] of [
    [undefined, true, 'Checking friends…', true],
    [0, false, 'Review selection', true],
    [1, false, 'Review 1 friend', false],
    [4, false, 'Review 4 friends', false],
  ]) {
    const page = await mountProvider(AudienceCount, () => {}, { count, checking, onToggle() {} });
    try {
      assert.equal(fixture.individual.label, label);
      assert.equal(fixture.individual.disabled, disabled);
      assert.equal(fixture.individual.variant, 'primary');
    } finally { await page.close(); }
  }
});
