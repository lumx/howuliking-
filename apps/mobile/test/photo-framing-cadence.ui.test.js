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
      useRotationGesture = ({onUpdate, onFinalize}) => { fixture.twist = onUpdate; fixture.finish = onFinalize; },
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

jest.doMock('react-native-worklets', () => ({ scheduleOnRN: fn => fn() }));
jest.doMock('react-native-reanimated', () => ({
  __esModule: true,
  default: { Image: ({style}) => { fixture.placement = style[1]; return null; } },
  useSharedValue(initial) {
    const value = require('react').useRef(initial);
    return { get: () => value.current, set: next => { value.current = next; } };
  },
  useAnimatedStyle: fn => fn,
}));

const { AvatarEditor } = require('../src/features/photos/avatar-editor.tsx');
const initialFrame = centeredPhotoFrame('fixture');
const twist = Math.PI / 18;

async function openEditor() {
  globalThis.fixture = { buttons: new Map() };
  return mountProvider(AvatarEditor, () => null, {
    uri: 'file:///fixture.jpg', initialFrame, onCancel() {},
    onApply: frame => { fixture.applied = frame; },
  });
}

test('avatar motion updates placement without React renders and applies the final delta before commit', async () => {
  const screen = await openEditor();
  try {
    const placement = fixture.placement;
    assert.deepEqual(placement().transform, [{ rotate: '0deg' }]);
    for (let i = 0; i < 3; i++) fixture.twist({ rotationChange: twist, anchorX: 179, anchorY: 168 });
    fixture.pinch({ scaleChange: 1.2, focalX: 179, focalY: 168 });
    fixture.pan({ changeX: 8, changeY: 15 });
    assert.equal(fixture.placement, placement);
    assert.deepEqual(placement().transform, [{ rotate: '30deg' }]);
    fixture.twist({ rotationChange: twist, anchorX: 179, anchorY: 168 });
    fixture.buttons.get('Use this photo').onPress();
    assert.equal(fixture.applied.tilt, 40);
    assert.equal(fixture.applied.thumbZoom, 1.2);
    await act(async () => fixture.finish());
    assert.deepEqual(fixture.placement().transform, [{ rotate: '40deg' }]);
  } finally { await screen.close(); }
});

test('a late gesture finalization cannot undo reset', async () => {
  const screen = await openEditor();
  try {
    fixture.twist({ rotationChange: twist, anchorX: 179, anchorY: 168 });
    await act(async () => fixture.buttons.get('Reset').onPress());
    await act(async () => fixture.finish());
    fixture.buttons.get('Use this photo').onPress();
    assert.deepEqual(fixture.applied, initialFrame);
  } finally { await screen.close(); }
});
