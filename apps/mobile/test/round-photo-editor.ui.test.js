import assert from 'node:assert/strict';

import { act } from 'react';
import { centeredPhotoFrame } from '../src/photo-framing.ts';
import { isPhotoInk } from '../src/photo-ink.ts';
import { mountProvider } from './mount-provider';

jest.doMock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24 }) }));
jest.doMock("react-native", () => ({ useWindowDimensions: () => ({ height: 800, fontScale: 1 }), Platform: { OS: "android" }, ScrollView: ({children, ref, onLayout}) => {
  fixture.resize = height => onLayout({ nativeEvent: { layout: { height } } });
  ref.current = { scrollTo: value => { fixture.scrolled = value; } };
  return children;
}, View: ({children, ref}) => { if (ref) ref.current = fixture.content; return children; }, Text: () => null, StyleSheet: {hairlineWidth:1}, Pressable: ({children, onPress}) => { fixture.pressPreview = onPress; return children; }, Keyboard: {dismiss() {}} }));
jest.doMock("react-native-gesture-handler", () => ({ GestureHandlerRootView: ({children}) => children, GestureDetector: ({children}) => children, usePanGesture: handlers => { fixture.pan = handlers; }, usePinchGesture: handlers => { fixture.pinch = handlers; }, useRotationGesture: handlers => { fixture.twist = handlers; }, useTapGesture: handlers => { fixture.tap = handlers; }, useExclusiveGestures: () => ({}), useSimultaneousGestures: () => ({}) }));
jest.doMock("@/design-system/ui", () => {
  const Button = props => { fixture.buttons.set(props.accessibilityLabel ?? props.label, props); return null; },
      IconButton = Button, Input = props => { fixture.input = props; return null; },
      RowGroup = ({children}) => children,
      Segments = ({options,onChange}) => { fixture.segments.set(options[0].key, onChange); return null; },
      useSelectionColors = () => ({}), useContentWidth = () => ({availableWidth:360,textWidth:360});
  return {
    GalleryIcon: () => null, Screen: RowGroup,
    ScreenModal: ({children, onRequestClose}) => { fixture.closeTool = onRequestClose; return children; },
    KeyboardLayout: ({children, keyboardVerticalOffset}) => { fixture.keyboardOffset = keyboardVerticalOffset; return children; },
    ButtonRow: RowGroup, ActionFooter: ({children, pinned}) => {
      if (pinned) fixture.footer = children.props.children[1].props;
      return children;
    }, Dialog: ({children, visible}) => visible === false ? null : children,
    ChoiceRow: () => null,
    useKeyboardVisible: () => false,
    Button, IconButton, Input, RowGroup, Segments, useSelectionColors, useContentWidth };
});
jest.doMock("@/features/photos/crop-preview", () => ({ usePhotoSize: () => ({dimensions: {width:1200,height:800}}), CropPreview: props => { fixture.previews.push(props); return null; } }));
jest.doMock("@/render-photo-overlays", () => ({ photoOverlayAt: (layers, _, point) => layers.findLast(layer =>
      Math.hypot(layer.x - point.x, layer.y - point.y) < 0.06) }));
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens/semantic"), themedStyles: () => () => ({}), spacing: { md: 16 }, radius: {}, typography: {} }));
jest.doMock("expo-crypto", () => ({ randomUUID: jest.requireActual("node:crypto").randomUUID }));

const { RoundPhotoEditor } = require('../src/features/rounds/round-photo-editor.tsx');
const frame = centeredPhotoFrame('fixture', 'wide');

async function open(initiallyCollapsed = false, initialFrame = frame, onEditingChange) {
  globalThis.fixture = { buttons: new Map(), segments: new Map(), previews: [], committed: [], interaction: [], photoChanges: 0 };
  const frames = new Map();
  let next = 0;
  jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => {
    frames.set(++next, callback);
    return next;
  });
  jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(id => frames.delete(id));
  await mountProvider(RoundPhotoEditor, () => null, {
    uri: 'file:///fixture.jpg', initialFrame, initiallyCollapsed, onEditingChange,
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
  const redraw = await open();
  await click('Change photo');
  assert.ok(fixture.buttons.has('Take photo'));
  const change = fixture.buttons.get('Choose photo');
  assert.equal(change.testID, 'draft-choose-photo');
  assert.equal(change.variant, 'secondary');
  await click('Choose photo');
  redraw();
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
  await click('More photo tools');
  assert.equal(fixture.buttons.has('Take photo'), false);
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
    fixture.previews.length = 0;
    fixture.footer = undefined;
    await act(async () => start.onPress());
    assert.equal(fixture.footer.label, 'Done');
    assert.equal(fixture.buttons.get('Cancel').onPress, fixture.closeTool);
    assert.notEqual(fixture.footer.onPress, fixture.closeTool);
    assert.equal(fixture.keyboardOffset, 24);
    assert.equal(fixture.previews.length, 1);
    assert.ok(fixture.buttons.has('Done'));
    assert.equal(fixture.buttons.has('Change photo'), false);
    await click('Done');
    assert.equal(fixture.buttons.has('Done framing'), false);
    assert.ok(fixture.buttons.has('More photo tools'));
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

test('drawing updates only the canvas, then Done restores both crops with the stroke and Undo history', async () => {
  const redraw = await open();
  await click('Draw on photo');
  await act(async () => fixture.segments.get('pen')('arrow'));
  await act(async () => {
    fixture.pan.onBegin({ x: 90, y: 80 });
    fixture.pan.onActivate({ x: 91, y: 82 });
    fixture.pan.onUpdate({ x: 160, y: 100 });
    redraw();
  });
  const recent = fixture.previews.at(-1);
  assert.equal(recent.stroke.tool, 'arrow');
  assert.equal(recent.stroke.points.length, 2);
  assert.equal(fixture.footer.disabled, true);
  assert.deepEqual(fixture.committed, []);
  await act(async () => fixture.pan.onFinalize({ x: 180, y: 120, canceled: false }));
  assert.equal(redraw(), 0, 'the final stroke replaces the pending preview');
  assert.deepEqual(fixture.committed, []);
  assert.equal(fixture.footer.disabled, false);
  fixture.previews.length = 0;
  await click('Done');
  const saved = fixture.committed.at(-1);
  assert.equal(fixture.committed.length, 1);
  assert.ok(isPhotoInk(saved.frame.ink));
  assert.equal(saved.frame.ink.length, 1);
  assert.equal(saved.frame.zoom, frame.zoom);
  assert.deepEqual(fixture.interaction, [true, false]);
  assert.deepEqual(fixture.previews.map(preview => preview.width), [360, 36, 66]);
  assert.ok(fixture.previews.every(preview => preview.frame.ink === saved.frame.ink));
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

test('Back discards the whole uncommitted caption edit', async () => {
  await open();
  await click('Add text to photo');
  assert.equal(fixture.buttons.has('Undo photo edit'), false);
  await act(async () => fixture.input.onChangeText('One'));
  assert.deepEqual(fixture.committed, []);
  await act(async () => fixture.closeTool());
  assert.deepEqual(fixture.committed, []);
  assert.deepEqual(fixture.previews.at(-1).overlays, []);
  assert.equal(fixture.buttons.has('Undo photo edit'), false);
});

test('the text tool scrolls the active caption above Done when the keyboard shrinks the viewport', async () => {
  await open();
  fixture.content = {};
  await click('Add text to photo');
  fixture.input.ref.current = {
    isFocused: () => true,
    measureLayout(relativeTo, done) {
      assert.equal(relativeTo, fixture.content);
      done(0, 435, 280, 48);
    },
  };
  fixture.resize(712);
  assert.equal(fixture.scrolled, undefined);
  fixture.resize(424);
  assert.deepEqual(fixture.scrolled, { y: 75, animated: true });
});

test('Done returns to the composer and keeps the edited caption available to undo', async () => {
  const changes = [];
  await open(true, frame, value => changes.push(value));
  await click('Edit photo');
  assert.equal(fixture.buttons.has('Done editing'), false);
  await click('Add text to photo');
  await act(async () => fixture.input.onChangeText('Encore!'));
  const done = fixture.buttons.get('Done');
  fixture.buttons.clear();
  await act(async () => done.onPress());
  assert.deepEqual(changes, [true, false]);
  assert.deepEqual([...fixture.buttons.keys()], ['Edit photo']);
  assert.equal(fixture.previews.at(-1).overlays[0].text, 'Encore!');
  await click('Edit photo');
  await click('Undo photo edit');
  assert.deepEqual(fixture.committed.at(-1).layers, []);
});
