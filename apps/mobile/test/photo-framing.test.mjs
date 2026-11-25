import assert from 'node:assert/strict';
import test from 'node:test';
import { centeredPhotoFrame, frameRectangles, homePosterCrop, HOME_POSTER_HEIGHT, integerFrameRectangles, panFrame, selectPhotoShape } from '../src/photo-framing.ts';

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

test('choosing Original clears old zoom and keeps the stored thumbnail position', () => {
  const old = { ...centeredPhotoFrame('source', 'portrait'), zoom: 2.5, x: 0.2, y: 0.7, thumbX: 0.9, thumbY: 0.1 };
  assert.equal(selectPhotoShape(old, 'wide').zoom, 2.5);
  const frame = selectPhotoShape(old, 'original');
  const { original, detail, thumb } = integerFrameRectangles(1200, 800, frame);
  assert.deepEqual(detail, original);
  assert.deepEqual(thumb, { x: 360, y: 0, width: 800, height: 800 });
  assert.equal(frame.thumbY, old.thumbY);
});

test('the circular avatar preview and integer square export use the same dragged region', () => {
  const frame = panFrame(centeredPhotoFrame('avatar'), 'thumb', 0, -50, 200, 200, 600, 800);
  const preview = frameRectangles(600, 800, frame).thumb;
  assert.deepEqual(preview, { x: 0, y: 200, width: 600, height: 600 });
  assert.deepEqual(integerFrameRectangles(600, 800, frame).thumb, preview);
});
