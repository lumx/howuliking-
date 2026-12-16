import assert from 'node:assert/strict';

import { act } from 'react';
import { centeredPhotoFrame } from '../src/photo-framing.ts';
import { isPhotoInk } from '../src/photo-ink.ts';
import { mountProvider } from './mount-provider';

jest.doMock("react-native", () => ({ View: ({children}) => children, Text: () => null, StyleSheet: {hairlineWidth:1}, Pressable: ({children, onPress}) => { fixture.pressPreview = onPress; return children; }, Keyboard: {dismiss() {}} }));
jest.doMock("react-native-gesture-handler", () => ({ GestureDetector: ({children}) => children, usePanGesture: handlers => { fixture.pan = handlers; }, usePinchGesture: handlers => { fixture.pinch = handlers; }, useRotationGesture: handlers => { fixture.twist = handlers; }, useTapGesture: handlers => { fixture.tap = handlers; }, useExclusiveGestures: () => ({}), useSimultaneousGestures: () => ({}) }));
jest.doMock("@/design-system/ui", () => {
  const Button = props => { fixture.buttons.set(props.accessibilityLabel ?? props.label, props); return null; },
      IconButton = Button, Input = props => { fixture.input = props; return null; },
      RowGroup = ({children}) => children,
      Segments = ({options,onChange}) => { fixture.segments.set(options[0].key, onChange); return null; },
      useSelectionColors = () => ({}), useContentWidth = () => ({availableWidth:360,textWidth:360});
  return {
    ButtonRow: RowGroup, ActionFooter: RowGroup, Dialog: ({children}) => children,
    ChoiceRow: () => null,
    useKeyboardVisible: () => false,
    Button, IconButton, Input, RowGroup, Segments, useSelectionColors, useContentWidth };
});
jest.doMock("@/features/photos/crop-preview", () => ({ usePhotoSize: () => ({dimensions: {width:1200,height:800}}), CropPreview: props => { fixture.previews.push(props); return null; } }));
jest.doMock("@/render-photo-overlays", () => ({ photoOverlayAt: (layers, _, point) => layers.findLast(layer =>
      Math.hypot(layer.x - point.x, layer.y - point.y) < 0.06) }));
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens/semantic"), themedStyles: () => () => ({}), spacing: {}, radius: {}, typography: {} }));
jest.doMock("expo-crypto", () => ({ randomUUID: jest.requireActual("node:crypto").randomUUID }));

const { RoundPhotoEditor } = require('../src/features/rounds/round-photo-editor.tsx');
const frame = centeredPhotoFrame('fixture', 'wide');

async function open(initiallyCollapsed = false, initialFrame = frame) {
  globalThis.fixture = { buttons: new Map(), segments: new Map(), previews: [], committed: [], interaction: [], photoChanges: 0 };
  const frames = new Map();
  let next = 0;
  jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => {
    frames.set(++next, callback);
    return next;
  });
  jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(id => frames.delete(id));
  await mountProvider(RoundPhotoEditor, () => null, {
    uri: 'file:///fixture.jpg', initialFrame, initiallyCollapsed,
    onChange: (frame, layers) => fixture.committed.push({ frame, layers }),
    onInteracting: value => fixture.interaction.push(value),
    onChangePhoto: () => { fixture.photoChanges++; },
    onTakePhoto() {},
    ref: handle => { fixture.editor = handle; },
  });
  return function redraw() {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(callback => callback());
    return pending.length;
  };
}

globalThis.requestAnimationFrame ??= () => { throw new Error('Expected the test frame scheduler'); };
globalThis.cancelAnimationFrame ??= () => {};

const click = name => act(async () => fixture.buttons.get(name).onPress());

test('the collapsed photo opens the same editor as Edit photo', async () => {
  await open(true);
  assert.equal(fixture.pressPreview, fixture.buttons.get('Edit photo').onPress);
  await act(async () => fixture.pressPreview());
  assert.ok(fixture.buttons.has('Draw on photo'));
});

test('the preview editor offers a secondary action to replace its photo', async () => {
  await open();
  const change = fixture.buttons.get('Change photo');
  assert.equal(change.testID, 'draft-choose-photo');
  assert.equal(change.variant, 'secondary');
  await click('Change photo');
  assert.equal(fixture.photoChanges, 1);
});

test('four quarter turns preserve the edited crop, tilt and thumbnail', async () => {
  const edited = { ...frame, zoom: 1.75, offset: { x: 0.13, y: -0.09 }, tilt: 9, thumbZoom: 1.4, thumbX: 0.35, thumbY: 0.45 };
  await open(false, edited);
  for (const rotation of [90, 180, 270, 0]) {
    await click('More photo tools');
    await click('Rotate photo 90°');
    const { offset, ...actual } = fixture.committed.at(-1).frame;
    assert.deepEqual({ ...actual, offset: edited.offset }, { ...edited, rotation });
    if (rotation === 90) {
      assert.ok(Math.abs(offset.x - 0.075) < 1e-8);
      assert.ok(Math.abs(offset.y - 0.351) < 1e-8);
    }
    if (rotation === 0) {
      assert.ok(Math.abs(offset.x - edited.offset.x) < 1e-8);
      assert.ok(Math.abs(offset.y - edited.offset.y) < 1e-8);
    }
  }
});

test('rotate and reset are independent undo steps', async () => {
  await open();
  assert.ok(fixture.buttons.has('Take photo'));
  await click('More photo tools');
  await click('Rotate photo 90°');
  assert.equal(fixture.committed.at(-1).frame.rotation, 90);
  await click('More photo tools');
  await click('Reset framing');
  assert.equal(fixture.committed.at(-1).frame.rotation, undefined);
  await click('Undo photo edit');
  assert.equal(fixture.committed.at(-1).frame.rotation, 90);
});

test('tools return to the photo without a separate framing step', async () => {
  await open();
  assert.equal(fixture.buttons.has('Done framing'), false);
  for (const tool of ['Draw on photo', 'Add text to photo']) {
    const start = fixture.buttons.get(tool);
    fixture.buttons.clear();
    await act(async () => start.onPress());
    assert.ok(fixture.buttons.has('Done'));
    assert.equal(fixture.buttons.has('Change photo'), false);
    await click('Done');
    assert.equal(fixture.buttons.has('Done framing'), false);
    assert.ok(fixture.buttons.has('Change photo'));
  }
});

test('moving to the form preserves the caption and undo history when editing resumes', async () => {
  await open();
  await click('Add text to photo');
  await act(async () => fixture.input.onChangeText('Encore!'));
  fixture.buttons.clear();
  await act(async () => fixture.editor.collapse());
  assert.deepEqual([...fixture.buttons.keys()], ['Edit photo']);
  assert.equal(fixture.previews.at(-1).overlays[0].text, 'Encore!');
  await click('Edit photo');
  assert.equal(fixture.committed.length, 1);
  await click('Undo photo edit');
  assert.deepEqual(fixture.committed.at(-1).layers, []);
});

test('a drawing gesture previews one source-relative stroke in all three crops, commits once, and can be undone', async () => {
  const redraw = await open();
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
  assert.equal(redraw(), 0, 'the final stroke replaces the pending preview');
  const saved = fixture.committed.at(-1);
  assert.equal(fixture.committed.length, 1);
  assert.ok(isPhotoInk(saved.frame.ink));
  assert.equal(saved.frame.ink.length, 1);
  assert.equal(saved.frame.zoom, frame.zoom);
  assert.deepEqual(fixture.interaction, [true, false]);
  await click('Undo photo edit');
  assert.deepEqual(fixture.committed.at(-1).frame, frame);
});

test('caption changes save inline and a pinch, twist and drag manipulate the selected caption together', async () => {
  const redraw = await open();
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
});

test('Undo appears when caption editing makes a change and reverts the entire edit', async () => {
  await open();
  await click('Add text to photo');
  assert.equal(fixture.buttons.has('Undo photo edit'), false);
  await act(async () => fixture.input.onChangeText('One'));
  assert.ok(fixture.buttons.has('Undo photo edit'));
  await act(async () => fixture.input.onChangeText('One more'));
  const undo = fixture.buttons.get('Undo photo edit');
  fixture.buttons.clear();
  await act(async () => undo.onPress());
  assert.deepEqual(fixture.committed.at(-1).layers, []);
  assert.equal(fixture.buttons.has('Undo photo edit'), false);
});

test('60 caption drag frames redraw only the working crop and commit all previews together', async () => {
  const redraw = await open();
  await click('Add text to photo');
  await act(async () => fixture.input.onChangeText('Encore'));
  await click('Done');
  const initial = fixture.committed.at(-1).layers[0];
  const point = { x: initial.x * 360, y: initial.y * 200 };
  await act(async () => {
    fixture.pan.onBegin(point);
    fixture.pan.onActivate(point);
  });
  fixture.previews.length = 0;
  for (let i = 1; i <= 60; i++) {
    await act(async () => {
      fixture.pan.onUpdate({ x: point.x + i, y: point.y, changeX: 1, changeY: 0 });
      assert.equal(redraw(), 1);
    });
  }
  assert.equal(fixture.previews.length, 60);
  assert.equal(fixture.committed.length, 1);
  const last = fixture.previews.at(-1).overlays[0];
  assert.ok(last.x > initial.x);
  await act(async () => fixture.pan.onFinalize({ ...point, canceled: false }));
  assert.equal(fixture.committed.length, 2);
  assert.ok(fixture.previews.slice(-3).every(preview => preview.overlays[0] === last));
  await click('Undo photo edit');
  assert.deepEqual(fixture.committed.at(-1).layers, [initial]);
});
