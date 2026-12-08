import assert from 'node:assert/strict';
import test from 'node:test';
import { registerProvider } from './provider-fixture.mjs';

const fixture = globalThis.preparedPhotoFixture = {
  renders: [],
  jpeg: undefined,
};
registerProvider('prepare-photo.ts', {
  'expo-crypto': 'export const randomUUID = () => "photo"',
  'expo-file-system': 'export class File { async write(bytes) { this.bytes = bytes; } } export const Paths = { cache: "/cache" }',
  'expo-image-manipulator': `export const ImageManipulator = { manipulate(uri, bounds) {
    preparedPhotoFixture.bounds = bounds;
    const size = uri === 'file:///panorama' ? { width: 1440, height: 80 } : { width: 1440, height: 960 };
    return { async renderAsync() { return { ...size, release() {} }; }, release() {} };
  } };`,
  '@/render-framed-jpeg': `export async function renderFramedJpeg(_, placement, quality) {
    preparedPhotoFixture.renders.push([placement.width, placement.height, quality]);
    return preparedPhotoFixture.jpeg;
  }`,
  '@/photo-framing': 'export * from ' + JSON.stringify(new URL('../src/photo-framing.ts', import.meta.url).href),
  '@/photo-ink': 'export const isPhotoInk = () => false',
});
const { preparePhoto, PhotoPreparationError } = await import('../src/prepare-photo.ts');

const soi = [0xff, 0xd8], eoi = [0xff, 0xd9], sos = [0xff, 0xda, 0, 2];
const jfif = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
const scan = [0x12, 0xff, 0, 0x34, 0xff, 0xd0, 0x56];
const clean = Uint8Array.of(...soi, ...jfif, ...sos, ...scan, ...eoi);

test('round exports a smaller detail and keeps clean JPEG bytes without copying', async () => {
  fixture.jpeg = clean;
  fixture.renders = [];
  const { file, thumbnail } = await preparePhoto('file:///source', 'ROUND');
  assert.deepEqual(fixture.bounds, { maxWidth: 1440, maxHeight: 1440 });
  assert.deepEqual(fixture.renders, [[1344, 896, 0.88], [160, 160, 0.82]]);
  assert.equal(file.bytes, clean);
  assert.equal(thumbnail.bytes, clean);
});

test('a valid panoramic draft can still meet the 80 pixel minimum', async () => {
  fixture.jpeg = clean;
  fixture.renders = [];
  await preparePhoto('file:///panorama', 'ROUND');
  assert.deepEqual(fixture.renders, [[1440, 80, 0.88], [80, 80, 0.82]]);
});

test('metadata removal preserves both scans, stuffing, restart markers and color information', async () => {
  const app = [0xff, 0xe1, 0, 4, 0x45, 0x78];
  const comment = [0xff, 0xfe, 0, 4, 0x6f, 0x6b];
  const secondScan = [0x61, 0x62];
  fixture.jpeg = Uint8Array.of(...soi, ...app, ...jfif, ...sos, ...scan, ...comment, ...sos, ...secondScan, ...eoi);
  const { file } = await preparePhoto('file:///source', 'AVATAR');
  assert.deepEqual(file.bytes, Uint8Array.of(...soi, ...jfif, ...sos, ...scan, ...sos, ...secondScan, ...eoi));
});

test('a JPEG with data after the end marker still fails preparation', async () => {
  fixture.jpeg = Uint8Array.of(...clean, 0);
  await assert.rejects(preparePhoto('file:///source', 'AVATAR'), PhotoPreparationError);
});
