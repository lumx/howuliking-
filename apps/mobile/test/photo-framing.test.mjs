import assert from 'node:assert/strict';
import test from 'node:test';
import {
  centeredPhotoFrame, frameRectangles, homePosterCrop, HOME_POSTER_HEIGHT, integerFrameRectangles,
  isPhotoFrame, panFrame, photoSizeAfterRotation, rotatePhotoFrame, zoomPhotoFrame,
} from '../src/photo-framing.ts';

test('the default frame keeps the whole source and centers a square thumbnail inside it', () => {
  const frame = centeredPhotoFrame('source');
  const rectangles = frameRectangles(1200, 800, frame);
  assert.deepEqual(rectangles.detail, { x: 0, y: 0, width: 1200, height: 800 });
  assert.deepEqual(rectangles.thumb, { x: 200, y: 0, width: 800, height: 800 });
});

test('odd source dimensions produce integer, square export bounds', () => {
  const frame = { ...centeredPhotoFrame('source'), shape: 'wide', x: 0.63, y: 0.41, thumbX: 0.82, thumbY: 0.17 };
  const { detail, thumb } = integerFrameRectangles(121, 81, frame);
  assert.deepEqual(detail, { x: 0, y: 6, width: 121, height: 67 });
  assert.deepEqual(thumb, { x: 44, y: 6, width: 67, height: 67 });
  assert.equal(Number.isInteger(detail.x), true);
  assert.equal(Number.isInteger(detail.y), true);
  assert.equal(Number.isInteger(detail.width), true);
  assert.equal(Number.isInteger(detail.height), true);
  assert.equal(thumb.width, thumb.height);
  assert.ok(thumb.x >= detail.x && thumb.y >= detail.y);
  assert.ok(thumb.x + thumb.width <= detail.x + detail.width);
  assert.ok(thumb.y + thumb.height <= detail.y + detail.height);
});

test('dragging cannot move a crop outside its source parent', () => {
  const frame = { ...centeredPhotoFrame('source'), shape: 'square', zoom: 2 };
  const moved = panFrame(frame, 'detail', 10_000, -10_000, 400, 267, 1200, 800);
  assert.equal(moved.x, 0);
  assert.equal(moved.y, 1);
  const thumb = panFrame({ ...centeredPhotoFrame('source'), shape: 'wide' }, 'thumb', -10_000, 10_000, 400, 400, 1200, 800);
  assert.equal(thumb.thumbX, 1);
  assert.equal(thumb.thumbY, 0.5);
});

test('Home shows a centered 150-point cover crop of the round photo independently of the thumbnail', () => {
  const frame = { ...centeredPhotoFrame('source', 'portrait'), x: 1, thumbY: 0 };
  const { detail, thumb } = frameRectangles(800, 1000, frame);
  const posterWidth = 368;
  const crop = homePosterCrop(detail, posterWidth);
  assert.ok(Math.abs(crop.height * posterWidth / crop.width - HOME_POSTER_HEIGHT) < 1e-6);
  assert.equal(crop.x, detail.x);
  assert.ok(Math.abs(detail.y + detail.height / 2 - crop.y - crop.height / 2) < 1e-6);
  assert.ok(thumb.y < crop.y);
  assert.deepEqual(homePosterCrop(frameRectangles(800, 1000, { ...frame, thumbY: 1 }).detail, posterWidth), crop);
});

test('stored frames with no rotation or thumbnail zoom retain their geometry', () => {
  const frame = { ...centeredPhotoFrame('source', 'portrait'), zoom: 2.5, x: 0.2, y: 0.7, thumbX: 0.9, thumbY: 0.1 };
  assert.equal(isPhotoFrame(frame), true);
  const { detail, thumb } = integerFrameRectangles(1200, 800, frame);
  assert.equal(detail.height, 320);
  assert.equal(thumb.width, detail.width);
  assert.equal(thumb.y, detail.y + 6);
  assert.equal(isPhotoFrame({ ...frame, rotation: 45 }), false);
  assert.equal(isPhotoFrame({ ...frame, thumbZoom: 4 }), false);
});

test('the circular avatar preview and integer square export use the same dragged region', () => {
  const frame = panFrame(centeredPhotoFrame('avatar'), 'thumb', 0, -50, 200, 200, 600, 800);
  const preview = frameRectangles(600, 800, frame).thumb;
  assert.deepEqual(preview, { x: 0, y: 200, width: 600, height: 600 });
  assert.deepEqual(integerFrameRectangles(600, 800, frame).thumb, preview);
});

test('rotation follows the framed subject and swaps width and height at quarter turns', () => {
  const size = { width: 1200, height: 800 };
  const frame = { ...centeredPhotoFrame('source'), zoom: 2, x: 0.25, y: 0.75, thumbZoom: 2 };
  const originalCrop = integerFrameRectangles(size.width, size.height, frame);
  const turned = rotatePhotoFrame(frame);
  const rotatedSize = photoSizeAfterRotation(size, turned.rotation);
  assert.deepEqual(rotatedSize, { width: 800, height: 1200 });
  const rotatedCrop = integerFrameRectangles(rotatedSize.width, rotatedSize.height, turned);
  for (const view of ['detail', 'thumb']) {
    const { x, y, width, height } = originalCrop[view];
    assert.deepEqual(rotatedCrop[view], { x: size.height - y - height, y: x, width: height, height: width });
  }
  const fullTurn = [0, 1, 2, 3].reduce(rotatePhotoFrame, frame);
  assert.deepEqual(fullTurn, { ...frame, rotation: 0 });
});

test('thumbnail zoom keeps the pinch anchor in place without moving the round crop', () => {
  const frame = centeredPhotoFrame('source', 'wide');
  const before = frameRectangles(1200, 800, frame);
  const anchor = { x: 0.25, y: 0.75 };
  const zoomed = zoomPhotoFrame(frame, 'thumb', 2, 1200, 800, anchor);
  const after = frameRectangles(1200, 800, zoomed);
  assert.deepEqual(after.detail, before.detail);
  assert.ok(Math.abs(after.thumb.x + after.thumb.width * anchor.x - before.thumb.x - before.thumb.width * anchor.x) < 1e-6);
  assert.ok(Math.abs(after.thumb.y + after.thumb.height * anchor.y - before.thumb.y - before.thumb.height * anchor.y) < 1e-6);
  assert.equal(zoomPhotoFrame(zoomed, 'thumb', 100, 1200, 800).thumbZoom, 3);
  assert.equal(zoomPhotoFrame(zoomed, 'thumb', 0.01, 1200, 800).thumbZoom, 1);
});
