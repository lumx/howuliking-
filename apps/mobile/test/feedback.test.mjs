import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement, useState } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('/components/feedback.tsx', {
  'expo-router': 'export const useIsFocused = () => true;',
  'react-native': `
    export const Platform = { OS: 'android' }, StyleSheet = { create: styles => styles };
    export const AccessibilityInfo = { getRecommendedTimeoutMillis: timeout => Promise.resolve(timeout * 2) };
    export const View = ({ children, pointerEvents, style }) => {
      if (pointerEvents === 'box-none') fixture.overlay = style[0];
      fixture.views?.push(Object.assign({}, ...[style].flat().filter(Boolean)));
      return children;
    };
    `,
  'react-native-reanimated': `
    const transition = { duration: () => transition, reduceMotion: () => transition };
    export const FadeInDown = transition, FadeOutUp = transition, ReduceMotion = { System: 'system' };
    export default { View: props => { fixture.bubble = props; return props.children; } };`,
  '@/components/gallery-icon': 'export const GalleryIcon = ({ name }) => { fixture.icons?.push(name); return null; };',
  '@/components/button': 'export const ButtonControl = props => { fixture.action = props; return null; };',
  '@/components/icon-label': `
    import { useEffect } from ${JSON.stringify(import.meta.resolve('react'))};
    export function IconLabel({ label, accessibilityLiveRegion, labelStyle, icon }) {
      useEffect(() => {
        fixture.messages.set(label, accessibilityLiveRegion);
        fixture.textStyles?.set(label, Object.assign({}, ...[labelStyle].flat().filter(Boolean)));
        return () => fixture.messages.delete(label);
      }, [label, accessibilityLiveRegion]);
      return icon;
    }`,
  '@/theme': `
    export const bannerFills = { mint: {}, sky: {}, yellow: { main: '#FFDA31', detail: '#FFF0AE' } }, bannerInk = '#211B2B',
      typography = { item: { lineHeight: 22 }, body: { lineHeight: 22 }, caption: { lineHeight: 19 } },
      spacing = { xs: 4, sm: 8, md: 16 }, useColors = () => fixture.colors ?? {};`,
});

const { FeedbackMessage, FeedbackScope, Notice } = await import('../src/components/feedback.tsx');

test('all error layouts share a gold warning mark and keep inline and recovery text in theme ink', async () => {
  for (const colors of [
    { ink: '#191922', paper: '#FFFEF9', line: '#CBC9C2' },
    { ink: '#FBF9EE', paper: '#282832', line: '#51505B' },
  ]) {
    globalThis.fixture = { colors, messages: new Map(), textStyles: new Map(), views: [], icons: [] };
    const screen = await mountProvider(() => ['notice', 'field', 'recovery'].map(variant =>
      createElement(FeedbackMessage, { key: variant, variant, tone: 'error', message: variant })), () => null);
    try {
      assert.deepEqual(fixture.icons, Array(3).fill('warning-outline'));
      assert.equal(fixture.views.filter(view => view.backgroundColor === '#FFDA31').length, 3);
      assert.ok(fixture.views.some(view => view.backgroundColor === '#FFF0AE'));
      assert.ok(fixture.views.some(view => view.backgroundColor === colors.paper && view.borderColor === colors.line));
      assert.equal(fixture.textStyles.get('field').color, colors.ink);
      assert.equal(fixture.textStyles.get('recovery').color, colors.ink);
    } finally {
      await screen.close();
      delete globalThis.fixture;
    }
  }
});

function Trigger({ name, tone }) {
  const [message, setMessage] = useState('');
  fixture[name] = setMessage;
  return createElement(Notice, { message, tone });
}

test('a newer bubble replaces the earlier one and respects the Android accessibility timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fixture = { messages: new Map() };
  const screen = await mountProvider(() => createElement(FeedbackScope, null,
    createElement(Trigger, { name: 'save', tone: 'success' }),
    createElement(Trigger, { name: 'fail', tone: 'error' }),
  ), () => null);
  try {
    await act(async () => fixture.save('Template saved.'));
    assert.deepEqual([...fixture.messages], [['Template saved.', 'polite']]);
    await act(async () => t.mock.timers.tick(1000));

    await act(async () => fixture.fail('Couldn’t save. Try again.'));
    await act(async () => fixture.save(''));
    await act(async () => t.mock.timers.tick(12999));
    assert.deepEqual([...fixture.messages], [['Couldn’t save. Try again.', 'assertive']]);

    await act(async () => t.mock.timers.tick(1));
    assert.equal(fixture.messages.size, 0);
    await act(async () => fixture.save('Template saved.'));
    await act(async () => t.mock.timers.tick(7200));
    assert.equal(fixture.messages.size, 0);
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});

test('actionable and persistent notices stay at their origin while a passive bubble appears and expires', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fixture = { messages: new Map(), retries: [] };
  function UploadFailure() {
    const [attempt, setAttempt] = useState(0);
    const [message, setMessage] = useState('Couldn’t upload the photo.');
    fixture.advance = setAttempt;
    return createElement(Notice, { message, transient: true, action: {
      label: 'Retry upload', onPress: () => { fixture.retries.push(attempt); setMessage(''); },
    } });
  }
  const screen = await mountProvider(() => createElement(FeedbackScope, null,
    createElement(UploadFailure),
    createElement(Notice, { message: 'Checking delivery…', tone: 'info', persistent: true, transient: true }),
    createElement(Trigger, { name: 'save', tone: 'success' }),
  ), () => null);
  try {
    assert.equal(fixture.bubble, undefined);
    await act(async () => fixture.advance(1));
    await act(async () => fixture.save('Draft saved.'));
    assert.equal(fixture.bubble.pointerEvents, 'none');
    assert.equal(fixture.bubble.children.props.message, 'Draft saved.');
    assert.equal(fixture.messages.size, 3);
    await act(async () => t.mock.timers.tick(60_000));
    assert.deepEqual([...fixture.messages.keys()], ['Couldn’t upload the photo.', 'Checking delivery…']);
    await act(async () => fixture.action.onPress());
    assert.deepEqual(fixture.retries, [1]);
    assert.deepEqual([...fixture.messages.keys()], ['Checking delivery…']);
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});
