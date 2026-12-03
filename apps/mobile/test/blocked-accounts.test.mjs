import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const react = JSON.stringify(import.meta.resolve('react'));
registerProvider('/src/use-directory.tsx', {
  '@/client-policy': 'export const searchDebounceMs = 0;',
  'expo-router': `import { useEffect } from ${react};
    export const useFocusEffect = effect => useEffect(effect, [effect]), useRouter = () => ({});`,
  'expo-network': `export const addNetworkStateListener = listener => {
    fixture.network = listener;
    return {remove: () => { delete fixture.network; }};
  };`,
  'react-native': `import { createElement, Fragment } from ${react};
    export const View = ({children}) => children, Text = () => null, ActivityIndicator = () => null;
    export function FlatList({data, keyExtractor, renderItem, ListHeaderComponent, ListFooterComponent}) {
      return createElement(Fragment, null, ListHeaderComponent,
        data.map(item => createElement(Fragment, {key: keyExtractor(item)}, renderItem({item}))), ListFooterComponent);
    }`,
  '@howuliking/api-client': 'export class PeopleApi { unblockPerson() { return fixture.unblock(); } } export class ResponseError extends Error {}',
  '@/api': `export const createApiConfiguration = () => ({}),
    api = { clients: () => ({ people: { pageBlocks: () => fixture.read() } }) };`,
  '@/api-errors': `export const accessDenialStatus = () => undefined,
    describeApiError = async (_, message) => ({ message }), writeOutcomeUncertain = status => !status;`,
  '@/components/account-screen': 'export const AccountScreen = ({children}) => children;',
  '@/components/dialog': 'export const Dialog = ({children}) => children;',
  '@/components/done-button': 'export const exitScreen = () => {};',
  '@/components/profile-avatar': 'export const ProfileAvatar = () => null;',
  '@/components/ui': `import { useEffect } from ${react};
    export function Button(props) {
      const label = props.accessibilityLabel ?? props.label;
      useEffect(() => {
        fixture.buttons.set(label, props);
        return () => { if (fixture.buttons.get(label) === props) fixture.buttons.delete(label); };
      }, [label, props]);
      return null;
    }
    export const Card = ({children}) => children, Screen = Card, KeyboardLayout = Card,
      ScreenHeader = () => null, SearchEmpty = ScreenHeader, SearchField = ScreenHeader,
      Notice = ScreenHeader, ErrorState = ScreenHeader, Divider = ScreenHeader;`,
  '@/settings-action': 'export const useSettingsStyles = () => ({});',
  '@/state': 'export const useData = () => ({}), useSession = () => ({ sessionId: "session" });',
  '@/theme': `export const themedStyles = () => () => ({}), spacing = {}, typography = {}, listRowInsets = {}, useColors = () => ({});`,
  '@/use-focused-action-scope': 'export const useFocusedActionScope = () => ({capture: () => () => true});',
});
registerProvider('/app/settings/blocked.tsx', {
  '@/use-directory': `export * from ${JSON.stringify(new URL('../src/use-directory.tsx', import.meta.url).href)};`,
});

const { default: BlockedAccounts } = await import('../app/settings/blocked.tsx');
const person = { id: 'alice', username: 'alice', displayName: 'Alice' };

test('a failed unblock status check keeps the next action read-only until reconnection confirms the account is still blocked', async () => {
  let blocked = true;
  let online = true;
  let reads = 0;
  let writes = 0;
  globalThis.fixture = {
    buttons: new Map(),
    async read() {
      reads++;
      if (!online) throw new TypeError('Offline');
      return { items: blocked ? [person] : [] };
    },
    async unblock() {
      if (++writes === 1) {
        online = false;
        throw new TypeError('Response lost');
      }
      blocked = false;
    },
  };
  const screen = await mountProvider(BlockedAccounts, () => null);
  const press = label => act(async () => fixture.buttons.get(label).onPress());
  try {
    await act(async () => new Promise(resolve => setTimeout(resolve, 10)));
    await press('Unblock Alice');
    await press('Unblock');
    assert.equal(writes, 1);
    assert.equal(reads, 2);
    assert.equal(fixture.buttons.has('Unblock Alice'), false);

    await press('Check block status for Alice');
    assert.equal(reads, 3);
    assert.equal(writes, 1);
    assert.equal(fixture.buttons.has('Unblock Alice'), false);

    online = true;
    await act(async () => fixture.network({ isConnected: true }));
    assert.equal(reads, 4);
    assert.equal(fixture.buttons.has('Check block status for Alice'), false);
    await press('Unblock Alice');
    await press('Unblock');
    assert.equal(writes, 2);
    assert.equal(fixture.buttons.has('Unblock Alice'), false);
  } finally { await screen.close(); }
});
