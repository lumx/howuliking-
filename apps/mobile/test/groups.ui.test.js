import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  return { useFocusEffect: effect => useEffect(effect, [effect]), useRouter: () => fixture.router, useNavigation: () => fixture.navigation };
});
jest.doMock("react-native", () => {
  const { createElement, Fragment } = require("react");
  return { ActivityIndicator: () => null, BackHandler: { addEventListener: () => ({ remove() {} }) }, Text: () => null, View: ({ children }) => children, Pressable: props => { fixture.buttons.set(props.accessibilityLabel, props); return null; }, FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent }) =>
      createElement(Fragment, null, ListHeaderComponent, data.map((item, index) =>
        createElement(Fragment, { key: item.id }, renderItem({ item, index }))), ListFooterComponent) };
});
jest.doMock("@/design-system/icons/gallery-art", () => ({ GalleryBack: () => null }));
jest.doMock("@/features/account/account-screen", () => ({ AccountScreen: ({ children }) => children }));
jest.doMock("@/features/navigation/done-button", () => ({ exitScreen: () => {} }));
jest.doMock("@/features/profile/profile-avatar", () => ({ ProfileAvatar: () => null }));
jest.doMock("@/design-system/ui", () => {
  const Notice = props => { if (props.message) fixture.notices.push(props); return null; };
  const ActionFooter = ({ children }) => children, KeyboardLayout = ActionFooter, Screen = ActionFooter;
  const Header = () => null, ScreenHeader = ({ actions }) => actions ?? null, SearchField = Header, SearchEmpty = Header,
      SearchToggleButton = Header, TextField = Header;
  return {
    IconButton: props => { fixture.buttons.set(props.label, props); return null; },
    GalleryIcon: () => null,
    ChoiceRow: () => null,
    Dialog: ({ children }) => children,
    LoadingState: Header, EmptyState: Header, useFooterLayout: () => ({ scrollFooter: false }), Button: props => { fixture.buttons.set(props.label, props); return null; }, Notice, ErrorState: Notice, ActionFooter, KeyboardLayout, Screen, Divider: () => null, FormSection: ActionFooter, Header, ScreenHeader, SearchField, SearchEmpty, SearchToggleButton, TextField };
});
jest.doMock("@/use-directory", () => ({ useDirectory: (kind, _q, enabled) => ({ items: kind === 'groups' && enabled ? fixture.groups : [] }), PageControls: () => null }));
jest.doMock("@/api", () => ({ api: { clients: () => ({ groups: { getGroup: params => fixture.read(params.id) } }) }, isApiSessionCurrent: id => id === fixture.session.sessionId }));
jest.doMock("@/api-errors", () => ({ describeApiError: async error => ({ message: error.message, status: error.status }), writeOutcomeUncertain: status => !status || status >= 500 }));
jest.doMock("@/group-attempt", () => ({ pendingGroupAttempts: { read: async () => undefined } }));
jest.doMock("@/state", () => ({ useSession: () => fixture.session, useData: () => fixture.data }));
jest.doMock("@/design-system/tokens", () => ({ themedStyles: () => () => ({}), listRowInsets: {}, spacing: {}, typography: {}, useColors: () => ({}) }));
const { default: Groups } = require('../app/groups.tsx');

test('a lost delete response is reconciled with a read-only check before any retry', async () => {
  const group = { id: 'group', name: 'Friday crew', memberIds: [] };
  const reads = [];
  const deletes = [];
  const fixture = globalThis.fixture = {
    buttons: new Map(), notices: [],
    groups: [{ ...group, memberCount: 0 }], router: {}, navigation: { isFocused: () => true },
    session: { sessionId: 'session', sessionAccountId: 'account' },
    async read(id) {
      reads.push(id);
      if (reads.length === 2) throw new Error('Could not check whether the group was deleted.');
      if (reads.length === 3) throw Object.assign(new Error('Group is no longer available.'), { status: 403 });
      return group;
    },
    data: {
      async deleteGroup(id) {
        deletes.push(id);
        fixture.groups = [];
        throw new Error('Connection lost.');
      },
    },
  };
  const screen = await mountProvider(Groups, () => {});
  try {
    await act(async () => fixture.buttons.get('Friday crew, 0 members').onPress());
    await act(async () => fixture.buttons.get('Edit group').onPress());
    await act(async () => fixture.buttons.get('Delete group').onPress());
    await act(async () => fixture.buttons.get('Delete group').onPress());
    assert.deepEqual(deletes, [group.id]);
    assert.deepEqual(reads, [group.id, group.id]);
    assert.equal(fixture.buttons.get('Delete group').disabled, true);
    const check = fixture.notices.findLast(({ action }) => action?.label === 'Check deletion');
    assert.equal(check.message, 'Could not check whether the group was deleted.');
    await act(async () => check.action.onPress());
    assert.deepEqual(deletes, [group.id]);
    assert.deepEqual(reads, [group.id, group.id, group.id]);
    assert.ok(fixture.buttons.has('New group'));
    assert.equal(fixture.notices.at(-1).message, 'This group is no longer available.');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});
