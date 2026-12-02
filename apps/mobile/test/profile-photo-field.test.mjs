import assert from 'node:assert/strict';
import test from 'node:test';
import { act, Fragment } from 'react';
import { centeredPhotoFrame } from '../src/photo-framing.ts';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

let chosen;
let recovered;
let resumePicker;
let processingFailure;
const prepareCalls = [];
const pickerCalls = [];
globalThis.avatarFixture = {
  launch: async (options) => { pickerCalls.push(options); return chosen; },
  params: () => ({ resumePicker }),
  recover: async () => recovered,
  prepare: async (uri, key, round, frame) => {
    prepareCalls.push({ uri, key, frame });
    assert.equal(round, undefined);
    return { key };
  },
  process: async () => {
    if (processingFailure) throw processingFailure;
    return 'saved-avatar';
  },
};

registerProvider('profile-photo-field.tsx', {
  'react-native': 'export const Modal = null, Text = null, View = null',
  'react-native-gesture-handler': 'export const GestureHandlerRootView = null',
  'expo-crypto': 'export const randomUUID = () => crypto.randomUUID()',
  'expo-image-picker': 'export const launchImageLibraryAsync = globalThis.avatarFixture.launch',
  'expo-router': 'export const useLocalSearchParams = globalThis.avatarFixture.params',
  '@/picker-recovery': `export const clearPicker = async () => {}, pickForEditor = (owner, target, launch) => launch(),
    recoveredPhoto = globalThis.avatarFixture.recover`,
  '@/api': 'export const isApiSessionCurrent = () => true',
  '@/api-errors': 'export const describeApiError = async (cause) => cause',
  '@/components/profile-avatar': 'export const ProfileAvatar = null',
  '@/components/photo-framing-editor': 'export const CropPreview = null, PhotoFramingEditor = null, usePhotoSize = null',
  '@/components/ui': 'export const Button = null, ButtonRow = null, FieldError = null, useContentWidth = () => ({})',
  '@/theme': 'export const themedStyles = () => {}, typography = {}, spacing = {}',
  '@/prepare-photo': 'export class PhotoPreparationError extends Error {}',
  '@/photo-framing': `export * from ${JSON.stringify(import.meta.resolve('../src/photo-framing.ts'))}`,
  '@/photo-uploads': `export class PhotoProcessingError extends Error {}
    export const discardUploadFiles = () => {}, prepareUpload = globalThis.avatarFixture.prepare, processAvatar = globalThis.avatarFixture.process`,
});
const { useProfilePhoto } = await import('../src/components/profile-photo-field.tsx');
const draft = { name: 'Sample', username: 'sample' };
const selected = uri => ({ canceled: false, assets: [{ uri }] });

test('choosing opens framing, cancel preserves the applied crop, and Save uploads that crop', async () => {
  const photo = await mountProvider(Fragment, () => useProfilePhoto('stored-avatar', 'session', 'owner', '/edit-profile', draft, () => {}));
  try {
    chosen = selected('file:///first.jpg');
    await act(() => photo.state.choose());
    assert.equal(pickerCalls[0].allowsEditing, false);
    assert.equal(photo.state.avatarId, 'stored-avatar');
    assert.equal(photo.state.selection, undefined);
    assert.equal(photo.state.choosing, true);
    const applied = { ...photo.state.framing.frame, thumbY: 0.8 };
    await act(() => photo.state.applyFraming(applied));
    assert.equal(prepareCalls.length, 0);
    assert.deepEqual(photo.state.selection.frame, applied);

    chosen = { canceled: true, assets: null };
    await act(() => photo.state.choose());
    assert.equal(photo.state.framing, undefined);
    chosen = selected('file:///second.jpg');
    await act(() => photo.state.choose());
    assert.equal(photo.state.framing.uri, 'file:///second.jpg');
    await act(() => photo.state.cancelFraming());
    assert.equal(photo.state.selection.uri, 'file:///first.jpg');

    processingFailure = { code: 'IDEMPOTENCY_MISMATCH', message: 'Retry' };
    await act(() => assert.rejects(photo.state.upload()));
    processingFailure = undefined;
    await act(async () => assert.equal(await photo.state.upload(), 'saved-avatar'));
    assert.deepEqual(prepareCalls.map(({ uri, frame }) => ({ uri, frame })),
      [{ uri: 'file:///first.jpg', frame: applied }, { uri: 'file:///first.jpg', frame: applied }]);
    assert.notEqual(prepareCalls[0].key, prepareCalls[1].key);

    await act(() => photo.state.remove());
    assert.equal(photo.state.avatarId, null);
    assert.equal(await photo.state.upload(), null);
  } finally {
    await photo.close();
  }
});

test('recovery reopens a new photo for framing and restores the previous crop on cancel', async () => {
  resumePicker = 'intent';
  const previousFrame = { ...centeredPhotoFrame('previous'), thumbX: 0.8 };
  const previousPhoto = 'file:///previous.jpg';
  recovered = { id: resumePicker, uri: 'file:///new.jpg', profile: { ...draft, previousPhoto, previousFrame } };
  let restored;
  const restore = value => { restored = value; };
  const photo = await mountProvider(Fragment, () => useProfilePhoto(undefined, 'session', 'owner', '/(auth)/profile-setup', draft, restore));
  try {
    assert.deepEqual(restored, recovered.profile);
    assert.equal(photo.state.framing.uri, 'file:///new.jpg');
    await act(() => photo.state.cancelFraming());
    assert.equal(photo.state.selection.uri, previousPhoto);
    assert.deepEqual(photo.state.selection.frame, previousFrame);
  } finally {
    await photo.close();
  }
});
