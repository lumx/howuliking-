import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('/components/ui.tsx', {
  '@/use-keyboard-visible': 'export const useKeyboardVisible = () => false;',
  '@/components/gallery-art': 'export const GalleryBack = () => null, SectionBanner = () => null, sectionFill = () => "#E4D9FA";',
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/feedback': 'export const FeedbackScope = ({ children }) => children, FeedbackMessage = () => null, Notice = () => null, useNoticeAnnouncement = () => {};',
  '@/components/button': 'export const ButtonControl = () => null;',
  'expo-router': 'export const useIsFocused = () => true;',
  'react-native': `
    export const AccessibilityInfo = {}, ActivityIndicator = () => null, KeyboardAvoidingView = () => null,
      Platform = { OS: 'android' }, ScrollView = () => null, StyleSheet = { create: styles => styles },
      Text = () => null, TextInput = () => null, useColorScheme = () => 'light', useWindowDimensions = () => ({});
    export function Pressable(props) { fixture.row = props; return props.children; }
    export function View(props) { if (props.pointerEvents === 'none') fixture.indicatorHost = props; return props.children; }`,
  'react-native-safe-area-context': 'export const SafeAreaView = ({ children }) => children;',
  '@/theme': `export const bannerInk = "#211B2B", themedStyles = factory => () => factory(useColors()),
    useColors = () => ({ line: '#333', paper: '#fff', inset: '#ddd', action: '#14f', onAction: '#fff', muted: '#777' }),
    radius = {}, spacing = {}, typography = {};`,
});

const { Screen, ToggleRow } = await import('../src/components/ui.tsx');

const indicatorStyle = () => Object.assign({}, ...fixture.indicatorHost.style.filter(Boolean));
const thumbStyle = () => Object.assign({}, ...fixture.indicatorHost.children.props.style.filter(Boolean));

test('only the row handles a tap over the switch indicator', async () => {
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
      assert.equal(fixture.indicatorHost.pointerEvents, 'none');
      assert.equal(fixture.indicatorHost.importantForAccessibility, 'no-hide-descendants');
      assert.equal(fixture.indicatorHost.accessibilityElementsHidden, true);
      assert.equal(indicatorStyle().alignItems, value ? 'flex-end' : 'flex-start');
      fixture.row.onPress();
      assert.deepEqual(changes, [!value]);
    } finally { await mounted.close(); }
  }
});

test('a pending save blocks repeat presses and preserves the switch tint', async () => {
  globalThis.fixture = {};
  const mounted = await mountProvider(ToggleRow, () => null, {
    label: 'Round invites', value: true, busy: true, onChange() {},
  });
  try {
    assert.equal(fixture.row.disabled, true);
    assert.deepEqual(fixture.row.accessibilityState, { checked: true, busy: true, disabled: true });
    assert.equal(indicatorStyle().backgroundColor, '#14f');
  } finally { await mounted.close(); }
});

test('the checked indicator uses the banner track and ink thumb, with a neutral off track', async () => {
  for (const value of [false, true]) {
    globalThis.fixture = {};
    const mounted = await mountProvider(() => createElement(Screen, { accent: 'haptics' },
      createElement(ToggleRow, { label: 'Haptic feedback', value, onChange() {} }),
    ), () => null);
    try {
      assert.equal(indicatorStyle().backgroundColor, value ? '#E4D9FA' : '#fff');
      assert.equal(thumbStyle().backgroundColor, value ? '#211B2B' : '#777');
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
    assert.equal(indicatorStyle().alignItems, 'flex-end');
    assert.equal(indicatorStyle().backgroundColor, '#ddd');
    assert.equal(thumbStyle().backgroundColor, '#777');
    assert.equal(fixture.row.accessibilityState.disabled, true);
  } finally { await mounted.close(); }
});
