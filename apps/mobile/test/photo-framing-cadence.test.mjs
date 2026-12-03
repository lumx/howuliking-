import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { centeredPhotoFrame, frameRectangles, homePosterCrop } from '../src/photo-framing.ts';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('/photo-framing-editor.tsx', {
  'react-native': `
    export const View = ({children}) => children, Text = () => null, StyleSheet = {},
      useWindowDimensions = () => ({width: 390, height: 840});
    export function Image({style}) {
      if (style?.transform) { fixture.transform = style.transform; fixture.photoStyle = style; }
      return null;
    }
    Image.getSize = async () => ({width: 1200, height: 1000});`,
  'react-native-gesture-handler': `
    export const GestureDetector = ({children}) => children, ScrollView = GestureDetector,
      usePanGesture = ({enabled, onUpdate}) => { fixture.panEnabled = enabled; fixture.pan = onUpdate; },
      usePinchGesture = ({onUpdate}) => { fixture.pinch = onUpdate; },
      useRotationGesture = ({onUpdate}) => { fixture.twist = onUpdate; },
      useTapGesture = ({onActivate}) => { fixture.tap = onActivate; },
      useSimultaneousGestures = () => ({});`,
  'react-native-safe-area-context': 'export const useSafeAreaInsets = () => ({left: 0, right: 0});',
  'react-native-svg': `
    export default ({children}) => children;
    export const Path = ({d, stroke}) => { if (stroke) fixture.outline = d; return null; };`,
  '@/components/ui': `
    export const Screen = ({children}) => children, ActionFooter = Screen, ButtonRow = Screen,
      Header = () => null, Notice = () => null,
      Segments = ({onChange}) => { fixture.selectView = onChange; return null; },
      useContentWidth = () => ({availableWidth: 358}), useFooterLayout = () => ({scrollFooter: false});
    export const Button = props => { fixture.buttons.set(props.label, props); return null; };`,
  '@shopify/react-native-skia': 'export const Canvas = ({children}) => children, Picture = () => null;',
  'expo-crypto': 'export const randomUUID = () => "layer";',
  '@/components/action-row': 'export const ChoiceRow = () => null;',
  '@/components/dialog': 'export const Dialog = ({children}) => children, DialogPrompt = props => { fixture.prompt = props; return null; };',
  '@/components/gallery-art': 'export const GalleryBack = () => null, Sticker = () => null;',
  '@/photo-overlays': `export * from ${JSON.stringify(import.meta.resolve('../src/photo-overlays.ts'))};`,
  '@/render-photo-overlays': 'export const photoOverlayPicture = () => ({dispose() {}});',
  '@/components/photo-progress-bar': 'export const PhotoProgressBar = () => null;',
  '@/photo-framing': `export * from ${JSON.stringify(import.meta.resolve('../src/photo-framing.ts'))};`,
  '@/theme': 'export const themedStyles = () => () => ({}), radius = {}, spacing = {md: 16}, typography = {};',
});

const { PhotoFramingEditor } = await import('../src/components/photo-framing-editor.tsx');
const initialFrame = centeredPhotoFrame('fixture', 'wide');
const twist = Math.PI / 18;
globalThis.requestAnimationFrame = () => { throw new Error('Expected the test frame scheduler'); };
globalThis.cancelAnimationFrame = () => { throw new Error('Expected the test frame scheduler'); };

async function openEditor(t) {
  globalThis.fixture = { buttons: new Map() };
  const callbacks = new Map();
  let next = 0;
  t.mock.method(globalThis, 'requestAnimationFrame', callback => {
    const id = next++;
    callbacks.set(id, callback);
    return id;
  });
  t.mock.method(globalThis, 'cancelAnimationFrame', id => callbacks.delete(id));
  const mounted = await mountProvider(PhotoFramingEditor, () => null, {
    uri: 'file:///fixture.jpg',
    initialFrame,
    busy: false,
    onCancel() {},
    onApply: (frame, layers) => { fixture.applied = frame; fixture.layers = layers; },
  });
  return { mounted, callbacks };
}

test('photo framing batches gestures by display frame and applies input before a pending redraw', async (t) => {
  const { mounted, callbacks } = await openEditor(t);
  try {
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
  } finally { await mounted.close(); }
});

test('text layers move independently of the photo crop and save with the frame', async (t) => {
  const { mounted } = await openEditor(t);
  try {
    assert.equal(fixture.buttons.has('Zoom out'), false);
    await act(async () => fixture.buttons.get('Text').onPress());
    await act(async () => fixture.prompt.onSubmit('Pizza night'));
    await act(async () => fixture.pan({ changeX: 18, changeY: -10 }));
    await act(async () => fixture.buttons.get('Use this frame').onPress());
    assert.deepEqual(fixture.applied, initialFrame);
    assert.equal(fixture.layers[0].text, 'Pizza night');
    assert.ok(fixture.layers[0].x > 0.5);
    assert.ok(fixture.layers[0].y < 0.5);
  } finally { await mounted.close(); }
});

test('reset and unmount discard a queued redraw', async (t) => {
  const { mounted, callbacks } = await openEditor(t);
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

test('switching round previews keeps the edited photo fixed and shows the actual crops', async (t) => {
  const { mounted, callbacks } = await openEditor(t);
  const rect = () => {
    const [x, y, width, height] = fixture.outline.match(/-?\d+(?:\.\d+)?/g).map(Number);
    return { x, y, width, height };
  };
  try {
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
  } finally { await mounted.close(); }
});
