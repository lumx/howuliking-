import assert from 'node:assert/strict';

import { mountProvider } from './mount-provider';

jest.doMock("react-native", () => ({ Text: () => null, Pressable: ({ children }) => children, View: ({ children }) => children, StyleSheet: { create: styles => styles }, useWindowDimensions: () => ({ width: 402, fontScale: 1 }) }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ PosterHalftone: () => null, Sticker: ({ kind }) => { globalThis.templateArtwork.push(kind); return null; } }));
jest.doMock("@/design-system/ui", () => ({ GalleryIcon: ({ name }) => { globalThis.templateArtwork.push(name); return null; }, TopicIcon: ({ id }) => { globalThis.templateArtwork.push(id); return null; } }));
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens"), useColors: () => ({ rose: '#FFC1D3', lavender: '#D8C5F9' }) }));

const { TemplateCover, TemplateThumbnail, isFeaturedStarter } = require('../src/features/templates/template-art.tsx');

test('covers and thumbnails use template identity or an explicit topic across title collisions', async () => {
  const karaoke = '3ab566dd-2267-4b81-8cc6-324241ac64ab';
  const samples = [
    [{ id: karaoke, tagIds: ['friends'] }, 'Renamed starter', ['tape']],
    [{ id: 'phone-copy', sourceId: karaoke }, 'Personal edition', ['tape']],
    [{ id: 'tagged-copy', sourceId: karaoke, tagIds: ['outdoors'] }, 'Walk', ['outdoors-sticker']],
    [{ id: '6986dde7-62c6-4560-8431-67f2d9eaecf6' }, 'Board games', ['dice']],
    [{ id: 'dbb933f2-8ba9-4a3b-9658-2ac04609c566' }, 'Kitchen', ['pizza']],
    [{ id: 'b3020e5b-1262-4105-b1f0-2a75ec4b6b3d' }, 'Sunday brunch', ['brunch-sticker']],
    [{ id: 't-2' }, 'Neighbourhood dinner', ['pizza']],
    [{ id: 'public-listing', tagIds: ['games', 'friends'] }, 'Karaoke', ['dice']],
    [{ id: 'new-tag', tagIds: ['restaurant'] }, 'Dinner', ['topic-sticker', 'restaurant']],
    [{ id: 'retired-tag', tagIds: ['legacy-song'] }, 'Old edition', ['topic-sticker', 'legacy-song']],
    [{ id: 'other-template' }, 'Karaoke', ['question-cards']],
  ];
  try {
    for (const Component of [TemplateCover, TemplateThumbnail]) {
      for (const [template, title, artwork] of samples) {
        globalThis.templateArtwork = [];
        const screen = await mountProvider(Component, () => null, { template, title, count: 1 });
        try {
          assert.deepEqual(globalThis.templateArtwork, artwork, `${Component.name}: ${title}`);
        } finally {
          await screen.close();
        }
      }
    }
  } finally {
    delete globalThis.templateArtwork;
  }
});

test('only the configured built-in and its demo equivalent lead the starters', () => {
  assert.ok(isFeaturedStarter('3ab566dd-2267-4b81-8cc6-324241ac64ab'));
  assert.ok(isFeaturedStarter('t-1'));
  for (const id of ['Karaoke', 'phone-copy', '6986dde7-62c6-4560-8431-67f2d9eaecf6', 't-2']) {
    assert.equal(isFeaturedStarter(id), false);
  }
});
