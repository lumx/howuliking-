import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const bridges = {
  'expo-router': `
    import { useEffect } from ${JSON.stringify(import.meta.resolve('react'))};
    export const useFocusEffect = effect => useEffect(effect, [effect]);
    export const useRouter = () => fixture.router, useNavigation = () => fixture.navigation;
  `,
  'react-native': `
    import { createElement, Fragment } from ${JSON.stringify(import.meta.resolve('react'))};
    export const ActivityIndicator = () => null, BackHandler = { addEventListener: () => ({ remove() {} }) };
    export const Text = () => null, View = ({ children }) => children;
    export const Pressable = props => { fixture.buttons.set(props.accessibilityLabel, props); return null; };
    export const FlatList = ({ data, renderItem, ListHeaderComponent, ListFooterComponent }) =>
      createElement(Fragment, null, ListHeaderComponent, data.map((item, index) =>
        createElement(Fragment, { key: item.id }, renderItem({ item, index }))), ListFooterComponent);
  `,
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/gallery-art': 'export const GalleryBack = () => null;',
  '@/components/account-screen': 'export const AccountScreen = ({ children }) => children;',
  '@/components/action-row': 'export const ChoiceRow = () => null;',
  '@/components/dialog': 'export const Dialog = ({ children }) => children;',
  '@/components/done-button': 'export const exitScreen = () => {};',
  '@/components/profile-avatar': 'export const ProfileAvatar = () => null;',
  '@/components/ui': `
    export const Button = props => { fixture.buttons.set(props.label, props); return null; };
    export const Notice = props => { if (props.message) fixture.notices.push(props); return null; };
    export const ErrorState = Notice;
    export const ActionFooter = ({ children }) => children, KeyboardLayout = ActionFooter, Screen = ActionFooter;
    export const Divider = () => null, FormSection = ActionFooter;
    export const Header = () => null, ScreenHeader = Header, SearchField = Header, SearchEmpty = Header,
      SearchToggleButton = Header, TextField = Header;
  `,
  '@/use-directory': `
    export const useDirectory = (kind, _q, enabled) => ({ items: kind === 'groups' && enabled ? fixture.groups : [] });
    export const PageControls = () => null;
  `,
  '@/api': `
    export const api = { clients: () => ({ groups: { getGroup: params => fixture.read(params.id) } }) };
    export const isApiSessionCurrent = id => id === fixture.session.sessionId;
  `,
  '@/api-errors': `
    export const describeApiError = async error => ({ message: error.message, status: error.status });
    export const writeOutcomeUncertain = status => !status || status >= 500;
  `,
  '@/group-attempt': 'export const pendingGroupAttempts = { read: async () => undefined };',
  '@/state': 'export const useSession = () => fixture.session, useData = () => fixture.data;',
  '@/theme': 'export const themedStyles = () => () => ({}), listRowInsets = {}, spacing = {}, typography = {}, useColors = () => ({});',
  '@/use-focused-reload': `export * from ${JSON.stringify(import.meta.resolve('../src/use-focused-reload.ts'))};`,
  '@/use-focused-action-scope': `export * from ${JSON.stringify(import.meta.resolve('../src/use-focused-action-scope.ts'))};`,
};
for (const file of ['app/groups.tsx', 'use-focused-action-scope.ts']) registerProvider(file, bridges);
const { default: Groups } = await import('../app/groups.tsx');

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
