import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('/components/ui.tsx', {
  '@/components/gallery-art': `export const SectionBanner = () => null;
    export const GalleryBack = props => { fixture.back = props; return null; };
    export const PosterHalftone = () => null, Sticker = ({kind}) => { fixture.sticker = kind; return null; };
    export const sectionFill = (section, main) => ({ friends: main ? '#FF8EB6' : '#FFD6E5', haptics: '#E4D9FA' })[section];`,
  '@/components/template-art': 'export const TemplateThumbnail = () => { fixture.thumbnail = true; return null; };',
  '@/components/ui': `export * from ${JSON.stringify(import.meta.resolve('../src/components/ui.tsx'))};`,
  '@/components/button': `export * from ${JSON.stringify(import.meta.resolve('../src/components/button.tsx'))};`,
  '@/components/icon-label': `export * from ${JSON.stringify(import.meta.resolve('../src/components/icon-label.tsx'))};`,
  '@/components/action-row': `export * from ${JSON.stringify(import.meta.resolve('../src/components/action-row.tsx'))};`,
  '@/components/filter-chip': `export * from ${JSON.stringify(import.meta.resolve('../src/components/filter-chip.tsx'))};`,
  '@/components/gallery-icon': 'export const GalleryIcon = () => null;',
  '@/components/star-score': 'export const maxScore = 5, StarPicker = () => null;',
  '@/components/feedback': 'export const FeedbackScope = ({ children }) => children, FeedbackMessage = () => null, Notice = () => null, useNoticeAnnouncement = () => {};',
  '@/test-ids': 'export const testIds = { home: { applyFilters: "apply" } };',
  '@/use-keyboard-visible': `export * from ${JSON.stringify(import.meta.resolve('../src/use-keyboard-visible.ts'))};`,
  'expo-router': 'export const useIsFocused = () => true;',
  'react-native': `
    export const AccessibilityInfo = {}, ActivityIndicator = () => null, KeyboardAvoidingView = ({children}) => children, Modal = ({children}) => children,
      Platform = { OS: 'android' }, StyleSheet = { create: styles => styles, hairlineWidth: 1 },
      Switch = () => null, useColorScheme = () => 'light',
      useWindowDimensions = () => fixture.dimensions;
    export const Keyboard = { isVisible: () => Boolean(fixture.keyboardVisible), addListener(name, callback) {
      fixture.keyboard.set(name, callback);
      return { remove() { fixture.keyboard.delete(name); } };
    } };
    export function TextInput(props) {
      fixture.inputs?.set(props.accessibilityLabel, props);
      return null;
    }
    export function Text({children}) {
      fixture.copy?.add(Array.isArray(children) ? children.join('') : children);
      return null;
    }
    export function ScrollView({children}) { fixture.scrollChildren = children; return children; }
    export function Pressable(props) {
      const label = props.accessibilityLabel ?? props.children?.props?.children;
      if (label !== undefined) {
        fixture.buttons.set(label, props);
        fixture.rowOrder?.push(label);
      }
      return props.children;
    }
    export function View({children, onLayout, style, pointerEvents, importantForAccessibility}) {
      if (importantForAccessibility === 'no' && style?.height === 1) {
        fixture.rowOrder?.push('divider');
        fixture.dividers?.push({style, pointerEvents});
      }
      if (onLayout) fixture.layouts.set(onLayout.name, {onLayout, style: [style].flat().filter(Boolean)});
      if (children?.props?.name === 'search-outline') fixture.searchGlyph = { icon: children.props, style, pointerEvents };
      return children;
    }`,
  'react-native-safe-area-context': 'export const SafeAreaView = ({children}) => children;',
  '@/theme': `export const bannerInk = "#211B2B", themedStyles = factory => () => factory(useColors()),
    useColors = () => ({ goldSurface: '#FFDF28', action: '#BBC4FF', actionSoft: '#253958', onAction: '#171D44', ink: '#FBF9EE',
      muted: '#C3C2CA', paper: '#282832', line: '#51505B', danger: '#FFADB6', dangerSoft: '#492C34' }),
    listRowInsets = { paddingHorizontal: 8 }, radius = {control: 10}, spacing = {xs: 4, sm: 8, md: 16, lg: 24},
    typography = { button: { fontSize: 15, lineHeight: 20 }, item: { lineHeight: 22 }, caption: { lineHeight: 19 } };`,
});
registerProvider('/components/button.tsx', {});
registerProvider('/components/icon-label.tsx', {});
registerProvider('/components/round-ratings.tsx', {});

registerProvider('/use-keyboard-visible.ts', {});
const { Button, ButtonRow, IconButton, Input, OptionsButton, RowGroup, Screen, ScreenHeader, ScrollScreen, SearchField, SearchToggleButton, Segments } = await import('../src/components/ui.tsx');
registerProvider('/components/listing-podium.tsx', {});
const { TemplateHighlight } = await import('../src/components/listing-podium.tsx');
registerProvider('/components/feed-filters.tsx', {});
registerProvider('/components/action-row.tsx', {});
registerProvider('/components/filter-chip.tsx', {});
const { FeedFilters, defaultRoundFilters } = await import('../src/components/feed-filters.tsx');
const { ActionRow, ChoiceRow } = await import('../src/components/action-row.tsx');
const { RatingScoreboard } = await import('../src/components/round-ratings.tsx');
const layoutEvent = (layout) => ({ nativeEvent: { layout } });
const init = (fontScale = 1) => {
  globalThis.fixture = { dimensions: { width: 400, fontScale }, buttons: new Map(), layouts: new Map(), keyboard: new Map() };
};

test('a saved ballot shows participation as updating while the aggregate still reports zero', async () => {
  for (const [isHost, votedCount, expected] of [
    [false, 0, 'Updating count…'],
    [false, 1, '1 of 1'],
    [true, 0, '0 of 1'],
  ]) {
    init(1.6);
    fixture.copy = new Set();
    const mounted = await mountProvider(RatingScoreboard, () => null, {
      summary: { invitedCount: 1, votedCount, average: null, questions: [] }, isHost, closed: false,
    });
    try {
      assert.equal(fixture.copy.has(expected), true);
      if (!isHost) assert.equal(fixture.copy.has('Saved'), true);
      if (!isHost && votedCount === 0) assert.equal(fixture.copy.has('0 of 1'), false);
    } finally { await mounted.close(); }
  }
});

test('search shares the form field frame and aligns its icons on the same row', async () => {
  init(1.6);
  fixture.inputs = new Map();
  const filter = { label: 'Filter', onPress() {}, active: true, summary: 'Newest' };
  const mounted = await mountProvider(() => createElement(Screen, null,
    createElement(Input, { accessibilityLabel: 'Name' }),
    createElement(SearchField, { label: 'Search templates', filter }),
  ), () => null);
  try {
    const merged = style => Object.assign({}, ...style.flat(Infinity).filter(Boolean));
    const field = merged(fixture.inputs.get('Name').style);
    const search = merged(fixture.inputs.get('Search templates').style);
    for (const key of ['minHeight', 'paddingHorizontal', 'borderRadius', 'borderWidth', 'borderColor', 'backgroundColor']) {
      assert.equal(search[key], field[key], key);
    }
    const { icon, style, pointerEvents } = fixture.searchGlyph;
    assert.equal(style.justifyContent, 'center');
    assert.equal(icon.size, fixture.buttons.get('Filter').children.props.size);
    assert.equal(pointerEvents, 'none');
    assert.equal(search.paddingStart, field.paddingHorizontal + icon.size + 8);
    assert.equal(fixture.buttons.get('Filter').children.props.name, 'options-outline');
    assert.equal(fixture.buttons.get('Filter').onPress, filter.onPress);
    assert.equal(fixture.buttons.get('Filter').style({ pressed: false }).filter(Boolean).at(-1).backgroundColor, '#253958');
    await act(async () => fixture.inputs.get('Search templates').onFocus({}));
    assert.equal(merged(fixture.inputs.get('Search templates').style).borderColor, '#BBC4FF');
    await act(async () => fixture.inputs.get('Search templates').onBlur({}));
    assert.equal(merged(fixture.inputs.get('Search templates').style).borderColor, field.borderColor);
  } finally { await mounted.close(); }
});

test('screen headers keep Back and the search toggle available together', async () => {
  init();
  const back = { label: 'Back to Profile', onPress() {} };
  const search = { label: 'Search groups', open: true, onPress() {} };
  const mounted = await mountProvider(() => createElement(ScreenHeader, {
    title: 'Groups', banner: 'friends', back, actions: createElement(SearchToggleButton, search),
  }), () => null);
  try {
    assert.deepEqual(fixture.back, back);
    const toggle = fixture.buttons.get('Close search');
    assert.equal(toggle.accessibilityState.expanded, true);
    assert.equal(toggle.children.props.name, 'close');
    assert.equal(toggle.onPress, search.onPress);
  } finally { await mounted.close(); }
});

test('row groups divide only visible peers and standalone rows draw no boundaries', async () => {
  init(1.6);
  fixture.rowOrder = [];
  fixture.dividers = [];
  const action = label => createElement(ActionRow, { label, onPress() {} });
  const selected = createElement(ChoiceRow, { label: 'Selected', checked: true, onPress() {} });
  const screen = await mountProvider(() => createElement(Screen, null,
    createElement(RowGroup, null, null, false),
    createElement(RowGroup, null, action('Singleton'), false),
    createElement(RowGroup, null, action('First'), null, selected, false, action('Last')),
    action('Standalone'),
  ), () => null);
  try {
    assert.deepEqual(fixture.rowOrder, ['Singleton', 'First', 'divider', 'Selected', 'divider', 'Last', 'Standalone']);
    assert.deepEqual(fixture.dividers, Array(2).fill({ style: { height: 1, backgroundColor: '#51505B' }, pointerEvents: 'none' }));
    for (const props of fixture.buttons.values()) {
      const row = Object.assign({}, ...props.style({ pressed: false }).filter(Boolean));
      assert.equal(row.borderBottomWidth, undefined);
    }
    assert.equal(fixture.buttons.get('Selected').accessibilityState.checked, true);
  } finally { await screen.close(); }
});

test('a button group uses matching columns until its measured width requires one column', async () => {
  init(1.25);
  const buttons = [
    createElement(Button, { key: 'first', label: 'Choose photo', onPress() {} }),
    false,
    createElement(Button, { key: 'last', label: 'Take photo', onPress() {} }),
  ];
  const mounted = await mountProvider(() => createElement(ButtonRow, null, buttons), () => null);
  try {
    let layout = fixture.layouts.get('onLayout');
    assert.equal(Object.assign({}, ...layout.style).flexDirection, 'row');
    const buttonStyle = (label) => Object.assign({}, ...fixture.buttons.get(label).style({ pressed: false }).filter(Boolean));
    assert.equal(buttonStyle('Choose photo').flexGrow, 1);
    assert.equal(buttonStyle('Take photo').flexGrow, 1);
    await act(async () => layout.onLayout(layoutEvent({ width: 320 })));
    layout = fixture.layouts.get('onLayout');
    assert.equal(Object.assign({}, ...layout.style).flexDirection, 'column');
    assert.equal(buttonStyle('Choose photo').flexGrow, undefined);
  } finally { await mounted.close(); }
});

test('a podium card adapts to its own width in a narrower container', async () => {
  init();
  const mounted = await mountProvider(TemplateHighlight, () => null, {
    position: 1, template: { id: 'game-night' }, title: 'Game night', detail: '3 questions', useCount: 42, expanded: false,
  });
  try {
    assert.equal(fixture.thumbnail, true);
    assert.equal(fixture.sticker, 'gold-medal');
    fixture.thumbnail = false;
    const measure = width => fixture.layouts.get('onLayout').onLayout(layoutEvent({ width }));
    await act(async () => measure(240));
    assert.equal(fixture.thumbnail, false);
    await act(async () => measure(320));
    assert.equal(fixture.thumbnail, true);
  } finally { await mounted.close(); }
});

test('Discover podium cards show their ordinal and measured use count at large text sizes', async () => {
  for (const [position, count, label] of [[1, 42, '1st · 42 measured uses'], [2, 28, '2nd · 28 measured uses'], [3, 1, '3rd · 1 measured use']]) {
    init(1.6);
    fixture.copy = new Set();
    const mounted = await mountProvider(TemplateHighlight, () => null, {
      position, template: { id: 'template' }, title: 'Game night', detail: '3 questions', useCount: count, discovery: true,
    });
    try {
      assert.ok(fixture.copy.has(label));
      assert.equal(fixture.sticker, undefined);
      assert.equal(fixture.thumbnail, undefined);
    } finally { await mounted.close(); }
  }
});

test('a short viewport scrolls the footer and a taller viewport pins the same action', async () => {
  init();
  const footer = createElement(Button, { label: 'Continue', onPress() {} });
  const mounted = await mountProvider(ScrollScreen, () => null, { footer, keyboard: true });
  const measure = (name, height) => fixture.layouts.get(name).onLayout(layoutEvent({ height }));
  const footerInScroll = () => fixture.scrollChildren.some(child => child?.props?.children === footer);
  try {
    await act(async () => { measure('measureViewport', 280); measure('measureFooter', 100); });
    assert.equal(footerInScroll(), false);
    await act(async () => measure('measureViewport', 220));
    assert.equal(footerInScroll(), true);
    await act(async () => measure('measureFooter', 64));
    assert.equal(footerInScroll(), false);
    await act(async () => { fixture.keyboardVisible = true; fixture.keyboard.get('keyboardDidShow')(); });
    assert.equal(footerInScroll(), true);
    await act(async () => { fixture.keyboardVisible = false; fixture.keyboard.get('keyboardDidHide')(); });
    assert.equal(footerInScroll(), false);
  } finally { await mounted.close(); }
});

test('selected and unselected segments reserve the same border space', async () => {
  init();
  const opts = [{ key: 'one', label: 'One' }, { key: 'two', label: 'Two' }];
  const mounted = await mountProvider(() => createElement(Segments, { options: opts, value: 'one', onChange() {} }), () => null);
  try {
    const styleFor = label => Object.assign({}, ...fixture.buttons.get(label).style({pressed: false}).filter(Boolean));
    assert.equal(styleFor('One').borderWidth, styleFor('Two').borderWidth);
    assert.equal(styleFor('Two').borderColor, 'transparent');
  } finally { await mounted.close(); }
});

test('primary buttons and enabled selections use the screen fill while neutral and danger actions keep their roles', async () => {
  const cases = [
    { accent: 'home', fill: '#FFDF28' },
    { accent: 'friends', mainAccent: true, fill: '#FF8EB6' },
    { accent: 'haptics', fill: '#E4D9FA' },
    { accent: undefined, fill: undefined },
  ];
  for (const { accent, mainAccent, fill } of cases) {
    init();
    const actions = [
      { label: 'Primary', variant: 'primary' },
      { label: 'Secondary', variant: 'secondary' },
      { label: 'Danger', variant: 'danger' },
    ];
    const options = [{ key: 'one', label: 'One' }, { key: 'two', label: 'Two' }];
    const mounted = await mountProvider(() => createElement(Screen, { accent, mainAccent },
      ...actions.map(action => createElement(Button, { ...action, key: action.label, onPress() {} })),
      createElement(Segments, { options, value: 'one', onChange() {} }),
      createElement(Segments, { options: [{ key: 'three', label: 'Three' }], value: 'three', disabled: true, onChange() {} }),
    ), () => null);
    try {
      const propsFor = label => fixture.buttons.get(label);
      const styleFor = label => Object.assign({}, ...propsFor(label).style({ pressed: false }).filter(Boolean));
      const textColor = label => {
        const children = propsFor(label).children;
        return Object.assign({}, ...(Array.isArray(children) ? children.at(-1) : children).props.style.filter(Boolean)).color;
      };
      assert.equal(styleFor('Primary').backgroundColor, fill ?? '#BBC4FF');
      assert.equal(textColor('Primary'), fill ? '#211B2B' : '#171D44');
      assert.equal(styleFor('Secondary').backgroundColor, '#282832');
      assert.equal(textColor('Secondary'), fill ? '#FBF9EE' : '#BBC4FF');
      assert.equal(styleFor('Danger').backgroundColor, '#492C34');
      assert.equal(textColor('Danger'), '#FFADB6');
      assert.equal(styleFor('One').backgroundColor, fill ?? '#282832');
      assert.equal(textColor('One'), fill ? '#211B2B' : '#FBF9EE');
      assert.equal(styleFor('Two').backgroundColor, undefined);
      assert.equal(styleFor('Three').backgroundColor, '#282832');
      assert.deepEqual(propsFor('Three').accessibilityState, { selected: true, disabled: true });
    } finally { await mounted.close(); }
  }
});

test('Home filter selections and the active toolbar button use gold inside the modal and on Home', async () => {
  init();
  const mounted = await mountProvider(() => createElement(Screen, { accent: 'home' },
    createElement(IconButton, { label: 'Filters applied', icon: 'options-outline', accent: true, onPress() {} }),
    createElement(IconButton, { label: 'Filters', icon: 'options-outline', onPress() {} }),
    createElement(FeedFilters, { filters: defaultRoundFilters, onApply() {}, onClose() {} }),
  ), () => null);
  const propsFor = label => fixture.buttons.get(label);
  const styleFor = label => {
    const { style } = propsFor(label);
    return Object.assign({}, ...(typeof style === 'function' ? style({ pressed: false }) : style).filter(Boolean));
  };
  const sortIndicator = label => Object.assign({}, ...propsFor(label).children.at(-1).props.style.filter(Boolean));
  try {
    assert.equal(styleFor('Filters applied').backgroundColor, '#FFDF28');
    assert.equal(propsFor('Filters applied').children.props.color, '#211B2B');
    assert.equal(styleFor('Filters').backgroundColor, undefined);
    assert.equal(styleFor('All years').backgroundColor, '#FFDF28');
    assert.equal(styleFor('All years').paddingHorizontal, 16);
    assert.equal(sortIndicator('Recent').backgroundColor, '#FFDF28');
    assert.equal(styleFor('Apply filters').backgroundColor, '#FFDF28');
    await act(async () => propsFor('Average').onPress());
    assert.equal(sortIndicator('Average').backgroundColor, '#FFDF28');
    assert.equal(sortIndicator('Recent').backgroundColor, undefined);
    assert.equal(propsFor('Average').accessibilityState.checked, true);
  } finally { await mounted.close(); }
});

test('choice rows tint only the checked indicator and keep disabled controls legible', async () => {
  init();
  const mounted = await mountProvider(() => createElement(Screen, { accent: 'friends', mainAccent: true },
    createElement(ChoiceRow, { label: 'Checked', checked: true, onPress() {} }),
    createElement(ChoiceRow, { label: 'Unchecked', checked: false, onPress() {} }),
    createElement(ChoiceRow, { label: 'Disabled', checked: true, disabled: true, role: 'radio', onPress() {} }),
  ), () => null);
  try {
    const indicator = label => fixture.buttons.get(label).children.at(-1).props;
    const background = label => Object.assign({}, ...indicator(label).style.filter(Boolean)).backgroundColor;
    assert.equal(background('Checked'), '#FF8EB6');
    assert.equal(indicator('Checked').children.props.color, '#211B2B');
    assert.equal(background('Unchecked'), undefined);
    assert.equal(background('Disabled'), undefined);
    assert.equal(indicator('Disabled').children.props.name, 'radio-button-on');
  } finally { await mounted.close(); }
});

test('an unranked template highlight shows its artwork without a medal', async () => {
  init();
  const mounted = await mountProvider(TemplateHighlight, () => null, {
    position: 2, template: { id: 'dinner' }, title: 'Dinner', detail: '3 questions · On this phone',
  });
  try {
    assert.equal(fixture.thumbnail, true);
    assert.equal(fixture.sticker, undefined);
  } finally { await mounted.close(); }
});

test('a personal template keeps separate preview and options targets at large text sizes', async () => {
  init(1.6);
  const presses = [];
  const mounted = await mountProvider(TemplateHighlight, () => null, {
    position: 1, template: { id: 'dinner' }, title: 'Dinner', detail: '3 questions · On this phone',
    preview: {
      label: 'Dinner, 3 questions, On this phone', onPress: () => presses.push('preview'),
      options: { label: 'Options for Dinner', onPress: () => presses.push('options') },
    },
  });
  try {
    const preview = fixture.buttons.get('Dinner, 3 questions, On this phone');
    const options = fixture.buttons.get('Options for Dinner');
    await act(async () => fixture.layouts.get('onLayout').onLayout(layoutEvent({ width: 235 })));
    assert.equal(fixture.thumbnail, undefined);
    const style = Object.assign({}, ...options.style({ pressed: false }).filter(Boolean));
    assert.equal(style.width, 48);
    assert.equal(style.height, 48);
    const icon = options.children.at(-1).props.children.props;
    assert.equal(icon.color, '#211E28');
    await act(async () => options.onPress());
    assert.deepEqual(presses, ['options']);
    await act(async () => preview.onPress());
    assert.deepEqual(presses, ['options', 'preview']);
  } finally { await mounted.close(); }
});

test('the options button uses a chevron and keeps distinct tap and long-press actions', async () => {
  init();
  const presses = [];
  const mounted = await mountProvider(() => createElement(OptionsButton, {
    label: 'Options for question 2',
    accessibilityHint: 'Move or remove this question.',
    onPress: () => presses.push('options'),
    onLongPress: () => presses.push('reorder'),
  }), () => null);
  try {
    const options = fixture.buttons.get('Options for question 2');
    const [target, icon] = [
      options.style({ pressed: false })[0],
      options.children.at(-1).props.children.props,
    ];
    assert.equal(target.width, 48);
    assert.equal(target.height, 48);
    assert.equal(icon.name, 'chevron-down');
    assert.equal(icon.color, '#C3C2CA');
    assert.equal(options.accessibilityHint, 'Move or remove this question.');
    await act(async () => options.onLongPress());
    assert.deepEqual(presses, ['reorder']);
    await act(async () => options.onPress());
    assert.deepEqual(presses, ['reorder', 'options']);
  } finally { await mounted.close(); }
});
