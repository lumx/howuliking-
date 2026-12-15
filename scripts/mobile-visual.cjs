#!/usr/bin/env node

/*
 * Local-only native screenshot capture and comparison.
 *
 * This intentionally shells out to the platform tools instead of installing a
 * device automation dependency. It is useful for the local component gallery,
 * but does not start Metro, build an app, or install anything.
 */

const {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
  copyFileSync,
} = require('node:fs');
const { join, relative, resolve, dirname, sep } = require('node:path');
const { tmpdir } = require('node:os');
const { spawnSync } = require('node:child_process');

const { randomBytes } = require('node:crypto');
const scenes = require('../apps/mobile/dev/scenes.json');
const { PNG } = require('pngjs');

// Covers the status bar and the bottom of the Dynamic Island on the review simulator.
const DEFAULT_MASK_TOP = 156;
const DEFAULT_SETTLE_MS = 1500;
const DEFAULT_STABILITY_INTERVAL_MS = 250;
const DEFAULT_STABILITY_RETRIES = 3;
const DEFAULT_TOLERANCE = 0;
const DEFAULT_COMPARE_THRESHOLD = 0.001;
// A busy spinner can change between frames within the same comparison budget.
const DEFAULT_STABILITY_THRESHOLD = DEFAULT_COMPARE_THRESHOLD;
const activeRestorers = new Set();

function usage() {
  return `Usage:
  node scripts/mobile-visual.cjs capture --platform ios|android|both [options]
  node scripts/mobile-visual.cjs compare --baseline DIR --actual DIR [options]
  node scripts/mobile-visual.cjs check

Capture options:
  --appearance light|dark|both   Appearance(s) to capture (default: both)
  --device ID                    iOS UDID or Android serial (default: booted/one emulator)
  --out DIR                      Output directory (required)
  --scene NAME                   Screenshot name (default: component-gallery)
  --gallery-app ID               Capture all examples in a running local gallery
  --url URL                      Optional already-running dev-client/gallery URL
  --settle-ms N                  Wait before the first frame (default: ${DEFAULT_SETTLE_MS})
  --stability-interval-ms N      Delay between stability frames (default: ${DEFAULT_STABILITY_INTERVAL_MS})
  --stability-retries N          Additional stability attempts (default: ${DEFAULT_STABILITY_RETRIES})
  --mask-top N                   Status-bar rows ignored by comparison (default: ${DEFAULT_MASK_TOP})
  --stability-threshold N        Allowed changing pixel ratio (default: ${DEFAULT_STABILITY_THRESHOLD})

Compare options:
  --mask-top N                   Status-bar rows ignored (default: ${DEFAULT_MASK_TOP})
  --threshold N                  Maximum changed pixel ratio (default: ${DEFAULT_COMPARE_THRESHOLD})
  --tolerance N                  Per-channel RGB(A) tolerance (default: ${DEFAULT_TOLERANCE})
  --diff-out DIR                 Write one magenta diff PNG per failed image
`;
}

function parseArgs(argv) {
  const command = argv[0];
  const options = {};
  const positional = [];
  for (let index = 1; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    const key = token.slice(2);
    if (!key) throw new Error('Empty option name');
    if (key === 'help') {
      options.help = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Option --${key} requires a value`);
    }
    options[key.replaceAll('-', '_')] = value;
    index += 1;
  }
  return { command, options, positional };
}

function numberOption(options, name, fallback, { integer = true, minimum = 0, maximum } = {}) {
  const raw = options[name] === undefined ? fallback : Number(options[name]);
  if (!Number.isFinite(raw) || (integer && !Number.isInteger(raw)) || raw < minimum || (maximum !== undefined && raw > maximum)) {
    const bound = maximum === undefined ? `at least ${minimum}` : `between ${minimum} and ${maximum}`;
    throw new Error(`--${name.replaceAll('_', '-')} must be a number ${bound}`);
  }
  return raw;
}

function run(command, args, { encoding = 'utf8', input } = {}) {
  const result = spawnSync(command, args, {
    encoding,
    input,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw new Error(`${command} failed to start: ${result.error.message}`);
  if (result.status !== 0) {
    if (args.some(arg => arg.includes('://'))) throw new Error(`${command} could not open the supplied URL`);
    const stderr = result.stderr ? String(result.stderr).trim() : '';
    const stdout = result.stdout ? String(result.stdout).trim() : '';
    throw new Error(`${command} ${args.join(' ')} failed${stderr ? `: ${stderr}` : stdout ? `: ${stdout}` : ''}`);
  }
  return result.stdout;
}

function sleep(ms) {
  if (ms <= 0) return;
  const shared = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(shared), 0, 0, ms);
}

function requireDirectory(path, label) {
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new Error(`${label} is not a directory: ${path}`);
}

function pngFromBuffer(buffer, label) {
  try {
    return PNG.sync.read(buffer);
  } catch (error) {
    throw new Error(`Invalid PNG ${label}: ${error.message}`);
  }
}

function comparePngBuffers(baselineBuffer, actualBuffer, options = {}) {
  const maskTop = options.maskTop ?? DEFAULT_MASK_TOP;
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
  const threshold = options.threshold ?? DEFAULT_COMPARE_THRESHOLD;
  const baseline = pngFromBuffer(baselineBuffer, 'baseline');
  const actual = pngFromBuffer(actualBuffer, 'actual');
  if (baseline.width !== actual.width || baseline.height !== actual.height) {
    return {
      passed: false,
      reason: `dimensions differ (${baseline.width}x${baseline.height} vs ${actual.width}x${actual.height})`,
      width: baseline.width,
      height: baseline.height,
      comparedPixels: 0,
      mismatchedPixels: 0,
      ratio: 1,
      maxDelta: 255,
    };
  }

  if (maskTop >= baseline.height) throw new Error('--mask-top must leave at least one row to compare');
  const top = Math.max(0, maskTop);
  const comparedPixels = baseline.width * (baseline.height - top);
  let mismatchedPixels = 0;
  let maxDelta = 0;
  const diff = options.diff ? new PNG({ width: baseline.width, height: baseline.height }) : null;

  for (let y = 0; y < baseline.height; y += 1) {
    for (let x = 0; x < baseline.width; x += 1) {
      const offset = (baseline.width * y + x) << 2;
      const masked = y < top;
      let changed = false;
      if (!masked) {
        for (let channel = 0; channel < 4; channel += 1) {
          const delta = Math.abs(baseline.data[offset + channel] - actual.data[offset + channel]);
          if (delta > maxDelta) maxDelta = delta;
          if (delta > tolerance) changed = true;
        }
        if (changed) mismatchedPixels += 1;
      }
      if (diff && changed) {
        diff.data[offset] = 255;
        diff.data[offset + 1] = 0;
        diff.data[offset + 2] = 255;
        diff.data[offset + 3] = 255;
      }
    }
  }

  const ratio = mismatchedPixels / comparedPixels;
  return {
    passed: ratio <= threshold,
    reason: ratio <= threshold ? undefined : `changed pixel ratio ${ratio.toFixed(6)} exceeds ${threshold}`,
    width: baseline.width,
    height: baseline.height,
    comparedPixels,
    mismatchedPixels,
    ratio,
    maxDelta,
    diffBuffer: diff && ratio > threshold ? PNG.sync.write(diff) : undefined,
  };
}

function comparePngFiles(baselinePath, actualPath, options = {}) {
  return comparePngBuffers(readFileSync(baselinePath), readFileSync(actualPath), options);
}

function listPngFiles(root) {
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.png')) files.push(path);
    }
  };
  visit(root);
  return files.sort();
}

function relativePngMap(root) {
  const files = new Map(listPngFiles(root).map((path) => [relative(root, path), path]));
  const manifestPath = join(root, 'manifest.json');
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (manifest.tool === 'mobile-visual') {
      for (const platform of manifest.captures) {
        for (const capture of platform.captures) {
          if (!capture.stable) throw new Error(`Unstable capture: ${capture.file} in ${root}`);
          if (!files.has(capture.file)) throw new Error(`Missing capture: ${capture.file} in ${root}`);
        }
      }
    }
  }
  return files;
}

function requireSeparateDirectories(...paths) {
  const roots = paths.map(path => realpathSync(path) + sep);
  if (roots.some((root, index) => roots.some((other, i) => i !== index && root.startsWith(other)))) {
    throw new Error('Use separate directories for the baseline, actual images and diff output');
  }
}

function compareDirectories(options) {
  if (!options.baseline || !options.actual) throw new Error('compare requires --baseline DIR and --actual DIR');
  const baselineRoot = resolve(options.baseline);
  const actualRoot = resolve(options.actual);
  requireDirectory(baselineRoot, 'Baseline directory');
  requireDirectory(actualRoot, 'Actual directory');
  const diffRoot = options.diff_out ? resolve(options.diff_out) : undefined;
  if (diffRoot) mkdirSync(diffRoot, { recursive: true });
  requireSeparateDirectories(baselineRoot, actualRoot, ...(diffRoot ? [diffRoot] : []));
  const baselineFiles = relativePngMap(baselineRoot);
  const actualFiles = relativePngMap(actualRoot);
  const names = [...new Set([...baselineFiles.keys(), ...actualFiles.keys()])].sort();
  if (names.length === 0) throw new Error('No PNG files found in baseline or actual directory');

  const maskTop = numberOption(options, 'mask_top', DEFAULT_MASK_TOP);
  const threshold = numberOption(options, 'threshold', DEFAULT_COMPARE_THRESHOLD, { integer: false, maximum: 1 });
  const tolerance = numberOption(options, 'tolerance', DEFAULT_TOLERANCE, { maximum: 255 });
  let passed = true;
  for (const name of names) {
    const baselinePath = baselineFiles.get(name);
    const actualPath = actualFiles.get(name);
    if (!baselinePath || !actualPath) {
      passed = false;
      console.log(`FAIL ${name}: ${baselinePath ? 'missing from actual' : 'missing from baseline'}`);
      continue;
    }
    const result = comparePngFiles(baselinePath, actualPath, { maskTop, threshold, tolerance, diff: Boolean(diffRoot) });
    if (!result.passed) passed = false;
    const percent = (result.ratio * 100).toFixed(4);
    console.log(`${result.passed ? 'PASS' : 'FAIL'} ${name}: ${result.mismatchedPixels}/${result.comparedPixels} pixels changed (${percent}%), max delta ${result.maxDelta}${result.reason ? `; ${result.reason}` : ''}`);
    if (diffRoot && result.diffBuffer && !result.passed) {
      const diffPath = join(diffRoot, name);
      mkdirSync(dirname(diffPath), { recursive: true });
      writeFileSync(diffPath, result.diffBuffer);
    }
  }
  if (!passed) throw new Error('Visual comparison failed');
  console.log(`Visual comparison passed: ${names.length} image${names.length === 1 ? '' : 's'}`);
}

function iosAppearance(device) {
  const value = String(run('xcrun', ['simctl', 'ui', device, 'appearance'])).trim().toLowerCase();
  const match = value.match(/\b(light|dark)\b/);
  if (!match) throw new Error(`Could not determine iOS appearance for ${device}: ${value || '(empty)'}`);
  return match[1];
}

function setIosAppearance(device, appearance) {
  run('xcrun', ['simctl', 'ui', device, 'appearance', appearance]);
}

function androidTarget(requested) {
  const serial = requested || process.env.ANDROID_SERIAL;
  if (serial) return serial;
  const output = String(run('adb', ['devices']));
  const devices = output
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([name, state]) => name && state === 'device' && name.startsWith('emulator-'))
    .map(([name]) => name);
  if (devices.length !== 1) throw new Error(`Expected one connected Android emulator; found ${devices.length}. Pass --device emulator-####.`);
  return devices[0];
}

function androidAppearance(device) {
  const value = String(run('adb', ['-s', device, 'shell', 'cmd', 'uimode', 'night'])).trim().toLowerCase();
  const match = value.match(/\b(yes|no|auto)\b/);
  if (!match) throw new Error(`Could not determine Android appearance for ${device}: ${value || '(empty)'}`);
  return match[1] === 'yes' ? 'dark' : match[1] === 'auto' ? 'auto' : 'light';
}

function setAndroidAppearance(device, appearance) {
  const mode = appearance === 'dark' ? 'yes' : appearance === 'light' ? 'no' : 'auto';
  run('adb', ['-s', device, 'shell', 'cmd', 'uimode', 'night', mode]);
}

function prepareLaunchUrl(url) {
  if (!url) return url;
  try {
    const parsed = new URL(url);
    const isDevClient = parsed.hostname === 'expo-development-client'
      || parsed.pathname.includes('expo-development-client');
    if (isDevClient) {
      // Hide development controls for this process without changing saved preferences.
      // These flags affect only the launcher chrome, not the app route.
      parsed.searchParams.set('__expo_disable_auto_launch', '1');
      parsed.searchParams.set('__expo_disable_fab', '1');
      return parsed.toString();
    }
  } catch {
    // Let the platform tool report malformed URLs with its normal diagnostic.
  }
  return url;
}

function launch(platform, device, url) {
  if (!url) return;
  const launchUrl = prepareLaunchUrl(url);
  if (!/^[a-z][a-z0-9+.-]*:\/\/[^'\s]+$/i.test(launchUrl)) throw new Error('Invalid launcher URL');
  if (platform === 'ios') run('xcrun', ['simctl', 'openurl', device, launchUrl]);
  else run('adb', ['-s', device, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${launchUrl}'`]);
}

function captureRaw(platform, device, path) {
  if (platform === 'ios') {
    run('xcrun', ['simctl', 'io', device, 'screenshot', '--type=png', path]);
    return;
  }
  const bytes = run('adb', ['-s', device, 'exec-out', 'screencap', '-p'], { encoding: 'buffer' });
  if (!bytes || bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    throw new Error(`Android screencap did not return a PNG for ${device}`);
  }
  writeFileSync(path, bytes);
}

function captureStable(platform, device, outputPath, options) {
  const scratch = mkdtempSync(join(tmpdir(), 'howuliking-mobile-visual-'));
  try {
    let previousPath;
    for (let attempt = 0; attempt <= options.stabilityRetries; attempt += 1) {
      const currentPath = join(scratch, `frame-${attempt}.png`);
      captureRaw(platform, device, currentPath);
      if (previousPath) {
        const stability = comparePngFiles(previousPath, currentPath, {
          maskTop: options.maskTop,
          threshold: options.stabilityThreshold,
          tolerance: options.tolerance,
        });
        if (stability.passed) {
          copyFileSync(currentPath, outputPath);
          return { stable: true, attempts: attempt + 1, dimensions: `${stability.width}x${stability.height}` };
        }
      }
      previousPath = currentPath;
      if (attempt < options.stabilityRetries) sleep(options.stabilityIntervalMs);
    }
    copyFileSync(previousPath, outputPath);
    const { width, height } = pngFromBuffer(readFileSync(previousPath), previousPath);
    return { stable: false, attempts: options.stabilityRetries + 1, dimensions: `${width}x${height}` };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function galleryScenes(options) {
  if (options.gallery_app === undefined) return [options.scene || 'component-gallery'];
  if (!/^com\.howuliking\.app\.(?:local(?:\.designreview)?|designreview)$/.test(options.gallery_app)) {
    throw new Error('--gallery-app requires a local review build');
  }
  if (options.scene || options.url) throw new Error('Use --gallery-app without --scene or --url');
  return [...Object.keys(scenes), 'component-gallery'];
}

function galleryControl(platform, device, app) {
  const file = 'gallery-preview.txt';
  if (platform === 'ios') {
    const data = run('xcrun', ['simctl', 'get_app_container', device, app, 'data']).trim();
    const path = join(data, 'Library', 'Caches', file);
    return {
      write: request => writeFileSync(path, request),
      read: () => readFileSync(path, 'utf8'),
      clear: () => rmSync(path, { force: true }),
    };
  }
  if (!/^emulator-\d+$/.test(device)) throw new Error('Gallery capture requires an Android emulator');
  const shell = (...args) => run('adb', ['-s', device, 'shell', 'run-as', app, ...args]);
  return {
    write: request => shell('sh', '-c', `'printf %s ${request} > cache/${file}'`),
    read: () => shell('cat', 'cache/' + file),
    clear: () => shell('rm', '-f', 'cache/' + file),
  };
}

function showPreview(control, scene) {
  if (!/^[a-z-][a-z-]*$/.test(scene)) throw new Error('Invalid gallery scene');
  const request = randomBytes(8).toString('hex') + ':' + scene;
  control.write(request);
  try {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      sleep(100);
      if (control.read() === 'ready:' + request) return;
    }
    throw new Error(`The local gallery did not confirm ${scene}. Check the running app and Metro profile.`);
  } finally {
    control.clear();
  }
}

function captureForPlatform(platform, options) {
  const device = platform === 'ios' ? (options.device || 'booted') : androidTarget(options.device);
  const original = platform === 'ios' ? iosAppearance(device) : androidAppearance(device);
  const setAppearance = platform === 'ios' ? setIosAppearance : setAndroidAppearance;
  const outputFolder = options.platform === 'both' ? platform : '';
  const outputRoot = resolve(options.out, outputFolder);
  mkdirSync(outputRoot, { recursive: true });
  const appearances = options.appearance === 'both' ? ['light', 'dark'] : [options.appearance];
  const results = [];
  const control = options.gallery_app && galleryControl(platform, device, options.gallery_app);
  const restore = () => setAppearance(device, original);
  activeRestorers.add(restore);
  try {
    launch(platform, device, options.url);
    for (const appearance of appearances) {
      setAppearance(device, appearance);
      for (const scene of options.scenes) {
        if (control) showPreview(control, scene);
        sleep(options.settleMs);
        const fileName = `${scene}--${appearance}.png`;
        const outputPath = join(outputRoot, fileName);
        const result = captureStable(platform, device, outputPath, options);
        results.push({ platform, appearance, file: join(outputFolder, fileName), stable: result.stable, attempts: result.attempts, dimensions: result.dimensions });
        console.log(`${result.stable ? 'Captured' : 'Warning: captured unstable'} ${platform} ${appearance}: ${outputPath}${result.stable ? '' : ` after ${result.attempts} attempts`}`);
      }
    }
  } finally {
    try {
      restore();
    } finally {
      activeRestorers.delete(restore);
    }
  }
  return { platform, device, originalAppearance: original, captures: results };
}

function writeManifest(root, manifests, options) {
  // Keep the manifest free of URLs, timestamps, account data, and screenshot
  // contents. It is useful for reviewing how a baseline was made without
  // leaking a local dev-client address.
  writeFileSync(join(root, 'manifest.json'), `${JSON.stringify({
    tool: 'mobile-visual',
    scene: options.scene,
    maskTop: options.maskTop,
    settleMs: options.settleMs,
    stabilityIntervalMs: options.stabilityIntervalMs,
    stabilityRetries: options.stabilityRetries,
    stabilityThreshold: options.stabilityThreshold,
    captures: manifests,
  }, null, 2)}\n`);
}

function captureCommand(options) {
  const platform = options.platform || 'ios';
  if (!['ios', 'android', 'both'].includes(platform)) throw new Error('--platform must be ios, android, or both');
  if (!options.out) throw new Error('capture requires --out DIR');
  const appearance = options.appearance || 'both';
  if (!['light', 'dark', 'both'].includes(appearance)) throw new Error('--appearance must be light, dark, or both');
  if (options.scene && !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(options.scene)) {
    throw new Error('--scene must contain only letters, numbers, underscores and hyphens');
  }
  if (platform === 'both' && options.device) throw new Error('Use --device with a single platform');
  const captureOptions = {
    ...options,
    appearance,
    scenes: galleryScenes(options),
    scene: options.gallery_app ? 'all' : options.scene || 'component-gallery',
    settleMs: numberOption(options, 'settle_ms', DEFAULT_SETTLE_MS),
    stabilityIntervalMs: numberOption(options, 'stability_interval_ms', DEFAULT_STABILITY_INTERVAL_MS),
    stabilityRetries: numberOption(options, 'stability_retries', DEFAULT_STABILITY_RETRIES, { minimum: 1 }),
    maskTop: numberOption(options, 'mask_top', DEFAULT_MASK_TOP),
    stabilityThreshold: numberOption(options, 'stability_threshold', DEFAULT_STABILITY_THRESHOLD, { integer: false, maximum: 1 }),
    tolerance: numberOption(options, 'tolerance', DEFAULT_TOLERANCE, { maximum: 255 }),
  };
  const manifests = [];
  const platforms = platform === 'both' ? ['ios', 'android'] : [platform];
  for (const currentPlatform of platforms) manifests.push(captureForPlatform(currentPlatform, captureOptions));
  writeManifest(resolve(options.out), manifests, captureOptions);
  console.log(`Wrote visual manifest: ${join(resolve(options.out), 'manifest.json')}`);
  if (manifests.flatMap((entry) => entry.captures).some((entry) => !entry.stable)) {
    throw new Error('One or more captures stayed animated; use a stable gallery scene or increase --settle-ms/--stability-retries. The final frames were kept for inspection.');
  }
}

function makeSyntheticPng(changed = false, clock = 8) {
  const image = new PNG({ width: 12, height: 12 });
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const offset = (image.width * y + x) << 2;
      image.data[offset] = 240;
      image.data[offset + 1] = 240;
      image.data[offset + 2] = 240;
      image.data[offset + 3] = 255;
    }
  }
  // The top row stands in for a changing clock and must be ignored.
  image.data[0] = clock;
  if (changed) image.data[(image.width * 6 + 6) << 2] = 0;
  return PNG.sync.write(image);
}

function selfTest() {
  const baseline = makeSyntheticPng(false);
  const same = comparePngBuffers(baseline, makeSyntheticPng(false, 42), { maskTop: 1, threshold: 0 });
  if (!same.passed || same.mismatchedPixels !== 0) throw new Error('identical PNGs should pass');
  const changed = makeSyntheticPng(true);
  const different = comparePngBuffers(baseline, changed, { maskTop: 1, threshold: 0 });
  if (different.passed || different.mismatchedPixels !== 1) throw new Error('changed PNG should fail');
  console.log('mobile-visual self-test passed');
}

function main(argv = process.argv.slice(2)) {
  if (argv[0] === '--help' || argv[0] === '-h') {
    console.log(usage());
    return;
  }
  const { command, options } = parseArgs(argv);
  if (options.help || !command) {
    console.log(usage());
    return;
  }
  if (command === 'capture') return captureCommand(options);
  if (command === 'compare') return compareDirectories(options);
  if (command === 'check') return selfTest();
  throw new Error(`Unknown command: ${command}\n\n${usage()}`);
}

if (require.main === module) {
  for (const [signal, status] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    process.on(signal, () => {
      for (const restore of activeRestorers) {
        try { restore(); } catch { /* Preserve the original interrupt status. */ }
      }
      process.exit(status);
    });
  }
  try {
    main();
  } catch (error) {
    console.error(`mobile-visual: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  galleryScenes,
  showPreview,
  comparePngBuffers,
  comparePngFiles,
  compareDirectories,
  makeSyntheticPng,
  parseArgs,
  prepareLaunchUrl,
  selfTest,
};
