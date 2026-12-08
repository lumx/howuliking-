import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { centeredPhotoFrame } from '../src/photo-framing.ts';
import { isPhotoInk } from '../src/photo-ink.ts';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

const real = name => 'export * from ' + JSON.stringify(import.meta.resolve('../src/' + name + '.ts'));
registerProvider('/round-photo-editor.tsx', {
  'react-native': `
    export const View = ({children}) => children, Text = () => null, StyleSheet = {hairlineWidth:1},
      Pressable = () => null, Keyboard = {dismiss() {}};
  `,
  'react-native-gesture-handler': `
    export const GestureDetector = ({children}) => children,
      usePanGesture = handlers => { fixture.pan = handlers; },
      usePinchGesture = handlers => { fixture.pinch = handlers; },
      useRotationGesture = handlers => { fixture.twist = handlers; },
      useTapGesture = handlers => { fixture.tap = handlers; },
      useExclusiveGestures = () => ({}), useSimultaneousGestures = () => ({});
  `,
  '@/components/ui': `
    export const Button = props => { fixture.buttons.set(props.accessibilityLabel ?? props.label, props); return null; },
      IconButton = Button, Input = props => { fixture.input = props; return null; },
      RowGroup = ({children}) => children,
      Segments = ({options,onChange}) => { fixture.segments.set(options[0].key, onChange); return null; },
      useSelectionColors = () => ({}), useContentWidth = () => ({availableWidth:360,textWidth:360});
  `,
  '@/components/photo-framing-editor': `
    export const usePhotoSize = () => ({dimensions: {width:1200,height:800}}),
      CropPreview = props => { fixture.previews.push(props); return null; };
  `,
  '@/components/dialog': 'export const Dialog = ({children}) => children;',
  '@/components/action-row': 'export const ChoiceRow = () => null;',
  '@/photo-framing': real('photo-framing'),
  '@/photo-ink': real('photo-ink'),
  '@/photo-overlays': real('photo-overlays'),
  '@/render-photo-overlays': `
    export const photoOverlayAt = (layers, _, point) => layers.findLast(layer =>
      Math.hypot(layer.x - point.x, layer.y - point.y) < 0.06);
  `,
  '@/test-ids': real('test-ids'),
  '@/theme': 'export const themedStyles = () => () => ({}), spacing = {}, radius = {}, typography = {};',
  'expo-crypto': 'export { randomUUID } from "node:crypto";',
});

const { RoundPhotoEditor } = await import('../src/components/round-photo-editor.tsx');
const frame = centeredPhotoFrame('fixture', 'wide');

async function open(t) {
  globalThis.fixture = { buttons: new Map(), segments: new Map(), previews: [], committed: [], interaction: [], photoChanges: 0 };
  const frames = new Map();
  let next = 0;
  t.mock.method(globalThis, 'requestAnimationFrame', callback => {
    frames.set(++next, callback);
    return next;
  });
  t.mock.method(globalThis, 'cancelAnimationFrame', id => frames.delete(id));
  const app = await mountProvider(RoundPhotoEditor, () => null, {
    uri: 'file:///fixture.jpg', initialFrame: frame,
    onChange: (frame, layers) => fixture.committed.push({ frame, layers }),
    onInteracting: value => fixture.interaction.push(value),
    onChangePhoto: () => { fixture.photoChanges++; },
    onTakePhoto() {},
  });
  return { app, redraw() {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(callback => callback());
  } };
}

globalThis.requestAnimationFrame ??= () => { throw new Error('Expected the test frame scheduler'); };
globalThis.cancelAnimationFrame ??= () => {};

const click = name => act(async () => fixture.buttons.get(name).onPress());

test('the preview editor offers a secondary action to replace its photo', async (t) => {
  const { app } = await open(t);
  try {
    const change = fixture.buttons.get('Change photo');
    assert.equal(change.testID, 'draft-choose-photo');
    assert.equal(change.variant, 'secondary');
    await click('Change photo');
    assert.equal(fixture.photoChanges, 1);
  } finally { await app.close(); }
});

test('a drawing gesture previews one source-relative stroke in all three crops, commits once, and can be undone', async (t) => {
  const { app, redraw } = await open(t);
  try {
    await click('Draw on photo');
    await act(async () => fixture.segments.get('pen')('arrow'));
    await act(async () => {
      fixture.pan.onBegin({ x: 90, y: 80 });
      fixture.pan.onActivate({ x: 91, y: 82 });
      fixture.pan.onUpdate({ x: 160, y: 100 });
      redraw();
    });
    const recent = fixture.previews.slice(-3);
    assert.ok(recent.every(preview => preview.stroke?.tool === 'arrow' && preview.stroke.points.length === 2));
    assert.deepEqual(fixture.committed, []);
    await act(async () => fixture.pan.onFinalize({ x: 180, y: 120, canceled: false }));
    const saved = fixture.committed.at(-1);
    assert.equal(fixture.committed.length, 1);
    assert.ok(isPhotoInk(saved.frame.ink));
    assert.equal(saved.frame.ink.length, 1);
    assert.equal(saved.frame.zoom, frame.zoom);
    assert.deepEqual(fixture.interaction, [true, false]);
    await click('Undo photo edit');
    assert.deepEqual(fixture.committed.at(-1).frame, frame);
  } finally { await app.close(); }
});

test('caption changes save inline and a pinch, twist and drag manipulate the selected caption together', async (t) => {
  const { app, redraw } = await open(t);
  try {
    await click('Add text to photo');
    await act(async () => fixture.input.onChangeText('Vote on the setup'));
    await click('Done');
    const initial = fixture.committed.at(-1).layers[0];
    assert.equal(initial.text, 'Vote on the setup');
    const point = { x: initial.x * 360, y: initial.y * 200 };
    await act(async () => {
      fixture.pan.onBegin(point);
      fixture.pan.onActivate(point);
      fixture.pinch.onActivate({ focalX: point.x, focalY: point.y });
      fixture.twist.onActivate({ anchorX: point.x, anchorY: point.y });
      fixture.pan.onUpdate({ x: point.x + 36, y: point.y + 20, changeX: 36, changeY: 20 });
      fixture.pinch.onUpdate({ scaleChange: 1.5, focalX: point.x, focalY: point.y });
      fixture.twist.onUpdate({ rotationChange: Math.PI / 6, anchorX: point.x, anchorY: point.y });
      redraw();
      fixture.pan.onFinalize({ ...point, canceled: false });
      fixture.pinch.onFinalize();
      fixture.twist.onFinalize();
    });
    const changed = fixture.committed.at(-1);
    assert.equal(fixture.committed.length, 2);
    assert.equal(changed.frame, frame);
    assert.equal(changed.layers[0].x, initial.x + 0.1);
    assert.equal(changed.layers[0].y, initial.y + 0.1);
    assert.equal(changed.layers[0].scale, 1.5);
    assert.equal(changed.layers[0].rotation, 30);
    assert.deepEqual(fixture.interaction, [true, false]);
  } finally { await app.close(); }
});
