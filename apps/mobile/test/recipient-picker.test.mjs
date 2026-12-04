import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, useState } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('recipient-picker.tsx', {
  'expo-router': 'export const useFocusEffect = () => {}, useRouter = () => ({});',
  'react-native': `
    import { createElement, Fragment } from ${JSON.stringify(import.meta.resolve('react'))};
    export const AccessibilityInfo = {}, ActivityIndicator = () => null, Platform = {}, Text = props => {
      fixture.count = props;
      return null;
    };
    export const SectionList = ({ sections, renderItem, ItemSeparatorComponent }) => {
      fixture.usesItemSeparator = Boolean(ItemSeparatorComponent);
      return createElement(Fragment, null,
        sections.flatMap(({ data }) => data.map(item => createElement(Fragment, { key: item.id }, renderItem({ item })))));
    };
  `,
  '@/components/action-row': 'export const ChoiceRow = props => { fixture.rows.set(props.label, props); return null; };',
  '@/components/profile-avatar': 'export const ProfileAvatar = () => null;',
  '@/components/ui': 'export const Button = () => null, Divider = () => null, SearchEmpty = () => null, SearchField = () => null;',
  '@/api': 'export const api = {};',
  '@/use-directory': 'export const useDirectory = kind => ({ items: kind === "groups" ? fixture.groups : [] }), PageControls = () => null;',
  '@/state': 'export const useSession = () => ({ sessionId: "session" }), useData = () => ({});',
  '@/theme': 'export const spacing = {}, typography = {}, themedStyles = () => () => ({}), useColors = () => ({});',
});

const { AudienceCount, RecipientPicker } = await import('../src/components/recipient-picker.tsx');

test('the audience count shows available room whenever it is known', async () => {
  const cases = [
    [1, 100, 'Private · 1 selected · Room for 99 more'],
    [4, 5, 'Private · 4 selected · Room for 1 more'],
    [5, 5, 'Private · 5 selected · Audience limit reached'],
    [2, undefined, 'Private · 2 selected'],
    [2, 1, 'Private · 2 selected'],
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
