import assert from 'node:assert/strict';
import test from 'node:test';
import { registerProvider } from './provider-fixture.mjs';

registerProvider('/render-photo-overlays.ts', {
  '../assets/illustrations.json': 'export default { star: "<svg/>" };',
  '@shopify/react-native-skia': `
    export const ClipOp = { Intersect: 0 }, PaintStyle = { Stroke: 1 }, TextAlign = { Center: 2 };
    const record = (name, ...values) => fixture.operations.push([name, ...values]);
    const canvas = new Proxy({}, { get: (_, name) => (...values) => record(name, ...values) });
    const image = { dispose() {} }, picture = { dispose() {} };
    export const Skia = {
      Color: value => value,
      XYWHRect: (x, y, width, height) => ({x, y, width, height}),
      RRectXY: rect => rect,
      Paint: () => ({ setColor() {}, setStyle() {}, setStrokeWidth() {}, dispose() {} }),
      PictureRecorder: () => ({ beginRecording: () => canvas, finishRecordingAsPicture: () => picture, dispose() {} }),
      ParagraphBuilder: { Make: () => ({
        pushStyle() {},
        addText: text => record('text', text),
        build: () => ({
          layout() {}, getHeight: () => 100, getLongestLine: () => 200,
          paint: (_, x, y) => record('caption', x, y), dispose() {},
        }),
      }) },
      SVG: { MakeFromString: svg => svg },
      Data: { fromBytes: () => ({ dispose() {} }) },
      Image: { MakeImageFromEncoded: () => image },
      Surface: { MakeOffscreen: () => ({
        getCanvas: () => canvas, flush() {}, makeImageSnapshot: () => image, dispose() {},
      }) },
    };`,
});

const { photoOverlayPicture, composeDecoratedPhoto } = await import('../src/render-photo-overlays.ts');
const detail = { x: 0, y: 0, width: 800, height: 400 };
const layers = [
  { id: 'caption', kind: 'text', text: 'Pizza night', scale: 1, x: 0.5, y: 0.5, rotation: 0 },
  { id: 'sticker', kind: 'sticker', sticker: 'star', scale: 1, x: 0.75, y: 0.25, rotation: 30 },
];

test('the preview paints captions with the native builder and draws the sticker', () => {
  globalThis.fixture = { operations: [] };
  photoOverlayPicture(layers, detail, detail, detail);
  assert.ok(fixture.operations.some(([name, value]) => name === 'text' && value === 'Pizza night'));
  assert.ok(fixture.operations.some(([name]) => name === 'caption'));
  assert.ok(fixture.operations.some(([name]) => name === 'drawSvg'));
});

test('thumbnail export projects the same detail layers onto the crop', () => {
  globalThis.fixture = { operations: [] };
  const crop = { x: 200, y: 0, width: 400, height: 400 };
  composeDecoratedPhoto(new Uint8Array(), layers, detail, crop, { width: 160, height: 160 });
  assert.ok(fixture.operations.some(([name, x, y]) => name === 'translate' && x === -200 && y === 0));
  assert.ok(fixture.operations.some(([name, x, y]) => name === 'translate' && x === 400 && y === 200));
  assert.ok(fixture.operations.some(([name]) => name === 'drawImage'));
  assert.ok(fixture.operations.some(([name]) => name === 'drawPicture'));
});
