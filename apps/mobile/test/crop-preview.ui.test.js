import { createElement } from 'react';
import { render } from '@testing-library/react-native';

const released = [];
jest.doMock('@shopify/react-native-skia', () => ({ Canvas: ({ children }) => children, Picture: () => null }));
jest.doMock('react-native-svg', () => ({}));
jest.doMock('@/render-photo-overlays', () => ({
  prepareOverlayArtwork: () => ({ dispose: () => released.push('artwork') }),
  photoOverlayPicture: layers => ({ dispose: () => released.push(layers.length ? 'caption' : 'ink') }),
}));
const { CropPreview } = require('../src/features/photos/crop-preview');

test('moving a caption retains prepared artwork and static ink until their own lifetime ends', async () => {
  const crop = { x: 0, y: 0, width: 400, height: 400 };
  const frame = { ink: [{}] };
  const artworkLayers = [{ id: 'caption', x: 0.1 }];
  const preview = overlays => createElement(CropPreview, {
    uri: 'file:///fixture.jpg', dimensions: crop, crop, width: 200, frame, artworkLayers, overlays,
  });
  const view = await render(preview(artworkLayers));
  await view.rerender(preview([{ id: 'caption', x: 0.4 }]));
  expect(released).toEqual(['caption']);
  await view.unmount();
  expect(released).toEqual(['caption', 'caption', 'ink', 'artwork']);
});
