import assert from 'node:assert/strict';

import { extendPhotoStroke, isPhotoInk, photoInkPoint } from '../src/photo-ink.ts';
import { photoPlacement } from '../src/photo-framing.ts';

jest.doMock("../assets/illustrations.json", () => ({ __esModule: true, default: { star: "<svg/>" } }));
jest.doMock("@shopify/react-native-skia", () => {
  const record = (name, ...values) => fixture.operations.push([name, ...values]);
  const canvas = new Proxy({}, { get: (_, name) => (...values) => record(name, ...values) });
  const image = { dispose() {} }, picture = { dispose() {} };
  return { ClipOp: { Intersect: 0 }, PaintStyle: { Fill: 0, Stroke: 1 }, StrokeCap: { Round: 1 }, StrokeJoin: { Round: 1 }, TextAlign: { Center: 2 }, FontSlant: { Italic: 1 }, Skia: {
      Color: value => value,
      XYWHRect: (x, y, width, height) => ({x, y, width, height}),
      RRectXY: rect => rect,
      Paint: () => ({ setColor() {}, setStyle() {}, setStrokeWidth() {}, setAntiAlias() {}, setStrokeCap() {}, setStrokeJoin() {},
        setAlphaf: value => record('alpha', value), dispose() {} }),
      PathBuilder: { Make: () => ({
        moveTo: (x, y) => record('moveTo', x, y), lineTo: (x, y) => record('lineTo', x, y),
        detach: () => picture, dispose() {},
      }) },
      PictureRecorder: () => ({ beginRecording: () => canvas, finishRecordingAsPicture: () => picture, dispose() {} }),
      ParagraphBuilder: { Make: () => ({
        pushStyle: style => record('style', style),
        addText: text => record('text', text),
        build: () => ({
          layout() { fixture.layout?.(); }, getHeight: () => 100, getLongestLine: () => 200,
          paint: (_, x, y) => record('caption', x, y), dispose() { record('release'); },
        }),
      }) },
      SVG: { MakeFromString: svg => svg },
      Data: { fromBytes: () => ({ dispose() {} }) },
      Image: { MakeImageFromEncoded: () => image },
      Surface: { MakeOffscreen: () => ({
        getCanvas: () => canvas, flush() {}, makeImageSnapshot: () => image, dispose() {},
      }) },
    } };
});

const { photoOverlayAt, photoOverlayPicture, composeDecoratedPhoto } = require('../src/render-photo-overlays.ts');
const { isPhotoOverlay } = require('../src/photo-overlays.ts');
const detail = { x: 0, y: 0, width: 800, height: 400 };
const layers = [
  { id: 'caption', kind: 'text', text: 'Pizza night', scale: 1, x: 0.5, y: 0.5, rotation: 0 },
  { id: 'sticker', kind: 'sticker', sticker: 'star', scale: 1, x: 0.75, y: 0.25, rotation: 30 },
  { id: 'emoji', kind: 'emoji', emoji: '🍕', scale: 1, x: 0.3, y: 0.2, rotation: 0 },
];

test('the preview paints native captions and emoji and draws saved stickers', () => {
  globalThis.fixture = { operations: [] };
  photoOverlayPicture(layers, detail, detail, detail);
  assert.ok(fixture.operations.some(([name, value]) => name === 'text' && value === 'Pizza night'));
  assert.ok(fixture.operations.some(([name, value]) => name === 'text' && value === '🍕'));
  assert.ok(fixture.operations.some(([name]) => name === 'caption'));
  assert.ok(fixture.operations.some(([name]) => name === 'drawSvg'));
});

test('styled text and emoji are accepted alongside older drafts', () => {
  globalThis.fixture = { operations: [] };
  const styled = { ...layers[0], color: 'rose', look: 'italic' };
  assert.ok([...layers, styled].every(isPhotoOverlay));
  assert.equal(isPhotoOverlay({ ...styled, color: 'transparent' }), false);
  assert.equal(isPhotoOverlay({ ...layers[2], emoji: 'not an emoji' }), false);
  photoOverlayPicture([styled], detail, detail, detail);
  assert.ok(fixture.operations.some(([name, style]) => name === 'style' && style.color === '#ffc1d3' && style.fontStyle.slant === 1));
  assert.ok(!fixture.operations.some(([name]) => name === 'drawRRect'));
});

test('hit testing uses the visible rotated caption bounds and prefers the top layer', () => {
  globalThis.fixture = { operations: [] };
  const captions = [layers[0], { ...layers[0], id: 'rotated', rotation: 90 }];
  assert.equal(photoOverlayAt(captions, detail, { x: 0.5, y: 0.5 }, 0)?.id, 'rotated');
  assert.equal(photoOverlayAt(captions, detail, { x: 0.55, y: 0.5 }, 0)?.id, 'caption');
  assert.equal(photoOverlayAt(captions, detail, { x: 0.5, y: 0.6 }, 0)?.id, 'rotated');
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

test('source-relative ink follows rotation and the same drawing is rendered into the thumbnail JPEG', () => {
  const size = { width: 160, height: 160 };
  const crop = { x: 200, y: 0, width: 400, height: 400 };
  const frame = { tilt: 90 };
  const placement = photoPlacement(detail, frame, crop, size);
  const from = photoInkPoint({ x: 80, y: 112 }, placement);
  const end = photoInkPoint({ x: 112, y: 80 }, placement);
  const stroke = extendPhotoStroke({ tool: 'arrow', color: 'yellow', width: 0.01, points: [from] }, end);
  assert.deepEqual(from, { x: 0.1, y: 0 });
  assert.deepEqual(end, { x: 0, y: -0.1 });
  assert.equal(isPhotoInk([stroke]), true);
  assert.equal(isPhotoInk([{ ...stroke, color: 'transparent' }]), false);
  globalThis.fixture = { operations: [] };
  composeDecoratedPhoto(new Uint8Array(), [], detail, crop, size, { strokes: [stroke], placement });
  assert.ok(fixture.operations.some(([name, x, y]) => name === 'translate' && x === 80 && y === 80));
  assert.ok(fixture.operations.some(([name, angle]) => name === 'rotate' && angle === 90));
  assert.equal(fixture.operations.filter(([name]) => name === 'lineTo').length, 3);
  assert.ok(fixture.operations.some(([name]) => name === 'drawPath'));
});

test('dragging a stack reuses its paragraphs and releases them at the end of the gesture', () => {
  globalThis.fixture = { operations: [] };
  const { prepareOverlayArtwork } = require('../src/render-photo-overlays');
  const prepared = prepareOverlayArtwork(layers, detail);
  for (let frame = 0; frame < 60; frame++) {
    const moved = layers.map(layer => ({ ...layer, x: layer.x + frame / 600, rotation: frame }));
    photoOverlayPicture(moved, detail, detail, detail, 'caption', undefined, prepared).dispose();
  }
  assert.equal(fixture.operations.filter(([op]) => op === 'text').length, 2);
  assert.equal(fixture.operations.filter(([op]) => op === 'caption').length, 120);
  prepared.dispose();
  assert.equal(prepared.items.size, 0);
  assert.equal(fixture.operations.filter(([op]) => op === 'release').length, 2);
});

test('preparing repeated layer ids releases replaced artwork and is idempotent', () => {
  globalThis.fixture = { operations: [] };
  const { prepareOverlayArtwork } = require('../src/render-photo-overlays');
  const prepared = prepareOverlayArtwork([layers[0], { ...layers[0], text: 'Replacement' }], detail);
  assert.equal(prepared.items.size, 1);
  assert.equal(fixture.operations.filter(([op]) => op === 'release').length, 1);
  prepared.dispose();
  prepared.dispose();
  assert.equal(fixture.operations.filter(([op]) => op === 'release').length, 2);
  assert.equal(prepared.items.size, 0);
});

test('failed caption layout releases the current and previously prepared paragraphs', () => {
  const { prepareOverlayArtwork } = require('../src/render-photo-overlays');
  let layouts = 0;
  globalThis.fixture = { operations: [], layout() {
    if (++layouts === 2) throw new Error('layout failed');
  } };
  assert.throws(() => prepareOverlayArtwork(layers, detail), /layout failed/);
  assert.equal(fixture.operations.filter(([op]) => op === 'release').length, 2);
});
