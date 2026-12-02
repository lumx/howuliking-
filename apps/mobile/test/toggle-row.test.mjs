import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('/components/ui.tsx', {
  '@/components/gallery-art': 'export const SectionBanner = () => null, sectionFill = () => "#E4D9FA";',
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  'expo-router': 'export const useIsFocused = () => true;',
  'react-native': `
    export const AccessibilityInfo = {}, ActivityIndicator = () => null, KeyboardAvoidingView = () => null,
      Platform = { OS: 'android' }, ScrollView = () => null, StyleSheet = { create: styles => styles },
      Text = () => null, TextInput = () => null, useColorScheme = () => 'light', useWindowDimensions = () => ({});
    export function Pressable(props) { fixture.row = props; return props.children; }
    export function View(props) { if (props.children?.type === Switch) fixture.indicatorHost = props; return props.children; }
    export function Switch() { return null; }`,
  'react-native-safe-area-context': 'export const SafeAreaView = ({ children }) => children;',
  '@/theme': `export const bannerInk = "#211B2B", themedStyles = () => () => ({}), useColors = () => ({ line: '#000', action: '#fff', muted: '#777' }),
    radius = {}, spacing = {}, typography = {};`,
});

const { Screen, ToggleRow } = await import('../src/components/ui.tsx');

test('only the accessible row receives taps, including over the native switch indicator', async () => {
  for (const value of [false, true]) {
    const changes = [];
    globalThis.fixture = {};
    const mounted = await mountProvider(ToggleRow, () => null, {
      label: 'Friend activity', detail: 'Friend requests', value, onChange: next => changes.push(next),
    });
    try {
      assert.equal(fixture.row.accessibilityRole, 'switch');
      assert.equal(fixture.row.accessibilityLabel, 'Friend activity');
      assert.equal(fixture.row.accessibilityState.checked, value);
      assert.equal(fixture.indicatorHost.collapsable, false);
      assert.equal(fixture.indicatorHost.pointerEvents, 'none');
      assert.equal(fixture.indicatorHost.importantForAccessibility, 'no-hide-descendants');
      assert.equal(fixture.indicatorHost.accessibilityElementsHidden, true);
      assert.equal(fixture.indicatorHost.children.props.value, value);
      fixture.row.onPress();
      assert.deepEqual(changes, [!value]);
    } finally { await mounted.close(); }
  }
});

test('a pending save blocks repeat presses and preserves the native switch tint', async () => {
  globalThis.fixture = {};
  const mounted = await mountProvider(ToggleRow, () => null, {
    label: 'Round invites', value: true, busy: true, onChange() {},
  });
  try {
    assert.equal(fixture.row.disabled, true);
    assert.deepEqual(fixture.row.accessibilityState, { checked: true, busy: true, disabled: true });
    assert.ok(!fixture.indicatorHost.children.props.disabled);
  } finally { await mounted.close(); }
});

test('the checked indicator uses the banner track and ink thumb, with a neutral off track', async () => {
  for (const value of [false, true]) {
    globalThis.fixture = {};
    const mounted = await mountProvider(() => createElement(Screen, { accent: 'haptics' },
      createElement(ToggleRow, { label: 'Haptic feedback', value, onChange() {} }),
    ), () => null);
    try {
      const indicator = fixture.indicatorHost.children.props;
      assert.deepEqual(indicator.trackColor, { false: '#000', true: '#E4D9FA' });
      assert.equal(indicator.thumbColor, value ? '#211B2B' : undefined);
      assert.equal(fixture.row.accessibilityState.checked, value);
    } finally { await mounted.close(); }
  }
});

test('a disabled checked switch keeps its position and uses neutral colors', async () => {
  globalThis.fixture = {};
  const mounted = await mountProvider(() => createElement(Screen, { accent: 'haptics' },
    createElement(ToggleRow, { label: 'Round celebrations', value: true, disabled: true, onChange() {} }),
  ), () => null);
  try {
    const indicator = fixture.indicatorHost.children.props;
    assert.equal(indicator.value, true);
    assert.deepEqual(indicator.trackColor, { false: '#000', true: '#000' });
    assert.equal(indicator.thumbColor, '#777');
    assert.equal(fixture.row.accessibilityState.disabled, true);
  } finally { await mounted.close(); }
});
