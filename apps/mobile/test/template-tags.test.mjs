import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, useState } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const ui = `export const useSelectionColors = () => ({ fill: '#D5E9FF', ink: '#211B2B' });
  export const Divider = () => { ++fixture.dividers; return null; };
  export const Button = props => { fixture.open = props.onPress; return null; };
  export const Notice = props => { fixture.retry = props.action.onPress; return null; };`;
const iconLabel = 'export const IconLabel = () => null;';
registerProvider('template-tags.tsx', {
  'react-native': `
    export const ActivityIndicator = () => null, View = ({ children }) => children;
    export function Text({ accessibilityRole, children }) {
      if (accessibilityRole === 'header') fixture.headings.add(children);
      return null;
    }
    export function Pressable(props) {
      fixture.choices.set(props.accessibilityLabel, props);
      return props.children;
    }`,
  '@howuliking/api-client': 'export class DiscoveryApi { templateTags() { return fixture.load(); } }',
  '@/api': 'export const createApiConfiguration = () => ({}), isApiSessionCurrent = () => true;',
  '@/theme': 'export const themedStyles = factory => () => factory({}), useColors = () => ({}), spacing = {}, radius = { control: 10 }, typography = { caption: { lineHeight: 19 } };',
  '@/components/filter-chip': `export * from ${JSON.stringify(import.meta.resolve('../src/components/filter-chip.tsx'))};`,
  '@/components/icon-label': iconLabel,
  '@/components/ui': ui,
  './dialog': 'export const Dialog = props => { fixture.dialog = props; return props.children; };',
  './gallery-icon': 'export const GalleryIcon = () => null, TopicIcon = () => null;',
  './icon-label': iconLabel,
  './ui': ui,
});
registerProvider('filter-chip.tsx', {});

const { TagPicker } = await import('../src/components/template-tags.tsx');

test('the picker groups loaded tags and lets a retired selection be replaced at the limit', async () => {
  const tags = [
    { id: 'games', label: 'Games', groupName: 'Games & entertainment' },
    { id: 'night', label: 'Night', groupName: 'Time of day' },
    { id: 'music', label: 'Music', groupName: 'Games & entertainment' },
    { id: 'coffee', label: 'Coffee', groupName: 'Food & drink' },
  ];
  let requests = 0;
  const fixture = globalThis.fixture = {
    choices: new Map(),
    headings: new Set(),
    dividers: 0,
    load: async () => {
      if (++requests === 1) throw new Error('Try again');
      return tags;
    },
  };
  const screen = await mountProvider(() => {
    const [value, onChange] = useState(['old-topic', 'games', 'night']);
    return createElement(TagPicker, { value, onChange, sessionId: 'session' });
  }, () => null);
  const choice = label => fixture.choices.get(label);
  try {
    assert.equal(requests, 0);
    await act(async () => fixture.open());
    assert.equal(fixture.dialog.message, '3 of 3 selected');
    assert.equal(choice('Old topic').accessibilityState.checked, true);
    await act(async () => fixture.retry());
    assert.deepEqual([...fixture.headings].slice(1), ['Previously added', 'Games & entertainment', 'Time of day', 'Food & drink']);
    assert.equal(fixture.dividers, 0);
    assert.equal(choice('Music').accessibilityState.disabled, true);
    assert.equal(choice('Night').accessibilityState.disabled, false);
    const selected = Object.assign({}, ...choice('Night').style({ pressed: false }).filter(Boolean));
    const unavailable = Object.assign({}, ...choice('Music').style({ pressed: false }).filter(Boolean));
    assert.equal(selected.backgroundColor, '#D5E9FF');
    assert.equal(selected.borderColor, '#211B2B');
    assert.notEqual(unavailable.backgroundColor, '#D5E9FF');
    await act(async () => choice('Old topic').onPress());
    assert.equal(fixture.dialog.message, '2 of 3 selected');
    assert.equal(choice('Music').accessibilityState.disabled, false);
    await act(async () => {
      choice('Night').onPress();
      choice('Music').onPress();
      choice('Coffee').onPress();
    });
    assert.equal(choice('Night').accessibilityState.checked, false);
    assert.equal(choice('Night').accessibilityState.disabled, true);
    assert.equal(choice('Games').accessibilityState.checked, true);
    assert.equal(choice('Music').accessibilityState.checked, true);
    assert.equal(choice('Coffee').accessibilityState.checked, true);
    assert.equal(fixture.dialog.message, '3 of 3 selected');
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});
