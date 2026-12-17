import assert from 'node:assert/strict';

import { mountProvider } from './mount-provider';

jest.doMock("react-native", () => ({ Text: () => null, Pressable: ({ children }) => children, View: ({ children }) => children, StyleSheet: { create: styles => styles }, useWindowDimensions: () => ({ width: 402, fontScale: 1 }) }));
jest.doMock("@/design-system/icons/gallery-art", () => ({ PosterHalftone: () => null, Sticker: ({ kind }) => { globalThis.templateArtwork.push(kind); return null; } }));
jest.doMock("@/design-system/ui", () => ({ GalleryIcon: ({ name }) => { globalThis.templateArtwork.push(name); return null; }, TopicIcon: ({ id }) => { globalThis.templateArtwork.push(id); return null; } }));
jest.doMock("@/design-system/tokens", () => ({ ...jest.requireActual("@/design-system/tokens"), useColors: () => ({ rose: '#FFC1D3', lavender: '#D8C5F9' }) }));

const { TemplateCover, TemplateThumbnail } = require('../src/features/templates/template-art.tsx');

test('covers and thumbnails use the first topic across title collisions', async () => {
  const samples = [
    [{ id: 'phone-copy', sourceId: 'old-source' }, 'Personal edition', ['question-cards']],
    [{ id: 'tagged-copy', tagIds: ['outdoors'] }, 'Walk', ['outdoors-sticker']],
    [{ id: 't-2', tagIds: ['music'] }, 'Neighbourhood dinner', ['tape']],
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
