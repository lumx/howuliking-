import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("@/client-policy", () => ({ searchDebounceMs: 0 }));
jest.doMock("expo-router", () => {
  const { useEffect } = require("react");
  return { useFocusEffect: effect => useEffect(effect, [effect]), useRouter: () => ({}) };
});
jest.doMock("expo-network", () => ({ addNetworkStateListener: listener => {
    fixture.network = listener;
    return {remove: () => { delete fixture.network; }};
  } }));
jest.doMock("react-native", () => {
  const { createElement, Fragment } = require("react");
  function FlatList({data, keyExtractor, renderItem, ListHeaderComponent, ListFooterComponent}) {
      return createElement(Fragment, null, ListHeaderComponent,
        data.map(item => createElement(Fragment, {key: keyExtractor(item)}, renderItem({item}))), ListFooterComponent);
    }
  return { View: ({children}) => children, Text: () => null, ActivityIndicator: () => null, FlatList };
});
jest.doMock("@howuliking/api-client", () => {
  class PeopleApi { unblockPerson() { return fixture.unblock(); } }
  class ResponseError extends Error {}
  return { PeopleApi, ResponseError, FetchError: class FetchError extends Error {} };
});
jest.doMock("@/api", () => ({ createApiConfiguration: () => ({}), api: { clients: () => ({ people: { pageBlocks: () => fixture.read() } }) } }));
jest.doMock("@/api-errors", () => ({ accessDenialStatus: () => undefined, describeApiError: async (_, message) => ({ message }), writeOutcomeUncertain: status => !status }));
jest.doMock("@/features/account/account-screen", () => ({ AccountScreen: ({children}) => children }));
jest.doMock("@/features/navigation/done-button", () => ({ exitScreen: () => {} }));
jest.doMock("@/features/profile/profile-avatar", () => ({ ProfileAvatar: () => null }));
jest.doMock("@/design-system/ui", () => {
  const { useEffect } = require("react");
  function Button(props) {
      const label = props.accessibilityLabel ?? props.label;
      useEffect(() => {
        fixture.buttons.set(label, props);
        return () => { if (fixture.buttons.get(label) === props) fixture.buttons.delete(label); };
      }, [label, props]);
      return null;
    }
  const Card = ({children}) => children, Screen = Card, KeyboardLayout = Card,
      ScreenHeader = () => null, SearchEmpty = ScreenHeader, SearchField = ScreenHeader,
      Notice = ScreenHeader, ErrorState = ScreenHeader, Divider = ScreenHeader;
  return {
    Dialog: ({children}) => children,
    Button, Card, Screen, KeyboardLayout, ScreenHeader, SearchEmpty, SearchField, Notice, ErrorState, Divider };
});
jest.doMock("@/settings-action", () => ({ useSettingsStyles: () => ({}) }));
jest.doMock("@/state", () => ({ useData: () => ({}), useSession: () => ({ sessionId: "session" }) }));
jest.doMock("@/design-system/tokens", () => ({ themedStyles: () => () => ({}), spacing: {}, typography: {}, listRowInsets: {}, useColors: () => ({}) }));
jest.doMock("@/use-focused-action-scope", () => ({ useFocusedActionScope: () => ({capture: () => () => true}) }));

const { default: BlockedAccounts } = require('../app/settings/blocked.tsx');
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
  await mountProvider(BlockedAccounts, () => null);
  const press = label => act(async () => fixture.buttons.get(label).onPress());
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
});
