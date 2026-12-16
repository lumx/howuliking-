import assert from 'node:assert/strict';
import { mountProvider } from './mount-provider';

jest.doMock('react-native', () => ({ Text: () => null, View: ({ children }) => children,
  StyleSheet: { create: styles => styles }, useWindowDimensions: () => ({ width: 402, fontScale: 1 }),
  Image: ({ source }) => { globalThis.templateArtwork.push(source.uri); return null; } }));
jest.doMock('@/design-system/art', () => ({ PosterHalftone: () => null }));
jest.doMock('@/design-system/ui', () => ({}));
jest.doMock('@/state', () => ({ useSession: () => ({ sessionId: 'session' }) }));
jest.doMock('@/media', () => ({ AuthenticatedImage: ({ assetId, sessionId, templateShare }) => {
  globalThis.templateArtwork.push([assetId, sessionId, templateShare]);
  return null;
} }));
jest.doMock('@/design-system/tokens', () => ({ ...jest.requireActual('@/design-system/tokens'), useColors: () => ({ lavender: '#D8C5F9' }) }));
const { TemplateCover, TemplateThumbnail } = require('../src/features/templates/template-art.tsx');

test('only explicit covers render and only link templates forward the share token', async () => {
  for (const Component of [TemplateCover, TemplateThumbnail]) {
    for (const [template, expected] of [
      [{ id: 't-1', tagIds: ['karaoke'], sourceId: 't-2' }, []],
      [{ localCover: 'data:image/jpeg;base64,abc' }, ['data:image/jpeg;base64,abc']],
      [{ coverId: 'asset', listed: true, shareId: 'token' }, [['asset', 'session', undefined]]],
      [{ coverId: 'asset', listed: false, shareId: 'token' }, [['asset', 'session', 'token']]],
    ]) {
      globalThis.templateArtwork = [];
      const screen = await mountProvider(Component, () => null, { template, title: 'Dinner', count: 1 });
      try { assert.deepEqual(globalThis.templateArtwork, expected); }
      finally { await screen.close(); delete globalThis.templateArtwork; }
    }
  }
});
