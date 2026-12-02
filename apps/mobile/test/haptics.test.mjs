import assert from 'node:assert/strict';
import test from 'node:test';
import { registerProvider } from './provider-fixture.mjs';

registerProvider('/src/haptics.ts', {
  '@react-native-async-storage/async-storage': `export default {
    getItem: key => fixture.read(key), setItem: (key, value) => fixture.write(key, value),
  };`,
  expo: `export const requireOptionalNativeModule = name => fixture.native(name);`,
  'react-native': `export const Platform = { OS: 'android' };`,
});

test('haptics wait for device preferences and keep confirmed settings across failures', async () => {
  const calls = [];
  const read = Promise.withResolvers();
  const reads = [];
  const key = 'hul-haptic-preferences';
  let saved = JSON.stringify({ enabled: false, vote: false, strength: 'strong' });
  const fixture = {
    read(storageKey) { reads.push(storageKey); return read.promise; },
    async write(storageKey, data) { assert.equal(storageKey, key); saved = data; },
    native(name) {
      assert.equal(name, 'HowULikingHaptics');
      return {
        async play(kind, strength) { calls.push([kind, strength]); },
        async cancel() { calls.push(['cancel']); },
      };
    },
  };
  globalThis.fixture = fixture;

  const haptics = await import('../src/haptics.ts');
  const loading = haptics.loadHapticPreferences();
  haptics.playHaptic('upload');
  haptics.previewHaptic('upload');
  assert.deepEqual(calls, []);
  read.resolve(saved);
  await loading;
  assert.deepEqual(reads, [key]);

  haptics.playHaptic('upload');
  haptics.previewHaptic('upload');
  assert.deepEqual(calls, []);
  await haptics.saveHapticPreference('enabled', true);
  haptics.playHaptic('vote');
  haptics.playHaptic('upload');
  haptics.previewHaptic('vote');
  assert.deepEqual(calls.splice(0), [['upload', 'strong'], ['vote', 'strong']]);

  const write = fixture.write;
  const pendingWrite = Promise.withResolvers();
  fixture.write = () => pendingWrite.promise;
  const change = haptics.saveHapticPreference('strength', 'light');
  haptics.playHaptic('upload');
  assert.deepEqual(calls, []);
  pendingWrite.reject(new Error('storage is temporarily unavailable'));
  await change;
  haptics.playHaptic('celebration');
  assert.deepEqual(calls.splice(0), [['celebration', 'strong']]);

  fixture.write = write;
  await haptics.saveHapticPreference('strength', 'light');
  for (const kind of ['upload', 'vote', 'notification', 'celebration']) haptics.previewHaptic(kind);
  assert.deepEqual(calls.splice(0), [['upload', 'light'], ['vote', 'light'], ['notification', 'light'], ['celebration', 'light']]);
  for (const strength of ['light', 'medium', 'strong']) {
    await haptics.saveHapticPreference('strength', strength);
    haptics.playHaptic('notification');
    haptics.previewHaptic('notification');
    assert.deepEqual(calls.splice(0), [['notification', strength], ['notification', strength]]);
  }
  await haptics.saveHapticPreference('strength', 'light');
  await haptics.saveHapticPreference('notification', false);
  haptics.playHaptic('notification');
  haptics.previewHaptic('notification');
  haptics.playHaptic('celebration');
  assert.deepEqual(calls.splice(0), [['cancel'], ['notification', 'light'], ['celebration', 'light']]);
  assert.deepEqual(JSON.parse(saved), {
    enabled: true, upload: true, vote: false, notification: false, celebration: true, strength: 'light',
  });
});
