import { act } from 'react';
import { mountProvider } from './mount-provider';

const fixture = { reads: [], files: new Set(), listeners: new Set() };
jest.doMock('react-native', () => ({
  Image: () => null,
  AppState: { currentState: 'active', addEventListener: (_, listener) => {
    fixture.listeners.add(listener);
    return { remove: () => fixture.listeners.delete(listener) };
  } },
}));
jest.doMock('expo-router', () => {
  const { useEffect } = require('react');
  return { useFocusEffect: effect => useEffect(effect, [effect]) };
});
jest.doMock('expo-file-system', () => ({
  Paths: { cache: { list: () => [...fixture.files] } },
  File: class {
    constructor(_, name) { this.name = name; this.uri = 'file:///' + name; }
    write() { fixture.files.add(this); }
    delete() { fixture.files.delete(this); }
  },
}));
jest.doMock('expo-crypto', () => ({ randomUUID: jest.requireActual('node:crypto').randomUUID }));
jest.doMock('@/api', () => ({
  isApiSessionCurrent: () => true,
  fetchMedia: (_, session, signal, variant) => new Promise(resolve => {
    fixture.reads.push({ session, signal, variant, resolve });
  }),
}));
const { AuthenticatedImage, clearAuthenticatedImageCache } = require('../src/media.tsx');
const mount = (sessionId = 'a', variant = 'THUMBNAIL') =>
  mountProvider(AuthenticatedImage, () => {}, { sessionId, assetId: 'photo', variant });
const ok = () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) });
afterEach(() => {
  clearAuthenticatedImageCache();
  fixture.reads.length = 0;
});

test('overlapping readers share the body, clean up independently and reauthorize on later mounts', async () => {
  const first = await mount();
  const second = await mount();
  expect(fixture.reads).toHaveLength(1);
  await act(async () => fixture.reads[0].resolve(ok()));
  expect(fixture.files.size).toBe(2);
  await first.close();
  expect(fixture.files.size).toBe(1);
  const third = await mount();
  expect(fixture.reads).toHaveLength(2);
  await second.close();
  await third.close();
  expect(fixture.files.size).toBe(0);
});

test('only the final reader cancels, and a late response cannot replace a newer read', async () => {
  const first = await mount();
  const second = await mount();
  const old = fixture.reads[0];
  await first.close();
  expect(old.signal.aborted).toBe(false);
  await second.close();
  expect(old.signal.aborted).toBe(true);
  const next = await mount();
  await act(async () => old.resolve(ok()));
  const other = await mount();
  expect(fixture.reads).toHaveLength(2);
  expect(fixture.files.size).toBe(0);
  await next.close();
  await act(async () => fixture.reads[1].resolve(ok()));
  expect(fixture.files.size).toBe(1);
  await other.close();
});

test('sessions and variants stay separate and cache clearing prevents late writes', async () => {
  const images = [await mount(), await mount('b'), await mount('a', 'DETAIL')];
  expect(fixture.reads).toHaveLength(3);
  clearAuthenticatedImageCache();
  expect(fixture.reads.every(read => read.signal.aborted)).toBe(true);
  await act(async () => { for (const read of fixture.reads) read.resolve(ok()); });
  expect(fixture.files.size).toBe(0);
  for (const image of images) await image.close();
});

test('a denied response is never cached or written to disk', async () => {
  const first = await mount();
  await act(async () => fixture.reads[0].resolve({ ok: false, status: 403 }));
  expect(fixture.files.size).toBe(0);
  const second = await mount();
  expect(fixture.reads).toHaveLength(2);
  await first.close();
  await second.close();
});
