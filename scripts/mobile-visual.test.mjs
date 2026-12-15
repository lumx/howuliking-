import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { compareDirectories, comparePngBuffers, makeSyntheticPng, parseArgs, prepareLaunchUrl } = require('./mobile-visual.cjs');

function screenshots(t) {
  const root = mkdtempSync(join(tmpdir(), 'mobile-visual-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const baseline = join(root, 'baseline');
  const actual = join(root, 'actual');
  for (const dir of [baseline, actual]) {
    mkdirSync(dir);
    writeFileSync(join(dir, 'gallery.png'), makeSyntheticPng());
  }
  return { baseline, actual, mask_top: 1 };
}

test('comparison rejects the same input directory and protects source images from diff output', t => {
  const inputs = screenshots(t);
  const alias = join(inputs.baseline, '..', 'alias');
  symlinkSync(inputs.baseline, alias, 'dir');
  assert.throws(() => compareDirectories({ ...inputs, actual: alias }), /separate directories/);
  writeFileSync(join(inputs.actual, 'gallery.png'), makeSyntheticPng(true));
  for (const diff_out of [alias, inputs.actual, join(inputs.baseline, 'diffs')]) {
    assert.throws(() => compareDirectories({ ...inputs, diff_out }), /separate directories/);
  }
  assert.deepEqual(readFileSync(join(inputs.baseline, 'gallery.png')), makeSyntheticPng());
  assert.deepEqual(readFileSync(join(inputs.actual, 'gallery.png')), makeSyntheticPng(true));
});

test('a failed stability check cannot be promoted to a passing visual comparison', t => {
  const inputs = screenshots(t);
  writeFileSync(join(inputs.actual, 'manifest.json'), JSON.stringify({
    tool: 'mobile-visual', captures: [{ captures: [{ file: 'gallery.png', stable: false }] }],
  }));
  assert.throws(() => compareDirectories(inputs), /unstable.*gallery\.png/i);
});

test('a missing frame listed in the manifest fails even when both directories lack it', t => {
  const inputs = screenshots(t);
  writeFileSync(join(inputs.baseline, 'manifest.json'), JSON.stringify({
    tool: 'mobile-visual', captures: [{ captures: [{ file: 'dark.png', stable: true }] }],
  }));
  assert.throws(() => compareDirectories(inputs), /missing capture.*dark\.png/i);
});

test('mobile visual comparison ignores the status-bar rows but catches content changes', () => {
  const baseline = makeSyntheticPng(false);
  const unchanged = makeSyntheticPng(false, 42);
  assert.equal(comparePngBuffers(baseline, unchanged, { maskTop: 1, threshold: 0 }).passed, true);

  const changed = makeSyntheticPng(true);
  const result = comparePngBuffers(baseline, changed, { maskTop: 1, threshold: 0 });
  assert.equal(result.passed, false);
  assert.equal(result.mismatchedPixels, 1);
});

test('mobile visual argument parsing keeps dashed options usable', () => {
  const parsed = parseArgs([
    'capture',
    '--platform', 'ios',
    '--appearance', 'both',
    '--stability-interval-ms', '250',
    '--mask-top', '120',
  ]);
  assert.equal(parsed.command, 'capture');
  assert.equal(parsed.options.platform, 'ios');
  assert.equal(parsed.options.appearance, 'both');
  assert.equal(parsed.options.stability_interval_ms, '250');
  assert.equal(parsed.options.mask_top, '120');
});

test('dev-client launch URLs hide launcher overlays without changing normal URLs', () => {
  const launch = prepareLaunchUrl('howuliking-local://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081');
  assert.match(launch, /__expo_disable_auto_launch=1/);
  assert.match(launch, /__expo_disable_fab=1/);
  const normal = 'howuliking-local://gallery';
  assert.equal(prepareLaunchUrl(normal), normal);
});

test('a status bar mask cannot hide the entire screenshot', () => {
  const image = makeSyntheticPng(false);
  assert.throws(() => comparePngBuffers(image, image, { maskTop: 12 }), /leave at least one row/);
});

test('gallery runs use the same scene names as the app and require a local target', () => {
  const { galleryScenes } = require('./mobile-visual.cjs');
  const registry = require('../apps/mobile/dev/scenes.json');
  const options = { gallery_app: 'com.howuliking.app.local' };
  const names = galleryScenes(options);
  assert.deepEqual(names, [...Object.keys(registry), 'component-gallery']);
  assert.ok(names.every(name => /^[a-z-]+$/.test(name)));
  assert.deepEqual(galleryScenes({ scene: 'single' }), ['single']);
  assert.throws(() => galleryScenes({ gallery_app: 'com.howuliking.app' }), /local review/);
  assert.throws(() => galleryScenes({ ...options, scene: 'single' }), /without/);
  assert.throws(() => galleryScenes({ ...options, url: 'app://unrelated' }), /without/);
});

test('capture waits for the current request and clears the cache file even on failure', () => {
  const { showPreview } = require('./mobile-visual.cjs');
  let request;
  let reads = 0;
  let cleanups = 0;
  const control = {
    write: value => { request = value; },
    read: () => ++reads === 1 ? 'ready:stale:home' : 'ready:' + request,
    clear: () => { cleanups++; },
  };
  showPreview(control, 'home');
  assert.match(request, /^[a-f0-9]{16}:home$/);
  assert.equal(reads, 2);
  assert.equal(cleanups, 1);
  control.read = () => { throw new Error('device disconnected'); };
  assert.throws(() => showPreview(control, 'friends'), /device disconnected/);
  assert.equal(cleanups, 2);
});
