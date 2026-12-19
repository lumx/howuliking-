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
      SearchToggleButton = Header, TextField = props => { fixture.nameField = props; return null; };
  return {
    IconButton: props => { fixture.buttons.set(props.label, props); return null; },
    ActionRow: props => { fixture.buttons.set(props.label + ', ' + props.detail, props); return null; },
    ChoiceRow: props => { fixture.buttons.set(props.label, props); return null; },
    Dialog: ({ children }) => children,
    LoadingState: Header, EmptyState: Header, useFooterLayout: () => ({ scrollFooter: false }), Button: props => { fixture.buttons.set(props.label, props); return null; }, Notice, ErrorState: Notice, ActionFooter, KeyboardLayout, Screen, Divider: () => null, FormSection: ActionFooter, Header, ScreenHeader, SearchField, SearchEmpty, SearchToggleButton, TextField };
});
jest.doMock("@/use-directory", () => ({ useDirectory: (kind, _q, enabled, id, options) => ({
  group: options?.membersOnly ? fixture.groups.find(g => g.id === id) ?? { id, name: 'Crew', memberCount: 2 } : undefined,
  items: kind === 'groups' && enabled ? fixture.groups : kind === 'friends' ? fixture.friends ?? [] : [] }), PageControls: () => null }));
jest.doMock("@howuliking/api-client", () => ({
  GroupsApi: class {
    getGroup({ id }) { return fixture.read(id); }
    deleteGroup({ id }) { return fixture.data.deleteGroup(id); }
    createGroup(input) { return fixture.create(input); }
  },
  GroupEditsApi: class {
    editGroup(input) { return fixture.edit(input); }
  },
}));
jest.doMock("@/api", () => ({ createApiConfiguration: () => ({}), isApiSessionCurrent: id => id === fixture.session.sessionId,
  newIdempotencyKey: () => 'key-' + ++fixture.keys }));
jest.doMock("@/api-errors", () => ({ describeApiError: async error => ({ message: error.message, status: error.status }), writeOutcomeUncertain: status => !status || status >= 500 }));
jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {
  getItem: async key => fixture.storage?.get(key) ?? null,
  setItem: async (key, value) => fixture.storage.set(key, value),
  removeItem: async key => fixture.storage.delete(key),
} }));
jest.doMock("@/state", () => ({ useSession: () => fixture.session, useDemoData: () => fixture.data }));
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
      if (reads.length === 1) throw new Error('Could not check whether the group was deleted.');
      if (reads.length === 2) throw Object.assign(new Error('Group is no longer available.'), { status: 403 });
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
    assert.deepEqual(reads, [group.id]);
    assert.equal(fixture.buttons.get('Delete group').disabled, true);
    const check = fixture.notices.findLast(({ action }) => action?.label === 'Check deletion');
    assert.equal(check.message, 'Could not check whether the group was deleted.');
    await act(async () => check.action.onPress());
    assert.deepEqual(deletes, [group.id]);
    assert.deepEqual(reads, [group.id, group.id]);
    assert.ok(fixture.buttons.has('New group'));
    assert.equal(fixture.notices.at(-1).message, 'This group is no longer available.');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

function startGroupEditor() {
  globalThis.fixture = {
    buttons: new Map(), notices: [], groups: [], data: {}, storage: new Map(), keys: 0,
    friends: [{ id: 'z', displayName: 'First' }, { id: 'a', displayName: 'Second' }],
    router: {}, navigation: { isFocused: () => true },
    session: { sessionId: 'session', sessionAccountId: 'account' },
    read: async id => ({ id, name: 'Crew', memberIds: ['z', 'a'] }),
  };
  return mountProvider(Groups, () => {});
}

const press = label => act(async () => fixture.buttons.get(label).onPress());

test('double tap and a lost group response reuse one receipt and preserve member order', async () => {
  const app = await startGroupEditor();
  try {
    const calls = [];
    fixture.create = async input => {
      calls.push(input);
      if (calls.length === 1) throw new Error('Response lost');
      return { id: 'created' };
    };
    await press('New group');
    await act(async () => fixture.nameField.onChangeText(' Crew '));
    await press('First');
    await press('Second');
    const save = fixture.buttons.get('Save group').onPress;
    await act(async () => Promise.all([save(), save()]));
    assert.equal(calls.length, 1);
    assert.equal(fixture.storage.size, 1);
    await press('Retry same group');
    const expected = { groupInput: { name: 'Crew', memberIds: ['z', 'a'] }, idempotencyKey: 'key-1' };
    assert.deepEqual(calls, [expected, expected]);
    assert.equal(fixture.storage.size, 0);
    fixture.friends[0].groupMember = true;
    await press('Edit group');
    await press('First');
    const edits = [];
    fixture.edit = async input => edits.push(input);
    await press('Save group');
    assert.deepEqual(edits, [{ id: 'created', groupEdit: { delta: { name: 'Crew', add: [], remove: ['z'] } } }]);
  } finally { await app.close(); }
});

test('a late group result cannot navigate another account or erase a newer retry key', async () => {
  const app = await startGroupEditor();
  try {
    let finish;
    fixture.create = () => new Promise(resolve => { finish = resolve; });
    const reads = [];
    fixture.read = async id => { reads.push(id); throw new Error('Unexpected read'); };
    await press('New group');
    await act(async () => fixture.nameField.onChangeText('Crew'));
    let saving;
    await act(async () => { saving = fixture.buttons.get('Save group').onPress(); });
    const [key] = fixture.storage.keys();
    const newer = JSON.stringify({ key: 'newer', name: 'Other', memberIds: [] });
    fixture.storage.set(key, newer);
    fixture.session = { sessionId: 'other', sessionAccountId: 'other-account' };
    await act(async () => { finish({ id: 'created' }); await saving; });
    assert.equal(fixture.storage.get(key), newer);
    assert.deepEqual(reads, []);
  } finally { await app.close(); }
});
