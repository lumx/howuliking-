import assert from 'node:assert/strict';

import { act, Fragment } from 'react';
import { centeredPhotoFrame } from '../src/photo-framing.ts';
import { mountProvider } from './mount-provider';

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

jest.doMock("react-native", () => ({ Modal: null, Text: null, View: null }));
jest.doMock("react-native-gesture-handler", () => ({ GestureHandlerRootView: null }));
jest.doMock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
jest.doMock("expo-image-picker", () => ({ launchImageLibraryAsync: globalThis.avatarFixture.launch }));
jest.doMock("expo-router", () => ({ useLocalSearchParams: globalThis.avatarFixture.params }));
jest.doMock("@/picker-recovery", () => ({ clearPicker: async () => {}, pickForEditor: (owner, target, launch) => launch(), recoveredPhoto: globalThis.avatarFixture.recover }));
jest.doMock("@/api", () => ({ isApiSessionCurrent: () => true }));
jest.doMock("@/api-errors", () => ({ describeApiError: async (cause) => cause }));
jest.doMock("@/features/profile/profile-avatar", () => ({ ProfileAvatar: null }));
jest.doMock("@/features/photos/avatar-editor", () => ({ AvatarEditor: null }));
jest.doMock("@/features/photos/crop-preview", () => ({ CropPreview: null, usePhotoSize: null }));
jest.doMock("@/design-system/ui", () => ({ Button: null, ButtonRow: null, Notice: null, useContentWidth: () => ({}) }));
jest.doMock("@/design-system/tokens", () => ({ themedStyles: () => {}, typography: {}, spacing: {} }));
jest.doMock("@/prepare-photo", () => {
  class PhotoPreparationError extends Error {}
  return { PhotoPreparationError };
});
jest.doMock("@/photo-uploads", () => {
  class PhotoProcessingError extends Error {}
  return { PhotoPendingError: class extends Error {}, PhotoProcessingError, discardUploadFiles: () => {}, prepareUpload: globalThis.avatarFixture.prepare, processSquarePhoto: globalThis.avatarFixture.process };
});
const saveDemoAvatar = jest.fn(async (_, key) => key);
const deleteDemoAvatar = jest.fn();
jest.doMock("@/demo-photos", () => ({ saveDemoAvatar, deleteDemoAvatar }));
const { useProfilePhoto } = require('../src/features/profile/profile-photo-field.tsx');
const draft = { name: 'Sample', username: 'sample' };
const selected = uri => ({ canceled: false, assets: [{ uri }] });

test('choosing opens framing, cancel preserves the applied crop, and Save uploads that crop', async () => {
  const photo = await mountProvider(Fragment, () => useProfilePhoto('stored-avatar', 'session', 'owner', '/edit-profile', draft, () => {}));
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
  await act(() => photo.state.reframe());
  assert.deepEqual(photo.state.framing.frame, applied);
  await act(() => photo.state.cancelFraming());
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
});

test('a failed demo profile write discards only the new avatar and retry renders it again', async () => {
  const photo = await mountProvider(Fragment, () => useProfilePhoto('previous', 'demo:me', undefined, '/edit-profile', draft, () => {}));
  chosen = selected('file:///demo.jpg');
  await act(() => photo.state.choose());
  await act(async () => photo.state.applyFraming(photo.state.framing.frame));
  const key = photo.state.selection.key;
  await act(async () => assert.equal(await photo.state.upload(), key));
  await act(async () => { await photo.state.describeSaveError(new Error('Write failed'), 'Try again'); });
  expect(deleteDemoAvatar.mock.calls).toEqual([[key]]);
  await act(async () => assert.equal(await photo.state.upload(), key));
  expect(saveDemoAvatar).toHaveBeenCalledTimes(2);
  await photo.close();
  expect(deleteDemoAvatar).toHaveBeenCalledTimes(1);
});

test('demo users can select and adjust a local avatar without a live account', async () => {
  const photo = await mountProvider(Fragment, () => useProfilePhoto(undefined, 'demo:me', undefined, '/edit-profile', draft, () => {}));
  chosen = selected('file:///demo.jpg');
  await act(() => photo.state.choose());
  assert.equal(photo.state.framing.uri, 'file:///demo.jpg');
  await act(() => photo.state.applyFraming(photo.state.framing.frame));
  assert.equal(photo.state.selection.uri, 'file:///demo.jpg');
});

test('recovery reopens a new photo for framing and restores the previous crop on cancel', async () => {
  resumePicker = 'intent';
  const previousFrame = { ...centeredPhotoFrame('previous'), thumbX: 0.8 };
  const previousPhoto = 'file:///previous.jpg';
  recovered = { id: resumePicker, uri: 'file:///new.jpg', profile: { ...draft, previousPhoto, previousFrame } };
  let restored;
  const restore = value => { restored = value; };
  const photo = await mountProvider(Fragment, () => useProfilePhoto(undefined, 'session', 'owner', '/(auth)/profile-setup', draft, restore));
  assert.deepEqual(restored, recovered.profile);
  assert.equal(photo.state.framing.uri, 'file:///new.jpg');
  await act(() => photo.state.cancelFraming());
  assert.equal(photo.state.selection.uri, previousPhoto);
  assert.deepEqual(photo.state.selection.frame, previousFrame);
});

test('a pending check preserves the same upload, and rejection restores the previous avatar', async () => {
  resumePicker = undefined;
  const { PhotoPendingError, PhotoProcessingError } = require('@/photo-uploads');
  const photo = await mountProvider(Fragment, () => useProfilePhoto('stored-avatar', 'session', 'owner', '/edit-profile', draft, () => {}));
  chosen = selected('file:///candidate.jpg');
  await act(() => photo.state.choose());
  await act(() => photo.state.applyFraming(photo.state.framing.frame));
  const key = photo.state.selection.key;
  processingFailure = new PhotoPendingError('Still checking');
  await act(() => assert.rejects(photo.state.upload()));
  assert.equal(photo.state.selection.key, key);
  assert.equal(photo.state.error, 'Still checking');
  processingFailure = Object.assign(new PhotoProcessingError('Choose another photo'), { code: 'PHOTO_FLAGGED' });
  await act(() => assert.rejects(photo.state.upload()));
  processingFailure = undefined;
  assert.equal(photo.state.flagged, true);
  assert.equal(photo.state.avatarId, 'stored-avatar');
  assert.equal(photo.state.selection, undefined);
  assert.equal(prepareCalls.filter(call => call.key === key).length, 1);
});
