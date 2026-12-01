import assert from 'node:assert/strict';
import test from 'node:test';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('/components/ui.tsx', {
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  'expo-router': 'export const useIsFocused = () => true;',
  'react-native': `
    export const AccessibilityInfo = {}, ActivityIndicator = () => null, KeyboardAvoidingView = () => null,
      Platform = { OS: 'android' }, ScrollView = () => null, StyleSheet = { create: styles => styles },
      Text = () => null, TextInput = () => null, useColorScheme = () => 'light', useWindowDimensions = () => ({});
    export function Pressable(props) { fixture.row = props; return props.children; }
    export function View(props) { if (props.children?.type === Switch) fixture.indicatorHost = props; return props.children; }
    export function Switch() { return null; }`,
  'react-native-safe-area-context': 'export const SafeAreaView = () => null;',
  '@/theme': `export const themedStyles = () => () => ({}), useColors = () => ({ line: '#000', action: '#fff' }),
    radius = {}, spacing = {}, typography = {};`,
});

const { ToggleRow } = await import('../src/components/ui.tsx');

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
