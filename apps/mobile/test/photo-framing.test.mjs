import assert from 'node:assert/strict';
import test from 'node:test';
import {
  centeredPhotoFrame, exportSize, frameRectangles, homePosterCrop, HOME_POSTER_HEIGHT,
  isPhotoFrame, photoPlacement, photoSizeAfterRotation, transformPhotoFrame,
} from '../src/photo-framing.ts';

const source = { width: 1200, height: 800 };
const base = centeredPhotoFrame('source');
const rects = frame => frameRectangles(source.width, source.height, frame);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test('old drafts retain their detail, quarter turn and independent thumbnail', () => {
  assert.deepEqual(rects(base).detail, { x: 0, y: 0, ...source });
  assert.deepEqual(rects(base).thumb, { x: 200, y: 0, width: 800, height: 800 });
  const old = { ...base, shape: 'portrait', zoom: 2.5, x: 0.2, y: 0.7, thumbX: 0.9, thumbY: 0.1, rotation: 90 };
  assert.ok(isPhotoFrame(old));
  const oriented = photoSizeAfterRotation(source, old.rotation);
  assert.deepEqual(oriented, { width: 800, height: 1200 });
  const { detail, thumb } = frameRectangles(oriented.width, oriented.height, old);
  assert.equal(detail.height, 400);
  assert.equal(detail.width, 320);
  assert.equal(thumb.y, detail.y + 8);
  assert.equal(photoPlacement(source, old, detail, detail).degrees, 90);
});

test('pinch, translation and rotation keep the same subject under the moving midpoint', () => {
  const from = { x: 0.33, y: 0.6 }, to = { x: 0.46, y: 0.65 };
  const frame = transformPhotoFrame(base, 'detail', source, 0.4, 33, from, to);
  assert.ok(isPhotoFrame(JSON.parse(JSON.stringify(frame))));
  const crop = rects(frame).detail;
  assert.equal(crop.width, 3000);
  const output = { width: 600, height: 400 };
  const placement = photoPlacement(source, frame, crop, output);
  const radians = 33 * Math.PI / 180;
  const x = (from.x - 0.5) * placement.drawWidth, y = (from.y - 0.5) * placement.drawHeight;
  close(placement.centerX + x * Math.cos(radians) - y * Math.sin(radians), to.x * output.width);
  close(placement.centerY + x * Math.sin(radians) + y * Math.cos(radians), to.y * output.height);
  const back = transformPhotoFrame(frame, 'detail', source, 2.5, -33, to, from);
  close(rects(back).detail.x, 0);
  close(rects(back).detail.y, 0);
  assert.equal(back.tilt, 0);
});

test('detail zoom can leave margins and both zoom limits survive repeated gestures', () => {
  const tiny = transformPhotoFrame(base, 'detail', source, 0.001, -35);
  assert.equal(tiny.zoom, 0.1);
  const large = transformPhotoFrame(tiny, 'detail', source, 1000, -160);
  assert.equal(large.zoom, 3);
  assert.equal(large.tilt, 165);
  assert.ok(isPhotoFrame(large));
  for (const invalid of [{ tilt: NaN }, { offset: { x: Infinity, y: 0 } }, { zoom: 0 }, { thumbZoom: 4 }]) {
    assert.equal(isPhotoFrame({ ...base, ...invalid }), false);
  }
});

test('thumbnail pinch and pan stay inside the composed detail, including its margins', () => {
  const initial = transformPhotoFrame(centeredPhotoFrame('source', 'wide'), 'detail', source, 0.35, 44);
  const frame = transformPhotoFrame(initial, 'thumb', source, 2, 0, { x: 0.25, y: 0.7 });
  const a = rects(initial), b = rects(frame);
  assert.deepEqual(a.detail, b.detail);
  close(b.thumb.x + 0.25 * b.thumb.width, a.thumb.x + 0.25 * a.thumb.width);
  close(b.thumb.y + 0.7 * b.thumb.height, a.thumb.y + 0.7 * a.thumb.height);
  const moved = transformPhotoFrame(frame, 'thumb', source, 1, 0, { x: 0, y: 0 }, { x: 20, y: -20 });
  const { detail, thumb } = rects(moved);
  close(thumb.x, detail.x);
  close(thumb.y + thumb.height, detail.y + detail.height);
  assert.deepEqual(homePosterCrop(a.detail, 368), homePosterCrop(detail, 368));
  const poster = homePosterCrop(detail, 368);
  close(poster.height * 368 / poster.width, HOME_POSTER_HEIGHT);
});

test('tiny, panoramic and large inputs all export within the server resolution contract', () => {
  for (const [w, h] of [[1, 1], [16, 9], [31, 57], [1, 12000], [12000, 1], [3000, 4200], [6000, 4000]]) {
    for (const shape of ['wide', 'square', 'original', 'portrait']) {
      for (const zoom of [0.1, 0.65, 1, 3]) {
        const { detail, thumb } = frameRectangles(w, h, { ...base, shape, zoom });
        for (const [crop, limit] of [[detail, 1440], [thumb, 160], [thumb, 256]]) {
          const output = exportSize(crop, limit);
          assert.ok(Math.min(output.width, output.height) >= 80);
          assert.ok(Math.max(output.width, output.height) <= limit);
          if (crop === thumb) assert.equal(output.width, output.height);
        }
      }
    }
  }
});
