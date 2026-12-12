import assert from 'node:assert/strict';

import { centeredPhotoFrame } from '../src/photo-framing.ts';
import { activityReturnPath, dataExportLink, friendsReturnPath, profileReturnPath, roundNotificationParams, roundReturnPath } from '../src/auth-return.ts';
import { redirectSystemPath } from '../app/+native-intent.ts';

const storage = new Map();
const secureStorage = new Map();
const key = 'hul-android-picker';
const profileKey = 'hul-android-picker-profile';
let reads = 0;
const asset = { assets: [{ uri: 'file:///synthetic.jpg' }] };
let pending = asset;
globalThis.pickerFixture = {
  getItem: async key => storage.get(key),
  setItem: async (key, value) => storage.set(key, value),
  removeItem: async key => storage.delete(key),
  pending: async () => { reads++; return pending; },
  getSecureItem: async key => secureStorage.get(key),
  setSecureItem: async (key, value) => secureStorage.set(key, value),
  deleteSecureItem: async key => secureStorage.delete(key),
};
jest.doMock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: globalThis.pickerFixture }));
jest.doMock("expo-image-picker", () => ({ getPendingResultAsync: globalThis.pickerFixture.pending }));
jest.doMock("expo-secure-store", () => ({ getItemAsync: globalThis.pickerFixture.getSecureItem, setItemAsync: globalThis.pickerFixture.setSecureItem, deleteItemAsync: globalThis.pickerFixture.deleteSecureItem }));
jest.doMock("expo-linking", () => ({ unwrapDevLaunchURL: url => {
    const link = new URL(url);
    return link.searchParams.get('__expo_url') ?? (link.hostname === 'expo-development-client' ? link.searchParams.get('url') ?? '' : url);
  } }));
jest.doMock("expo-crypto", () => {
  class Key {
    static async generate() { return new Key(); }
    static async import() { return new Key(); }
    async encoded() { return 'test-key'; }
  }
  return {
    AESKeySize: { AES256: 256 },
    AESEncryptionKey: Key,
    AESSealedData: { fromCombined: combined => ({ combined }) },
    aesEncryptAsync: async bytes => ({ combined: async () => Buffer.from(bytes).toString('base64') }),
    aesDecryptAsync: async sealed => Uint8Array.from(Buffer.from(sealed.combined, 'base64')),
    randomUUID: () => crypto.randomUUID(),
  };
});
jest.doMock("react-native", () => ({ Platform: { OS: 'android' } }));
const { interruptedPicker, recoveredPhoto, clearPicker, hasExplicitLaunchPath, pickForEditor } = require('../src/picker-recovery.ts');
const { encryptedStorage } = require('../src/secure-local-storage.ts');
test('recovery consumes one native result and attaches it only to the recorded owner, screen and draft', async () => {
  storage.set(key, '{broken');
  assert.equal(await interruptedPicker(), undefined);
  storage.set(key, JSON.stringify({ id: 'one', owner: 'A', screen: '/new-round', draft: 'first' }));
  const [a, b] = await Promise.all([interruptedPicker(), interruptedPicker()]);
  assert.deepEqual(a, b);
  assert.equal(reads, 1);
  assert.equal(await recoveredPhoto('one', 'B', '/new-round', 'first'), undefined);
  assert.equal(await recoveredPhoto('one', 'A', '/new-round', 'second'), undefined);
  assert.equal(await recoveredPhoto('one', 'A', '/edit-profile'), undefined);
  assert.equal((await recoveredPhoto('one', 'A', '/new-round', 'first')).uri, asset.assets[0].uri);
  await clearPicker('obsolete');
  assert.ok(storage.has(key));
  await clearPicker('one');
  assert.equal(storage.size, 0);
  await pickForEditor('B', { screen: '/new-round', draft: 'other', templateId: 'requested-template' }, async () => {
    assert.equal(await interruptedPicker(), undefined);
    const stored = JSON.parse(await encryptedStorage.getItem(key));
    assert.equal(stored.owner, 'B');
    assert.equal(stored.templateId, 'requested-template');
    return asset;
  });
  assert.equal(storage.size, 0);
});

test('setup fields and a friend link survive a canceled chooser on the same account', async () => {
  const screen = '/(auth)/profile-setup';
  const draft = { name: 'Synthetic account', username: '@sample', redirect: '/f/synthetic-token', previousPhoto: null };
  let snapshot;
  await pickForEditor('A', { screen, profile: draft }, async () => {
    snapshot = [storage.get(key), secureStorage.get(profileKey)];
    assert.doesNotMatch(snapshot[0], /Synthetic account|@sample|synthetic-token/);
    return asset;
  });
  assert.equal(secureStorage.has(profileKey), false);
  storage.set(key, snapshot[0]);
  secureStorage.set(profileKey, snapshot[1]);
  pending = { canceled: true, assets: null };
  const { id } = await interruptedPicker();
  assert.equal(await recoveredPhoto(id, 'B', screen), undefined);
  assert.equal(await recoveredPhoto(id, 'A', '/edit-profile'), undefined);
  const restored = await recoveredPhoto(id, 'A', screen);
  assert.equal(restored.canceled, true);
  assert.deepEqual(restored.profile, draft);
  assert.doesNotMatch(storage.get(key), /synthetic-token/);
  await clearPicker(id);
  assert.equal(secureStorage.has(profileKey), false);
  pending = asset;
});

test('profile recovery checks the secure snapshot identity', async () => {
  storage.set(key, JSON.stringify({ id: 'second', owner: 'A', screen: '/edit-profile' }));
  secureStorage.set(profileKey, JSON.stringify({ id: 'first', owner: 'A', screen: '/edit-profile', name: 'Old name', username: 'old_name' }));
  await interruptedPicker();
  assert.equal((await recoveredPhoto('second', 'A', '/edit-profile')).profile, undefined);
  secureStorage.set(profileKey, JSON.stringify({ id: 'second', owner: 'A', screen: '/edit-profile', name: 'New name', username: 'new_name' }));
  const { uri, profile } = await recoveredPhoto('second', 'A', '/edit-profile');
  assert.equal(uri, asset.assets[0].uri);
  assert.equal(profile.name, 'New name');
  assert.equal(profile.username, 'new_name');
  await clearPicker('second');
});

test('a previous profile crop survives picker recovery in the private profile snapshot', async () => {
  const screen = '/edit-profile';
  const previousPhoto = 'file:///previous.jpg';
  const previousFrame = { ...centeredPhotoFrame('previous-revision'), thumbY: 0.8 };
  let snapshot;
  await pickForEditor('A', { screen, profile: { name: 'Name', username: 'name', previousPhoto, previousFrame } }, async () => {
    snapshot = [storage.get(key), secureStorage.get(profileKey)];
    assert.doesNotMatch(snapshot[0], /previous/);
    return asset;
  });
  storage.set(key, snapshot[0]);
  secureStorage.set(profileKey, snapshot[1]);
  const { id } = await interruptedPicker();
  const recovered = await recoveredPhoto(id, 'A', screen);
  assert.equal(recovered.uri, asset.assets[0].uri);
  assert.equal(recovered.profile.previousPhoto, previousPhoto);
  assert.deepEqual(recovered.profile.previousFrame, previousFrame);
  secureStorage.set(profileKey, JSON.stringify({ ...JSON.parse(snapshot[1]), previousFrame: { ...previousFrame, thumbY: 3 } }));
  assert.equal((await recoveredPhoto(id, 'A', screen)).profile.previousFrame, undefined);
  await clearPicker(id);
});

test('only allowed in-app destinations are restored and a cold link takes precedence', () => {
  assert.equal(profileReturnPath('/r/example'), '/r/example');
  assert.equal(profileReturnPath('/f/example'), '/f/example');
  assert.equal(profileReturnPath('/t/example'), '/t/example');
  assert.equal(profileReturnPath('/new-round'), '/new-round');
  assert.equal(profileReturnPath('/friends'), '/friends');
  assert.equal(profileReturnPath('/friends?view=requests'), '/friends?view=requests');
  assert.equal(profileReturnPath('/friends?view=add'), '/friends?view=add');
  const exactRequest = '/friends?view=requests&requestId=00000000-0000-4000-8000-000000000011';
  assert.equal(profileReturnPath(exactRequest), exactRequest);
  assert.equal(profileReturnPath(exactRequest + '&redirect=/settings'), undefined);
  assert.equal(profileReturnPath('/groups'), '/groups');
  assert.equal(profileReturnPath('/activity'), '/activity');
  assert.equal(profileReturnPath('/your-activity'), '/your-activity');
  assert.equal(profileReturnPath('/notifications'), '/notifications');
  assert.equal(profileReturnPath('/edit-profile'), '/edit-profile');
  assert.equal(profileReturnPath('/profile'), '/profile');
  assert.equal(profileReturnPath('/settings'), '/settings');
  assert.equal(profileReturnPath('/settings/blocked'), '/settings/blocked');
  assert.equal(profileReturnPath('/settings/email'), '/settings/email');
  assert.equal(profileReturnPath('/settings/email?verify=1'), '/settings/email?verify=1');
  assert.equal(profileReturnPath('/data-download'), '/data-download');
  const dataDownload = '/data-download?request=00000000-0000-4000-8000-000000000022';
  assert.equal(profileReturnPath(dataDownload), dataDownload);
  const token = 'A_0-'.repeat(10) + 'XYZ';
  const emailLink = `${dataDownload}#${token}`;
  assert.equal(profileReturnPath(emailLink), emailLink);
  for (const scheme of ['howuliking', 'howuliking-local', 'howuliking-dev']) {
    assert.equal(redirectSystemPath({ path: `${scheme}://${emailLink}` }), emailLink);
    assert.equal(redirectSystemPath({ path: `${scheme}://${emailLink}#extra` }), '/data-download');
  }
  assert.equal(redirectSystemPath({ path: 'howuliking:///r/example' }), 'howuliking:///r/example');
  assert.equal(profileReturnPath(emailLink + '#extra'), undefined);
  assert.equal(profileReturnPath(emailLink + '&token=extra'), undefined);
  assert.equal(dataExportLink(dataDownload.split('=')[1], [token, token]).token, undefined);
  assert.equal(dataExportLink(dataDownload.split('=')[1], token).redirect, emailLink);
  assert.equal(profileReturnPath(dataDownload + '&redirect=/settings'), undefined);
  assert.equal(profileReturnPath('/templates'), '/templates');
  for (const destination of ['/friends?view=requests&redirect=/settings', 'https://example.test/f/id', '//example.test', '/f/id?redirect=/settings', '/settings/email?verify=2', ['/r/example']]) {
    assert.equal(profileReturnPath(destination), undefined);
  }
  assert.equal(hasExplicitLaunchPath(null), false);
  assert.equal(hasExplicitLaunchPath('howuliking-local:///'), false);
  assert.equal(hasExplicitLaunchPath('https://example.test/r/example'), true);
  assert.equal(hasExplicitLaunchPath('howuliking-local://f/example'), true);
  const devClient = 'howuliking-local://expo-development-client/?url=';
  assert.equal(hasExplicitLaunchPath(devClient + encodeURIComponent('http://10.0.2.2:8081')), false);
  assert.equal(hasExplicitLaunchPath(devClient + encodeURIComponent('http://10.0.2.2:8081/--/r/example')), true);
  assert.equal(hasExplicitLaunchPath(devClient + encodeURIComponent('https://example.test/r/example')), true);
});

test('supported notification destinations keep their context through sign-in and profile recovery', () => {
  const roundId = '00000000-0000-4000-8000-000000000001';
  const notificationId = '00000000-0000-4000-8000-000000000002';
  const inviteVisit = '00000000-0000-4000-8000-000000000003';
  const requestId = '00000000-0000-4000-8000-000000000004';
  const round = roundReturnPath(roundId, { source: 'notification', readNotificationId: notificationId, pushInvite: inviteVisit });
  const activity = activityReturnPath(notificationId);
  const friends = friendsReturnPath({ view: 'requests', requestId, readNotificationId: notificationId });

  assert.equal(round, `/r/${roundId}?source=notification&readNotificationId=${notificationId}&pushInvite=${inviteVisit}`);
  assert.equal(activity, `/activity?readNotificationId=${notificationId}`);
  assert.equal(friends, `/friends?view=requests&requestId=${requestId}&readNotificationId=${notificationId}`);
  for (const destination of [round, activity, friends]) {
    assert.equal(profileReturnPath(destination), destination);
    assert.equal(profileReturnPath(`${destination}&readNotificationId=${notificationId}`), undefined);
    assert.equal(profileReturnPath(`${destination}&mode=other`), undefined);
  }
  assert.equal(profileReturnPath(`/r/${roundId}?pushInvite=${inviteVisit}`), undefined);
  assert.equal(profileReturnPath('/activity?readNotificationId=not-a-notification'), undefined);
  assert.equal(roundNotificationParams({ source: ['notification'], pushInvite: inviteVisit }).pushInvite, undefined);
});
