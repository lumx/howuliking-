import assert from 'node:assert/strict';

import { act } from 'react';
import { centeredPhotoFrame, frameRectangles, homePosterCrop } from '../src/photo-framing.ts';
import { mountProvider } from './mount-provider';

jest.doMock("react-native", () => {
  function Image({style}) {
      if (style?.transform) { fixture.transform = style.transform; fixture.photoStyle = style; }
      return null;
    }
  Image.getSize = async () => ({width: 1200, height: 1000});
  return { View: ({children}) => children, Text: () => null, StyleSheet: {}, Pressable: props => { fixture.emojiButtons.set(props.accessibilityLabel, props); return null; }, useWindowDimensions: () => ({width: 390, height: 840}), Image };
});
jest.doMock("react-native-gesture-handler", () => {
  const GestureDetector = ({children}) => children, ScrollView = GestureDetector,
      usePanGesture = ({enabled, onUpdate}) => { fixture.panEnabled = enabled; fixture.pan = onUpdate; },
      usePinchGesture = ({onUpdate}) => { fixture.pinch = onUpdate; },
      useRotationGesture = ({onUpdate}) => { fixture.twist = onUpdate; },
      useTapGesture = ({onActivate}) => { fixture.tap = onActivate; },
      useExclusiveGestures = () => ({}),
      useSimultaneousGestures = () => ({});
  return { GestureDetector, ScrollView, usePanGesture, usePinchGesture, useRotationGesture, useTapGesture, useExclusiveGestures, useSimultaneousGestures };
});
jest.doMock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({left: 0, right: 0}) }));
jest.doMock("react-native-svg", () => ({ __esModule: true, default: ({children}) => children, Path: ({d, stroke}) => { if (stroke) fixture.outline = d; return null; } }));
jest.doMock("@/design-system/ui", () => {
  const Screen = ({children}) => children, ActionFooter = Screen, ButtonRow = Screen, RowGroup = Screen,
      Header = () => null, Notice = () => null,
      Segments = ({options, onChange}) => { fixture.segments.set(options[0].key, onChange); return null; },
      useContentWidth = () => ({availableWidth: 358}), useFooterLayout = () => ({scrollFooter: false}),
      useSelectionColors = () => ({fill: '#FFF'});
  return {
    ChoiceRow: () => null,
    Dialog: ({children}) => children, DialogPrompt: props => { fixture.prompt = props; return null; },
    Screen, ActionFooter, ButtonRow, RowGroup, Header, Notice, Segments, useContentWidth, useFooterLayout, useSelectionColors, Button: props => { fixture.buttons.set(props.label, props); return null; } };
});
jest.doMock("@shopify/react-native-skia", () => ({ Canvas: ({children}) => children, Picture: () => null }));
jest.doMock("expo-crypto", () => ({ randomUUID: () => "layer" }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ GalleryBack: () => null, Sticker: () => null }));
jest.doMock("@/render-photo-overlays", () => ({ photoOverlayPicture: () => ({dispose() {}}), photoOverlayAt: (layers, _, point) => layers.find(l => Math.hypot(l.x - point.x, l.y - point.y) < 0.02) }));
jest.doMock("@/features/photos/photo-progress-bar", () => ({ PhotoProgressBar: () => null }));
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens/semantic"), themedStyles: () => () => ({}), radius: {}, spacing: {md: 16}, typography: {} }));

const { PhotoFramingEditor } = require('../src/features/photos/photo-framing-editor.tsx');
const initialFrame = centeredPhotoFrame('fixture', 'wide');
const twist = Math.PI / 18;
globalThis.requestAnimationFrame = () => { throw new Error('Expected the test frame scheduler'); };
globalThis.cancelAnimationFrame = () => { throw new Error('Expected the test frame scheduler'); };

async function openEditor(initialOverlays) {
  globalThis.fixture = { buttons: new Map(), emojiButtons: new Map(), segments: new Map() };
  const callbacks = new Map();
  let next = 0;
  jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => {
    const id = next++;
    callbacks.set(id, callback);
    return id;
  });
  jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(id => callbacks.delete(id));
  const mounted = await mountProvider(PhotoFramingEditor, () => null, {
    uri: 'file:///fixture.jpg',
    initialFrame,
    initialOverlays,
    busy: false,
    onCancel() {},
    onApply: (frame, layers) => { fixture.applied = frame; fixture.layers = layers; },
  });
  fixture.selectView = view => fixture.segments.get('detail')(view);
  return { mounted, callbacks };
}

test('photo framing batches gestures by display frame and applies input before a pending redraw', async () => {
  const { callbacks } = await openEditor();
  assert.deepEqual(fixture.transform, [{ rotate: '0deg' }]);
  await act(async () => {
    for (let i = 0; i < 3; i++) fixture.twist({ rotationChange: twist, anchorX: 179, anchorY: 168 });
    fixture.pinch({ scaleChange: 1.2, focalX: 179, focalY: 168 });
    fixture.pan({ changeX: 8, changeY: 15 });
  });
  assert.equal(callbacks.size, 1);
  assert.deepEqual(fixture.transform, [{ rotate: '0deg' }]);
  const [frameId, redraw] = [...callbacks.entries()][0];
  callbacks.delete(frameId);
  await act(async () => redraw(8.33));
  assert.deepEqual(fixture.transform, [{ rotate: '30deg' }]);

  await act(async () => {
    fixture.twist({ rotationChange: twist, anchorX: 179, anchorY: 168 });
    fixture.buttons.get('Use this frame').onPress();
  });
  assert.equal(callbacks.size, 0);
  assert.equal(fixture.applied.tilt, 40);
  assert.equal(fixture.applied.zoom, initialFrame.zoom * 1.2);
  assert.deepEqual(fixture.transform, [{ rotate: '40deg' }]);
});

test('text can be styled, moved and reopened for editing without changing the photo crop', async () => {
  await openEditor();
  assert.equal(fixture.buttons.has('Zoom out'), false);
  await act(async () => fixture.buttons.get('Text').onPress());
  await act(async () => fixture.prompt.onSubmit('Pizza night'));
  await act(async () => fixture.tap({ x: 179, y: 168 }));
  assert.equal(fixture.prompt.initialValue, 'Pizza night');
  assert.equal(fixture.prompt.autoFocus, true);
  await act(async () => fixture.prompt.onSubmit('Movie night'));
  await act(async () => fixture.buttons.get('Style').onPress());
  await act(async () => {
    fixture.segments.get('label')('italic');
    fixture.segments.get('cream')('rose');
  });
  await act(async () => fixture.buttons.get('Edit text').onPress());
  assert.equal(fixture.prompt.initialValue, 'Movie night');
  await act(async () => fixture.prompt.onSubmit('Movie night!'));
  await act(async () => fixture.pan({ changeX: 18, changeY: -10 }));
  await act(async () => fixture.buttons.get('Use this frame').onPress());
  assert.deepEqual(fixture.applied, initialFrame);
  assert.equal(fixture.layers[0].text, 'Movie night!');
  assert.equal(fixture.layers[0].look, 'italic');
  assert.equal(fixture.layers[0].color, 'rose');
  assert.ok(fixture.layers[0].x > 0.5);
  assert.ok(fixture.layers[0].y < 0.5);
});

test('a saved sticker can be replaced with an emoji in the same position', async () => {
  const placement = { id: 'legacy', x: 0.5, y: 0.5, scale: 1.4, rotation: 20 };
  await openEditor([{ ...placement, kind: 'sticker', sticker: 'star' }]);
  await act(async () => fixture.tap({ x: 179, y: 168 }));
  await act(async () => fixture.buttons.get('Replace sticker').onPress());
  await act(async () => fixture.emojiButtons.get('Fire').onPress());
  await act(async () => fixture.buttons.get('Use this frame').onPress());
  assert.deepEqual(fixture.layers, [{ ...placement, kind: 'emoji', emoji: '🔥' }]);
});

test('reset and unmount discard a queued redraw', async () => {
  const { mounted, callbacks } = await openEditor();
  try {
    await act(async () => fixture.twist({ rotationChange: twist, anchorX: 179, anchorY: 168 }));
    assert.equal(callbacks.size, 1);
    await act(async () => fixture.buttons.get('Reset').onPress());
    assert.equal(callbacks.size, 0);
    assert.deepEqual(fixture.transform, [{ rotate: '0deg' }]);
    await act(async () => fixture.twist({ rotationChange: twist, anchorX: 179, anchorY: 168 }));
    assert.equal(callbacks.size, 1);
  } finally { await mounted.close(); }
  assert.equal(callbacks.size, 0);
});

test('switching round previews keeps the edited photo fixed and shows the actual crops', async () => {
  const { callbacks } = await openEditor();
  const rect = () => {
    const [x, y, width, height] = fixture.outline.match(/-?\d+(?:\.\d+)?/g).map(Number);
    return { x, y, width, height };
  };
  const initialStyle = fixture.photoStyle;
  const opening = rect();
  await act(async () => {
    fixture.pan({ changeX: 35, changeY: -24 });
    fixture.pinch({ scaleChange: 0.8, focalX: 188, focalY: 159 });
    fixture.twist({ rotationChange: twist, anchorX: 179, anchorY: 168 });
    fixture.selectView('thumb');
  });
  assert.equal(callbacks.size, 0);
  const editedStyle = fixture.photoStyle;
  const thumbnailGuide = rect();
  assert.notDeepEqual(editedStyle, initialStyle);
  assert.equal(fixture.panEnabled, false);

  await act(async () => {
    fixture.pan({ changeX: 80, changeY: 50 });
    fixture.selectView('poster');
  });
  assert.deepEqual(fixture.photoStyle, editedStyle);
  const posterGuide = rect();
  await act(async () => fixture.buttons.get('Use this frame').onPress());
  const { detail, thumb } = frameRectangles(1200, 1000, fixture.applied);
  const poster = homePosterCrop(detail, 356);
  const scale = opening.width / detail.width;
  for (const [guide, crop] of [[thumbnailGuide, thumb], [posterGuide, poster]]) {
    assert.ok(Math.abs(guide.x - (opening.x + (crop.x - detail.x) * scale)) < 1e-8);
    assert.ok(Math.abs(guide.y - (opening.y + (crop.y - detail.y) * scale)) < 1e-8);
    assert.ok(Math.abs(guide.width - crop.width * scale) < 1e-8);
    assert.ok(Math.abs(guide.height - crop.height * scale) < 1e-8);
  }

  await act(async () => fixture.selectView('detail'));
  assert.deepEqual(fixture.photoStyle, editedStyle);
  const roundGuide = rect();
  for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(roundGuide[key] - opening[key]) < 1e-8);
  }
  assert.equal(fixture.panEnabled, true);
});
