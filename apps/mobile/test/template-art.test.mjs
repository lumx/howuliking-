import assert from 'node:assert/strict';
import test from 'node:test';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('template-art.tsx', {
  'react-native': `
    export const Image = () => null, Text = () => null;
    export const Pressable = ({ children }) => children, View = ({ children }) => children;
    export const StyleSheet = { create: styles => styles };
    export const useWindowDimensions = () => ({ width: 402, fontScale: 1 });`,
  '@/components/gallery-art': `
    export const Sticker = ({ kind }) => { globalThis.templateArtwork.push(kind); return null; };`,
  '@/components/gallery-icon': `
    export const GalleryIcon = ({ name }) => { globalThis.templateArtwork.push(name); return null; };
    export const TopicIcon = ({ id }) => { globalThis.templateArtwork.push(id); return null; };`,
  '@/theme': `
    export const spacing = { sm: 8, md: 16 };
    export const useColors = () => ({ rose: '#FFC1D3', lavender: '#D8C5F9' });`,
});

globalThis.require = () => 0; // Metro supplies an image handle for the bundled halftone texture.
const { TemplateCover, TemplateThumbnail } = await import('../src/components/template-art.tsx');
delete globalThis.require;

test('covers and thumbnails use template identity or an explicit topic across title collisions', async () => {
  const karaoke = '3ab566dd-2267-4b81-8cc6-324241ac64ab';
  const samples = [
    [{ id: karaoke }, 'Renamed starter', 'tape'],
    [{ id: 'phone-copy', sourceId: karaoke }, 'Personal edition', 'tape'],
    [{ id: '6986dde7-62c6-4560-8431-67f2d9eaecf6' }, 'Board games', 'dice'],
    [{ id: 'dbb933f2-8ba9-4a3b-9658-2ac04609c566' }, 'Kitchen', 'pizza'],
    [{ id: 't-2' }, 'Neighbourhood dinner', 'pizza'],
    [{ id: 'public-listing', tagIds: ['games', 'friends'] }, 'Karaoke', 'games'],
    [{ id: 'other-template' }, 'Karaoke', 'documents-outline'],
  ];
  try {
    for (const Component of [TemplateCover, TemplateThumbnail]) {
      for (const [template, title, artwork] of samples) {
        globalThis.templateArtwork = [];
        const screen = await mountProvider(Component, () => null, { template, title, count: 1 });
        try {
          assert.deepEqual(globalThis.templateArtwork, [artwork], `${Component.name}: ${title}`);
        } finally {
          await screen.close();
        }
      }
    }
  } finally {
    delete globalThis.templateArtwork;
  }
});
