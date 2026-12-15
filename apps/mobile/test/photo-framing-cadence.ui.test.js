import assert from 'node:assert/strict';

import { act } from 'react';
import { centeredPhotoFrame } from '../src/photo-framing.ts';
import { mountProvider } from './mount-provider';

jest.doMock("react-native", () => {
  function Image({style}) {
      if (style?.transform) { fixture.transform = style.transform; fixture.photoStyle = style; }
      return null;
    }
  Image.getSize = async () => ({width: 1200, height: 1000});
  return { View: ({children}) => children, Text: () => null, StyleSheet: {}, useWindowDimensions: () => ({width: 390, height: 840}), Image };
});
jest.doMock("react-native-gesture-handler", () => {
  const GestureDetector = ({children}) => children, ScrollView = GestureDetector,
      usePanGesture = ({enabled, onUpdate}) => { fixture.panEnabled = enabled; fixture.pan = onUpdate; },
      usePinchGesture = ({onUpdate}) => { fixture.pinch = onUpdate; },
      useRotationGesture = ({onUpdate}) => { fixture.twist = onUpdate; },
      useSimultaneousGestures = () => ({});
  return { GestureDetector, ScrollView, usePanGesture, usePinchGesture, useRotationGesture, useSimultaneousGestures };
});
jest.doMock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({left: 0, right: 0}) }));
jest.doMock("react-native-svg", () => ({ __esModule: true, default: ({children}) => children, Path: ({d, stroke}) => { if (stroke) fixture.outline = d; return null; } }));
jest.doMock("@/design-system/ui", () => {
  const Screen = ({children}) => children;
  return { Screen, ActionFooter: Screen, ButtonRow: Screen, Header: () => null, Notice: () => null,
    useContentWidth: () => ({availableWidth: 358}), useFooterLayout: () => ({scrollFooter: false}),
    Button: props => { fixture.buttons.set(props.label, props); return null; } };
});
jest.doMock("@shopify/react-native-skia", () => ({ Canvas: ({children}) => children, Picture: () => null }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ GalleryBack: () => null, Sticker: () => null }));
jest.doMock("@/render-photo-overlays", () => ({ photoOverlayPicture: () => ({dispose() {}}), photoOverlayAt: (layers, _, point) => layers.find(l => Math.hypot(l.x - point.x, l.y - point.y) < 0.02) }));
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens/semantic"), themedStyles: () => () => ({}), radius: {}, spacing: {md: 16}, typography: {} }));

const { AvatarEditor } = require('../src/features/photos/avatar-editor.tsx');
const initialFrame = centeredPhotoFrame('fixture');
const twist = Math.PI / 18;
globalThis.requestAnimationFrame = () => { throw new Error('Expected the test frame scheduler'); };
globalThis.cancelAnimationFrame = () => { throw new Error('Expected the test frame scheduler'); };

async function openEditor() {
  globalThis.fixture = { buttons: new Map() };
  const callbacks = new Map();
  let next = 0;
  jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => {
    const id = next++;
    callbacks.set(id, callback);
    return id;
  });
  jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(id => callbacks.delete(id));
  const mounted = await mountProvider(AvatarEditor, () => null, {
    uri: 'file:///fixture.jpg',
    initialFrame,
    onCancel() {},
    onApply: frame => { fixture.applied = frame; },
  });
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
    fixture.buttons.get('Use this photo').onPress();
  });
  assert.equal(callbacks.size, 0);
  assert.equal(fixture.applied.tilt, 40);
  assert.equal(fixture.applied.thumbZoom, 1.2);
  assert.deepEqual(fixture.transform, [{ rotate: '40deg' }]);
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
