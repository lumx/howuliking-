import assert from 'node:assert/strict';
import test from 'node:test';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('/components/discover-starters.tsx', {
  'react-native': `
    export const StyleSheet = { hairlineWidth: 1 };
    export const View = ({ children }) => children;
    export const Text = (props) => { if (props.accessibilityRole === 'header') fixture.headings.push(props.children); return null; };
    export const Pressable = (props) => { fixture.buttons.push(props); return props.children; };`,
  '@/theme': `
    export const listRowInsets = {}, spacing = {}, typography = {};
    export const useColors = () => ({});
    export const themedStyles = (factory) => () => factory({});`,
  './gallery-icon': 'export const GalleryIcon = () => null;',
  './listing-podium': `
    export const templatePositions = [1, 2, 3];
    export const TemplateHighlight = (props) => { fixture.highlights.push(props); return null; };`,
  './template-art': `
    export const TemplateThumbnail = (props) => { fixture.thumbnails.push(props); return null; };`,
});

const { DiscoverStarters } = await import('../src/components/discover-starters.tsx');

test('starter cards preview the built-in sets in order with topics and no measured-use labels', async () => {
  globalThis.fixture = { headings: [], buttons: [], highlights: [], thumbnails: [] };
  const opened = [];
  const screen = await mountProvider(DiscoverStarters, () => null, { onPreview: (id) => opened.push(id) });
  try {
    assert.deepEqual(fixture.headings, ['Starter templates']);
    assert.deepEqual(fixture.buttons.map(({ accessibilityRole, accessibilityLabel }) => [accessibilityRole, accessibilityLabel]), [
      ['button', 'Game night, how u liking? · 3 questions'],
      ['button', 'Kitchen experiment, how u liking? · 3 questions'],
      ['button', 'Karaoke, how u liking? · 3 questions'],
      ['button', 'Sunday brunch, 3 questions'],
    ]);
    assert.deepEqual(fixture.highlights.map(({ position, template, discovery, preferTopic, useCount }) =>
      [position, template.tagIds[0], discovery, preferTopic, useCount]), [
      [1, 'games', true, true, undefined],
      [2, 'cooking', true, true, undefined],
      [3, 'karaoke', true, true, undefined],
    ]);
    assert.deepEqual(fixture.thumbnails.map(({ template, preferTopic }) => [template.tagIds[0], preferTopic]), [['brunch', true]]);
    for (const { onPress } of fixture.buttons) onPress();
    assert.deepEqual(opened, [
      '6986dde7-62c6-4560-8431-67f2d9eaecf6',
      'dbb933f2-8ba9-4a3b-9658-2ac04609c566',
      '3ab566dd-2267-4b81-8cc6-324241ac64ab',
      'b3020e5b-1262-4105-b1f0-2a75ec4b6b3d',
    ]);
  } finally {
    await screen.close();
    delete globalThis.fixture;
  }
});
