import assert from 'node:assert/strict';

import { act, createElement } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("@/design-system/icons/gallery-art", () => ({ SectionBanner: () => null, GalleryBack: props => { fixture.back = props; return null; }, PosterHalftone: () => null, Sticker: ({kind}) => { fixture.sticker = kind; return null; }, sectionFill: (section, main) => ({ friends: main ? '#FF8EB6' : '#FFD6E5', haptics: '#E4D9FA' })[section] }));
jest.doMock("@/features/templates/template-art", () => ({ TemplateThumbnail: () => { fixture.thumbnail = true; return null; } }));
jest.doMock("@/design-system/icons/gallery-icon", () => ({ GalleryIcon: ({ name }) => { fixture.icons?.add(name); return null; } }));
jest.doMock("@/design-system/primitives/star-score", () => ({ maxScore: 5, StarPicker: () => null }));
jest.doMock("@/design-system/feedback/feedback", () => ({ FeedbackScope: ({ children }) => children, FeedbackMessage: () => null, Notice: () => null, useNoticeAnnouncement: () => {} }));
jest.doMock("@/test-ids", () => ({ testIds: { home: { applyFilters: "apply" } } }));
jest.doMock("expo-router", () => ({ useIsFocused: () => true }));
jest.doMock("react-native", () => {
  function TextInput(props) {
      fixture.inputs?.set(props.accessibilityLabel, props);
      return null;
    }
  function Text({children}) {
      fixture.copy?.add(Array.isArray(children) ? children.join('') : children);
      return null;
    }
  function ScrollView({children}) { fixture.scrollChildren = children; return children; }
  function Pressable(props) {
      const label = props.accessibilityLabel ?? props.children?.props?.children;
      if (label !== undefined) {
        fixture.buttons.set(label, props);
        fixture.rowOrder?.push(label);
      }
      return props.children;
    }
  function View({children, onLayout, style, pointerEvents, importantForAccessibility, accessibilityViewIsModal}) {
      if (importantForAccessibility === 'no' && style?.height !== undefined) {
        fixture.rowOrder?.push('divider');
        fixture.dividers?.push({style, pointerEvents});
      }
      if (onLayout) fixture.layouts.set(onLayout.name, {onLayout, style: [style].flat().filter(Boolean)});
      if (accessibilityViewIsModal) fixture.screenFrames?.push(Object.assign({}, ...[style].flat()));
      if (children?.props?.name === 'search-outline') fixture.searchGlyph = { icon: children.props, style, pointerEvents };
      return children;
    }
  return { AccessibilityInfo: {}, ActivityIndicator: () => null, I18nManager: { get isRTL() { return Boolean(fixture.rtl); } }, KeyboardAvoidingView: ({children}) => children, Modal: ({children}) => children, Platform: { OS: 'android' }, StyleSheet: { create: styles => styles, hairlineWidth: 0.4 }, Switch: () => null, useColorScheme: () => 'light', useWindowDimensions: () => fixture.dimensions, Keyboard: { isVisible: () => Boolean(fixture.keyboardVisible), addListener(name, callback) {
      fixture.keyboard.set(name, callback);
      return { remove() { fixture.keyboard.delete(name); } };
    } }, TextInput, Text, ScrollView, Pressable, View };
});
jest.doMock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children, edges }) => { fixture.nativeEdges = edges; return children; },
  useSafeAreaInsets: () => fixture.insets ?? { top: 0, bottom: 0, left: 0, right: 0 },
}));
jest.doMock("@/design-system/tokens", () => {
  const bannerInk = "#211B2B", themedStyles = factory => () => factory(useColors()),
    useColors = () => ({ goldSurface: '#FFDF28', action: '#BBC4FF', actionSoft: '#253958', onAction: '#171D44', ink: '#FBF9EE',
      muted: '#C3C2CA', paper: '#282832', line: '#51505B', inputOutline: '#81818D', danger: '#FFADB6', dangerSoft: '#492C34' }),
    listRowInsets = { paddingHorizontal: 8 }, radius = {control: 10, surface: 12}, spacing = {xs: 4, sm: 8, md: 16, lg: 24},
    typography = { button: { fontSize: 15, lineHeight: 20 }, item: { lineHeight: 22 }, caption: { lineHeight: 19 } };
  return { ...jest.requireActual("@/design-system/tokens/semantic"), bannerInk, themedStyles, useColors, listRowInsets, radius, spacing, typography };
});

const { Button, ButtonRow, IconButton, Input, OptionsButton, RowGroup, Screen, ScreenHeader, ScreenModal, ScrollScreen, SearchField, SearchToggleButton, SectionHeading, Segments } = require('../src/design-system/ui.ts');

const { TemplateHighlight } = require('../src/features/templates/listing-podium.tsx');

const { FeedFilters } = require('../src/features/feed/feed-filters.tsx');
const { defaultRoundFilters } = require('../src/home-filters.ts');
const { ActionRow, ChoiceRow } = require('../src/design-system/primitives/action-row.tsx');
const layoutEvent = (layout) => ({ nativeEvent: { layout } });
const init = (fontScale = 1) => {
  globalThis.fixture = { dimensions: { width: 400, fontScale }, buttons: new Map(), layouts: new Map(), keyboard: new Map() };
};

test('new screen shells get the measured insets on their first render', async () => {
  init();
  fixture.insets = { top: 29, bottom: 21, left: 6, right: 11 };
  async function firstPadding(Shell, props) {
    fixture.screenFrames = [];
    const mounted = await mountProvider(Shell, () => null, { accessibilityViewIsModal: true, ...props });
    await mounted.close();
    const [{ paddingTop, paddingBottom, paddingStart, paddingEnd }] = fixture.screenFrames;
    return [paddingTop, paddingBottom, paddingStart, paddingEnd];
  }

  assert.deepEqual(await firstPadding(ScrollScreen), [29, 21, 6, 11]);
  assert.deepEqual(await firstPadding(Screen), [29, 21, 6, 11]);
  assert.deepEqual(await firstPadding(Screen, { tab: true }), [29, 0, 6, 11]);
  fixture.rtl = true;
  assert.deepEqual(await firstPadding(Screen), [29, 21, 11, 6]);
  assert.equal(fixture.nativeEdges, undefined);

  await mountProvider(() => createElement(ScreenModal, null, createElement(Screen)), () => null);
  assert.deepEqual(fixture.nativeEdges, ['top', 'left', 'right', 'bottom']);
});

test('search shares the form field frame and aligns its icons on the same row', async () => {
  init(1.6);
  fixture.inputs = new Map();
  const filter = { label: 'Filter', onPress() {}, active: true, summary: 'Newest' };
  await mountProvider(() => createElement(Screen, null,
    createElement(Input, { accessibilityLabel: 'Name' }),
    createElement(SearchField, { label: 'Search templates', filter }),
  ), () => null);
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
  assert.equal(field.borderColor, '#81818D');
  assert.equal(merged(fixture.inputs.get('Search templates').style).borderColor, field.borderColor);
});

test('screen headers keep Back and the search toggle available together', async () => {
  init();
  const back = { label: 'Back to Profile', onPress() {} };
  const search = { label: 'Search groups', open: true, onPress() {} };
  await mountProvider(() => createElement(ScreenHeader, {
    title: 'Groups', banner: 'friends', back, actions: createElement(SearchToggleButton, search),
  }), () => null);
  assert.deepEqual(fixture.back, back);
  const toggle = fixture.buttons.get('Close search');
  assert.equal(toggle.accessibilityState.expanded, true);
  assert.equal(toggle.children.props.name, 'close');
  assert.equal(toggle.onPress, search.onPress);
});

test('row groups divide only visible peers and standalone rows draw no boundaries', async () => {
  init(1.6);
  fixture.rowOrder = [];
  fixture.dividers = [];
  const action = label => createElement(ActionRow, { label, onPress() {} });
  const selected = createElement(ChoiceRow, { label: 'Selected', checked: true, onPress() {} });
  await mountProvider(() => createElement(Screen, null,
    createElement(RowGroup, null, null, false),
    createElement(RowGroup, null, action('Singleton'), false),
    createElement(RowGroup, null, action('First'), null, selected, false, action('Last')),
    createElement(SectionHeading, { title: 'Separate section', divided: true }),
    action('Standalone'),
  ), () => null);
  assert.deepEqual(fixture.rowOrder, ['Singleton', 'First', 'divider', 'Selected', 'divider', 'Last', 'divider', 'Standalone']);
  assert.deepEqual(fixture.dividers, Array(3).fill({ style: { height: 1, backgroundColor: '#51505B' }, pointerEvents: 'none' }));
  for (const props of fixture.buttons.values()) {
    const row = Object.assign({}, ...props.style({ pressed: false }).filter(Boolean));
    assert.equal(row.borderBottomWidth, undefined);
  }
  assert.equal(fixture.buttons.get('Selected').accessibilityState.checked, true);
});

test('a button group uses matching columns until its measured width requires one column', async () => {
  init(1.25);
  const buttons = [
    createElement(Button, { key: 'first', label: 'Choose photo', onPress() {} }),
    false,
    createElement(Button, { key: 'last', label: 'Take photo', onPress() {} }),
  ];
  await mountProvider(() => createElement(ButtonRow, null, buttons), () => null);
  let layout = fixture.layouts.get('onLayout');
  assert.equal(Object.assign({}, ...layout.style).flexDirection, 'row');
  const buttonStyle = (label) => Object.assign({}, ...fixture.buttons.get(label).style({ pressed: false }).filter(Boolean));
  assert.equal(buttonStyle('Choose photo').flexGrow, 1);
  assert.equal(buttonStyle('Take photo').flexGrow, 1);
  await act(async () => layout.onLayout(layoutEvent({ width: 320 })));
  layout = fixture.layouts.get('onLayout');
  assert.equal(Object.assign({}, ...layout.style).flexDirection, 'column');
  assert.equal(buttonStyle('Choose photo').flexGrow, undefined);
});

test('a podium card adapts to its own width in a narrower container', async () => {
  init();
  await mountProvider(TemplateHighlight, () => null, {
    position: 1, template: { id: 'game-night' }, title: 'Game night', detail: '3 questions', useCount: 42, expanded: false,
  });
  assert.equal(fixture.thumbnail, true);
  assert.equal(fixture.sticker, 'gold-medal');
  fixture.thumbnail = false;
  const measure = width => fixture.layouts.get('onLayout').onLayout(layoutEvent({ width }));
  await act(async () => measure(240));
  assert.equal(fixture.thumbnail, false);
  await act(async () => measure(320));
  assert.equal(fixture.thumbnail, true);
});

test('only positive Most used counts earn medals at large text sizes', async () => {
  for (const [position, count, medal, label, paper, showMedal = true] of [
    [1, 42, undefined, '42 recorded rounds', '#E4EFFA', false],
    [1, 0, undefined, 'No recorded rounds yet', '#E4EFFA'],
    [1, 42, 'gold-medal', '42 recorded rounds', '#FCEDBA'],
    [2, 28, 'silver-medal', '28 recorded rounds', '#E5EBF5'],
    [3, 1, 'bronze-medal', '1 recorded round', '#F5DCCD'],
  ]) {
    init(1.6);
    fixture.copy = new Set();
    const mounted = await mountProvider(TemplateHighlight, () => null, {
      position, template: { id: 'template' }, title: 'Game night', detail: '3 questions', useCount: count, showMedal, discovery: true,
    });
    try {
      assert.ok(fixture.copy.has(label));
      assert.equal(fixture.sticker, medal);
      assert.equal(fixture.thumbnail, undefined);
      assert.equal(Object.assign({}, ...fixture.layouts.get('onLayout').style).backgroundColor, paper);
    } finally { await mounted.close(); }
  }
});

test('a short viewport scrolls the footer and a taller viewport pins the same action', async () => {
  init();
  const footer = createElement(Button, { label: 'Continue', onPress() {} });
  await mountProvider(ScrollScreen, () => null, { footer, keyboard: true });
  const measure = (name, height) => fixture.layouts.get(name).onLayout(layoutEvent({ height }));
  const footerInScroll = () => fixture.scrollChildren.some(child => child?.props?.children === footer);
  const initialChildren = fixture.scrollChildren;
  await act(async () => { measure('measureViewport', 280); measure('measureFooter', 100); });
  assert.equal(footerInScroll(), false);
  assert.strictEqual(fixture.scrollChildren, initialChildren, 'layout measurements that still fit preserve the screen');
  await act(async () => measure('measureViewport', 220));
  assert.equal(footerInScroll(), true);
  await act(async () => measure('measureFooter', 64));
  assert.equal(footerInScroll(), false);
  await act(async () => { fixture.keyboardVisible = true; fixture.keyboard.get('keyboardDidShow')(); });
  assert.equal(footerInScroll(), true);
  await act(async () => { fixture.keyboardVisible = false; fixture.keyboard.get('keyboardDidHide')(); });
  assert.equal(footerInScroll(), false);
});

test('selected and unselected segments reserve the same border space', async () => {
  init();
  const opts = [{ key: 'one', label: 'One' }, { key: 'two', label: 'Two' }];
  await mountProvider(() => createElement(Segments, { options: opts, value: 'one', onChange() {} }), () => null);
  const styleFor = label => Object.assign({}, ...fixture.buttons.get(label).style({pressed: false}).filter(Boolean));
  assert.equal(styleFor('One').borderWidth, styleFor('Two').borderWidth);
  assert.equal(styleFor('Two').borderColor, 'transparent');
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
  fixture.dividers = [];
  fixture.copy = new Set();
  await mountProvider(() => createElement(Screen, { accent: 'home' },
    createElement(IconButton, { label: 'Filters applied', icon: 'options-outline', accent: true, onPress() {} }),
    createElement(IconButton, { label: 'Filters', icon: 'options-outline', onPress() {} }),
    createElement(FeedFilters, { filters: defaultRoundFilters, onApply() {}, onClose() {} }),
  ), () => null);
  const propsFor = label => fixture.buttons.get(label);
  const styleFor = label => {
    const { style } = propsFor(label);
    return Object.assign({}, ...(typeof style === 'function' ? style({ pressed: false }) : style).filter(Boolean));
  };
  const sortIndicator = label => propsFor(label).children.at(-1).props.children.props;
  assert.equal(styleFor('Filters applied').backgroundColor, '#FFDF28');
  assert.equal(propsFor('Filters applied').children.props.color, '#211B2B');
  assert.equal(styleFor('Filters').backgroundColor, undefined);
  const chipStyle = label => Object.assign({}, ...propsFor(label).children.props.style.filter(Boolean));
  assert.equal(chipStyle('All years').backgroundColor, '#FFDF28');
  assert.equal(chipStyle('All years').paddingHorizontal, 10);
  assert.equal(chipStyle('All').backgroundColor, '#FFDF28');
  assert.equal(chipStyle('All').minHeight, 38);
  assert.equal(chipStyle('All').borderRadius, chipStyle('Open').borderRadius);
  assert.equal(chipStyle('All').borderRadius, 10);
  assert.equal(styleFor('Apply filters').borderRadius, 12);
  assert.equal(sortIndicator('Newest first').fill, '#FFDF28');
  assert.equal(styleFor('Apply filters').backgroundColor, '#FFDF28');
  assert.equal(fixture.dividers.length, 5);
  assert.equal(fixture.copy.has('Month'), false);
  await act(async () => propsFor('Highest average').onPress());
  assert.equal(sortIndicator('Highest average').fill, '#FFDF28');
  assert.equal(sortIndicator('Newest first').fill, undefined);
  assert.equal(propsFor('Highest average').accessibilityState.checked, true);
  assert.equal(propsFor('All years').accessibilityState.checked, true);
  fixture.dividers.length = 0;
  await act(async () => propsFor(String(new Date().getFullYear())).onPress());
  assert.equal(fixture.copy.has('Month'), true);
  assert.equal(fixture.dividers.length, 5);
});

test('choice rows tint only the checked indicator and keep disabled controls legible', async () => {
  init();
  await mountProvider(() => createElement(Screen, { accent: 'friends', mainAccent: true },
    createElement(ChoiceRow, { label: 'Checked', checked: true, onPress() {} }),
    createElement(ChoiceRow, { label: 'Unchecked', checked: false, onPress() {} }),
    createElement(ChoiceRow, { label: 'Disabled', checked: true, disabled: true, role: 'radio', onPress() {} }),
  ), () => null);
  const indicator = label => fixture.buttons.get(label).children.at(-1).props;
  const background = label => Object.assign({}, ...indicator(label).style.filter(Boolean)).backgroundColor;
  assert.equal(background('Checked'), '#FF8EB6');
  assert.equal(indicator('Checked').children.props.color, '#211B2B');
  assert.equal(background('Unchecked'), undefined);
  assert.equal(background('Disabled'), undefined);
  assert.equal(indicator('Disabled').children.props.name, 'radio-button-on');
});

test('an unranked template highlight shows its artwork without a medal', async () => {
  init();
  await mountProvider(TemplateHighlight, () => null, {
    position: 3, template: { id: 'dinner' }, title: 'Dinner', detail: '3 questions · On this phone',
  });
  assert.equal(fixture.thumbnail, true);
  assert.equal(fixture.sticker, undefined);
  assert.equal(Object.assign({}, ...fixture.layouts.get('onLayout').style).backgroundColor, '#E4EFFA');
});

test('a personal template with options keeps separate targets without repeating the chevron', async () => {
  init(1.6);
  fixture.icons = new Set();
  const presses = [];
  await mountProvider(TemplateHighlight, () => null, {
    template: { id: 'dinner' }, title: 'Dinner', detail: '3 questions · On this phone',
    preview: {
      label: 'Dinner, 3 questions, On this phone', onPress: () => presses.push('preview'),
      options: { label: 'Options for Dinner', onPress: () => presses.push('options') },
    },
  });
  const preview = fixture.buttons.get('Dinner, 3 questions, On this phone');
  const options = fixture.buttons.get('Options for Dinner');
  assert.deepEqual([...fixture.icons], ['ellipsis-horizontal']);
  fixture.icons.clear();
  await act(async () => fixture.layouts.get('onLayout').onLayout(layoutEvent({ width: 235 })));
  assert.equal(fixture.thumbnail, undefined);
  assert.deepEqual([...fixture.icons], ['ellipsis-horizontal']);
  const style = Object.assign({}, ...options.style({ pressed: false }).filter(Boolean));
  assert.equal(style.width, 48);
  assert.equal(style.height, 48);
  const icon = options.children.at(-1).props.children.props;
  assert.equal(icon.color, '#211E28');
  await act(async () => options.onPress());
  assert.deepEqual(presses, ['options']);
  await act(async () => preview.onPress());
  assert.deepEqual(presses, ['options', 'preview']);
});

test('a Discover highlight has separate preview and favourite targets at narrow widths', async () => {
  init(1.6);
  fixture.icons = new Set();
  const presses = [];
  const label = 'Dinner, 3 questions, No template ratings yet';
  const favourite = 'Add Dinner to favourites';
  const mounted = await mountProvider(TemplateHighlight, () => null, {
    position: 2, template: { id: 'dinner' }, title: 'Dinner', detail: '3 questions · Unrated',
    discovery: true, expanded: false, preview: {
      label, onPress: () => presses.push('preview'),
      trailingAction: createElement(IconButton, { label: favourite, icon: 'heart-outline', onPress: () => presses.push('favourite') }),
    },
  });
  try {
    await act(async () => fixture.layouts.get('onLayout').onLayout(layoutEvent({ width: 235 })));
    assert.deepEqual([...fixture.buttons.keys()].sort(), [favourite, label]);
    assert.deepEqual([...fixture.icons], ['heart-outline']);
    await act(async () => fixture.buttons.get(label).onPress());
    await act(async () => fixture.buttons.get(favourite).onPress());
    assert.deepEqual(presses, ['preview', 'favourite']);
  } finally { await mounted.close(); }
});

test('the options button uses a chevron and keeps distinct tap and long-press actions', async () => {
  init();
  const presses = [];
  await mountProvider(() => createElement(OptionsButton, {
    label: 'Options for question 2',
    accessibilityHint: 'Move or remove this question.',
    onPress: () => presses.push('options'),
    onLongPress: () => presses.push('reorder'),
  }), () => null);
  const options = fixture.buttons.get('Options for question 2');
  const [target, icon] = [
    options.style({ pressed: false })[0],
    options.children.at(-1).props.children.props,
  ];
  assert.equal(target.width, 48);
  assert.equal(target.height, 48);
  assert.equal(icon.name, 'ellipsis-horizontal');
  assert.equal(icon.color, '#C3C2CA');
  assert.equal(options.accessibilityHint, 'Move or remove this question.');
  await act(async () => options.onLongPress());
  assert.deepEqual(presses, ['reorder']);
  await act(async () => options.onPress());
  assert.deepEqual(presses, ['reorder', 'options']);
});

test('large template searches keep the scope visible with a single filter button', async () => {
  init(2);
  fixture.copy = new Set();
  fixture.inputs = new Map();
  fixture.rowOrder = [];
  const label = 'Search by template title or creator @username';
  const filter = { label: 'Filter and sort · Most used', summary: 'Most used', interactiveSummary: true, onPress() {} };
  const screen = await mountProvider(SearchField, () => null, { label, filter, wrapLabel: true });
  try {
    assert.ok(fixture.copy.has(label));
    assert.equal(fixture.inputs.get(label).placeholder, 'Search');
    assert.deepEqual(fixture.rowOrder, [filter.label]);
    assert.equal(fixture.buttons.get(filter.label).onPress, filter.onPress);
  } finally { await screen.close(); }
});
