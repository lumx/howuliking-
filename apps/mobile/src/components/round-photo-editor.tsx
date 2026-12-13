import { type ComponentRef, type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, type TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { GestureDetector, useExclusiveGestures, usePanGesture, usePinchGesture, useRotationGesture,
  useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import { ActionFooter, Button, IconButton, Input, RowGroup, Segments, useContentWidth, useSelectionColors } from '@/components/ui';
import { CropPreview, usePhotoSize } from '@/components/photo-framing-editor';
import { Dialog } from '@/components/dialog';
import { ChoiceRow } from '@/components/action-row';
import { extendPhotoStroke, inkColors, inkTools, maxPhotoStrokes, photoInkPoint, type InkColor, type InkTool,
  type PhotoStroke } from '@/photo-ink';
import { frameRectangles, homePosterCrop, photoPlacement, photoSizeAfterRotation, transformPhotoFrame, type PhotoFrame } from '@/photo-framing';
import { adjustPhotoOverlay, maxOverlayText, maxPhotoOverlays, photoEmojis, photoStickers, photoTextColors,
  type PhotoOverlay, type PhotoTextAppearance } from '@/photo-overlays';
import { photoOverlayAt } from '@/render-photo-overlays';
import { useKeyboardVisible } from '@/use-keyboard-visible';
import { testIds } from '@/test-ids';
import { radius, spacing, themedStyles, typography } from '@/theme';

export type RoundPhotoEditorHandle = { collapse: () => void };

type Props = {
  ref?: Ref<RoundPhotoEditorHandle>;
  uri: string;
  initialFrame: PhotoFrame;
  initiallyCollapsed?: boolean;
  initialOverlays?: PhotoOverlay[];
  disabled?: boolean;
  onChange: (frame: PhotoFrame, overlays: PhotoOverlay[]) => void;
  onInteracting: (interacting: boolean) => void;
  onChangePhoto: () => void;
  onTakePhoto: () => void;
  captionRef?: Ref<ComponentRef<typeof TextInput>>;
};
type Edits = { frame: PhotoFrame; layers: PhotoOverlay[] };
type TextLayer = Extract<PhotoOverlay, { kind: 'text' }>;
type Point = { x: number; y: number };
type Transform = 'drag' | 'pinch' | 'twist';
const defaultLayers: PhotoOverlay[] = [];
const drawingTools = (Object.keys(inkTools) as InkTool[]).map(key => ({ key, label: inkTools[key] }));
const penWidths = { thin: 3, medium: 6, thick: 11 } as const;
const widthOptions = [{ key: 'thin', label: 'Thin' }, { key: 'medium', label: 'Medium' }, { key: 'thick', label: 'Thick' }] as const;
const typeOptions = [{ key: 'shadow', label: 'Plain' }, { key: 'label', label: 'Label' }, { key: 'serif', label: 'Serif' }] as const;
const textPalette = {
  cream: { name: 'White', color: photoTextColors.cream },
  gold: { name: 'Yellow', color: photoTextColors.gold },
  rose: { name: 'Pink', color: photoTextColors.rose },
  blue: { name: 'Blue', color: photoTextColors.blue },
  black: { name: 'Black', color: photoTextColors.black },
};
const inkPalette = {
  white: { name: 'White', color: inkColors.white },
  yellow: { name: 'Yellow', color: inkColors.yellow },
  coral: { name: 'Coral', color: inkColors.coral },
  blue: { name: 'Blue', color: inkColors.blue },
  black: { name: 'Black', color: inkColors.black },
};
const textLooks = [...typeOptions, { key: 'italic', label: 'Italic' }] as const;

export function RoundPhotoEditor({ ref, uri, initiallyCollapsed = false, initialFrame, initialOverlays = defaultLayers, disabled,
  onChange, onInteracting, onChangePhoto, onTakePhoto, captionRef }: Props) {
  const styles = useStyles();
  const { dimensions, imageError } = usePhotoSize(uri);
  const { onLayout, availableWidth, textWidth } = useContentWidth();
  const [edits, setEdits] = useState<Edits>({ frame: initialFrame, layers: initialOverlays });
  const current = useRef(edits);
  const history = useRef<Edits[]>([]);
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);
  const typing = useKeyboardVisible(collapsed && initiallyCollapsed);
  const [canUndo, setCanUndo] = useState(false);
  const [mode, setMode] = useState<'draw' | 'text'>();
  const [menu, setMenu] = useState<'tools' | 'emoji'>();
  const [selected, setSelected] = useState<string>();
  const [text, setText] = useState<TextLayer>();
  const [focusText, setFocusText] = useState(false);
  const textBefore = useRef<Edits>(undefined);
  const [tool, setTool] = useState<InkTool>('pen');
  const [color, setColor] = useState<InkColor>('yellow');
  const [weight, setWeight] = useState<keyof typeof penWidths>('medium');
  const [previewStroke, setPreviewStroke] = useState<PhotoStroke>();
  const ink = useRef<PhotoStroke>(undefined);
  const gestureBefore = useRef<Edits>(undefined);
  const gestureTarget = useRef<string>(undefined);
  const active = useRef(new Set<Transform>());
  const touchStart = useRef<Point>(undefined);
  const redraw = useRef<number>(undefined);
  const onInteractingRef = useRef(onInteracting);
  onInteractingRef.current = onInteracting;
  useEffect(() => () => {
    if (redraw.current !== undefined) cancelAnimationFrame(redraw.current);
    if (active.current.size) onInteractingRef.current(false);
  }, []);

  const { frame, layers } = edits;
  const oriented = useMemo(() => dimensions && photoSizeAfterRotation(dimensions, frame.rotation), [dimensions, frame.rotation]);
  const crops = useMemo(() => oriented && frameRectangles(oriented.width, oriented.height, frame), [frame, oriented]);
  const openingWidth = crops ? Math.min(availableWidth, 270 * crops.detail.width / crops.detail.height) : 0;
  const openingHeight = crops && openingWidth ? openingWidth * crops.detail.height / crops.detail.width : 0;
  const poster = useMemo(() => crops && availableWidth > 2 ? homePosterCrop(crops.detail, availableWidth - 2) : undefined, [availableWidth, crops]);
  const ready = Boolean(dimensions && oriented && crops && openingWidth && openingHeight && !imageError && !disabled);
  const compactPreviews = textWidth < 270;
  const atDrawingLimit = (frame.ink?.length ?? 0) >= maxPhotoStrokes;

  function queueRedraw() {
    redraw.current ??= requestAnimationFrame(() => {
      redraw.current = undefined;
      setEdits(current.current);
      setPreviewStroke(ink.current);
    });
  }

  function record(before: Edits, next: Edits) {
    if (before === next) return;
    if (history.current.length === 24) history.current.shift();
    history.current.push(before);
    setCanUndo(true);
  }

  function publish(next: Edits) {
    current.current = next;
    setEdits(next);
    onChange(next.frame, next.layers);
  }

  function finishText() {
    if (textBefore.current) record(textBefore.current, current.current);
    textBefore.current = undefined;
    setText(undefined);
    if (mode === 'text') setMode(undefined);
  }

  function openText(layer?: TextLayer) {
    if (layer && text?.id === layer.id) return;
    finishText();
    textBefore.current = current.current;
    const shift = (current.current.layers.length % 4) * 0.06;
    const next = layer ?? { id: randomUUID(), kind: 'text', text: '', x: 0.5 + shift, y: 0.42 - shift,
      scale: 1, rotation: 0, look: 'shadow' };
    setSelected(next.id);
    setText(next);
    setFocusText(!layer);
    setMode('text');
  }

  function changeText(change: PhotoTextAppearance & { text?: string }) {
    if (!text || disabled) return;
    const existing = current.current.layers.find(layer => layer.id === text.id);
    const next = { ...text, ...(existing?.kind === 'text' ? existing : undefined), ...change };
    const list = current.current.layers;
    const updated = !next.text.trim() ? list.filter(layer => layer.id !== next.id)
      : existing ? list.map(layer => layer.id === next.id ? next : layer) : [...list, next];
    setText(next);
    if (existing || updated.length !== list.length) publish({ frame: current.current.frame, layers: updated });
  }

  function editLayer(layer?: PhotoOverlay) {
    setSelected(layer?.id);
    if (layer?.kind === 'text') openText(layer);
    else finishText();
  }

  function removeLayer(id: string) {
    const before = current.current;
    publish({ frame: before.frame, layers: before.layers.filter(layer => layer.id !== id) });
    if (textBefore.current) finishText();
    else record(before, current.current);
    setSelected(undefined);
  }

  function undo() {
    finishText();
    const before = history.current.pop();
    if (before) publish(before);
    setCanUndo(history.current.length > 0);
    setSelected(undefined);
  }

  function mapPoint({ x, y }: Point) {
    return { x: x / openingWidth, y: y / openingHeight };
  }

  function hit(point: Point) {
    if (crops) return photoOverlayAt(current.current.layers, crops.detail, mapPoint(point), 8 * crops.detail.width / openingWidth);
  }

  function begin(kind: Transform, at: Point) {
    if (!ready || (mode === 'draw' && (!dimensions || !crops || atDrawingLimit))) return;
    if (!active.current.size) {
      onInteracting(true);
      gestureBefore.current = current.current;
      if (mode === 'draw' && dimensions && crops) {
        const placement = photoPlacement(dimensions, current.current.frame, crops.detail, { width: openingWidth, height: openingHeight });
        const width = penWidths[weight] * (tool === 'highlighter' ? 3 : 1) / Math.max(placement.drawWidth, placement.drawHeight);
        ink.current = { tool, color, width, points: [photoInkPoint(at, placement)] };
        queueRedraw();
      } else {
        const layer = hit(at);
        gestureTarget.current = layer?.id;
        setSelected(layer?.id);
      }
    }
    active.current.add(kind);
  }

  function end(kind: Transform, point?: Point) {
    if (!active.current.delete(kind) || active.current.size) return;
    onInteracting(false);
    if (ink.current) {
      if (point) drawPoint(point);
      const next = current.current;
      current.current = { ...next, frame: { ...next.frame, ink: [...(next.frame.ink ?? []), ink.current] } };
      ink.current = undefined;
      setPreviewStroke(undefined);
    }
    const before = gestureBefore.current;
    gestureBefore.current = undefined;
    gestureTarget.current = undefined;
    if (before && before !== current.current) {
      if (!textBefore.current) record(before, current.current);
      publish(current.current);
    }
  }

  function drawPoint(at: Point) {
    if (!ink.current || !crops || !dimensions) return;
    const placement = photoPlacement(dimensions, current.current.frame, crops.detail, { width: openingWidth, height: openingHeight });
    const next = extendPhotoStroke(ink.current, photoInkPoint(at, placement));
    if (next === ink.current) return;
    ink.current = next;
    queueRedraw();
  }

  function transform(factor: number, degrees: number, from?: Point, to?: Point, explicitTarget?: string) {
    if (!ready || !oriented) return;
    const old = current.current;
    const target = explicitTarget ?? gestureTarget.current;
    if (target) {
      const dx = from && to ? to.x - from.x : 0;
      const dy = from && to ? to.y - from.y : 0;
      current.current = { ...old, layers: old.layers.map(layer =>
        layer.id === target ? adjustPhotoOverlay(layer, dx, dy, factor, degrees) : layer) };
    } else {
      current.current = { ...old, frame: transformPhotoFrame(old.frame, 'detail', oriented, factor, degrees, from, to) };
    }
    queueRedraw();
  }

  const drag = usePanGesture({
    enabled: ready && (mode !== 'draw' || !atDrawingLimit), minDistance: mode === 'draw' ? 0 : 2,
    maxPointers: mode === 'draw' ? 1 : undefined, averageTouches: true, disableReanimated: true,
    onBegin: ({ x, y }) => { touchStart.current = { x, y }; },
    onActivate: (event) => {
      begin('drag', touchStart.current ?? event);
      if (mode === 'draw') drawPoint(event);
    },
    onUpdate: event => {
      if (!active.current.has('drag')) return;
      if (mode === 'draw') drawPoint(event);
      else {
        const from = mapPoint({ x: event.x - event.changeX, y: event.y - event.changeY });
        transform(1, 0, from, mapPoint(event));
      }
    },
    onFinalize: event => end('drag', event.canceled ? undefined : event),
  });
  const pinch = usePinchGesture({
    enabled: ready && mode !== 'draw', disableReanimated: true,
    onActivate: event => begin('pinch', touchStart.current ?? { x: event.focalX, y: event.focalY }),
    onUpdate: event => {
      if (active.current.has('pinch')) transform(event.scaleChange, 0, mapPoint({ x: event.focalX, y: event.focalY }));
    },
    onFinalize: () => end('pinch'),
  });
  const twist = useRotationGesture({
    enabled: ready && mode !== 'draw', disableReanimated: true,
    onActivate: event => begin('twist', touchStart.current ?? { x: event.anchorX, y: event.anchorY }),
    onUpdate: event => {
      if (active.current.has('twist')) transform(1, event.rotationChange * 180 / Math.PI, mapPoint({ x: event.anchorX, y: event.anchorY }));
    },
    onFinalize: () => end('twist'),
  });
  const tap = useTapGesture({
    enabled: ready && mode !== 'draw' && layers.length > 0, disableReanimated: true, maxDistance: 8,
    onActivate: event => editLayer(hit(event)),
  });
  const simultaneous = useSimultaneousGestures(drag, pinch, twist);
  const gestures = useExclusiveGestures(simultaneous, tap);
  const namedLayer = layers.find(layer => layer.id === selected);
  const hint = mode === 'draw' ? 'Draw on the photo'
    : namedLayer || mode === 'text' ? 'Drag to move · Pinch to resize · Twist to rotate' : 'Drag to move · Pinch to zoom';

  function finishTool() {
    if (mode === 'text') {
      Keyboard.dismiss();
      finishText();
    } else setMode(undefined);
  }

  function adjustFromAccessibility(action: string) {
    const before = current.current;
    const x = action === 'left' ? -0.08 : action === 'right' ? 0.08 : 0;
    const y = action === 'up' ? -0.08 : action === 'down' ? 0.08 : 0;
    transform(action === 'larger' ? 1.15 : action === 'smaller' ? 1 / 1.15 : 1, action === 'rotate' ? 15 : 0,
      { x: 0.5, y: 0.5 }, { x: 0.5 + x, y: 0.5 + y }, selected);
    if (!textBefore.current) record(before, current.current);
    publish(current.current);
  }

  useImperativeHandle(ref, () => ({
    collapse() {
      if (!ready || collapsed || active.current.size) return;
      finishText();
      setMode(undefined);
      setSelected(undefined);
      setCollapsed(true);
    },
  }));

  if (collapsed && dimensions && crops) {
    const compact = typing || !initiallyCollapsed || textWidth < 300 || !poster;
    return <View onLayout={onLayout} style={compact ? styles.compact : styles.draftPreview}>
      <CropPreview uri={uri} dimensions={dimensions} crop={compact ? crops.thumb : poster} detail={crops.detail} frame={frame}
        overlays={layers} width={compact ? 76 : availableWidth - 2} cornerRadius={radius.control} label="Selected round photo" />
      <View style={!compact && styles.editAction}>
        <Button label="Edit photo" variant="secondary" icon="pencil-outline" disabled={disabled}
          onPress={() => { Keyboard.dismiss(); setCollapsed(false); }} />
      </View>
    </View>;
  }

  return <View style={styles.editor} onLayout={onLayout}>
    <View style={styles.heading}>
      <Text style={styles.title}>{mode === 'draw' ? 'Draw on photo' : mode === 'text' ? 'Text on photo' : 'Round photo'}</Text>
      <View style={styles.actions}>
        {(canUndo || (text && textBefore.current !== current.current)) &&
          <Button label="Undo" accessibilityLabel="Undo photo edit" variant="ghost" disabled={!ready} onPress={undo} />}
        {mode ? <Button label="Done" variant="secondary" disabled={disabled} onPress={finishTool} /> : <>
          <Button label="Text" accessibilityLabel="Add text to photo" variant="ghost" disabled={!ready || layers.length >= maxPhotoOverlays}
            onPress={() => openText()} />
          <Button label="Draw" accessibilityLabel="Draw on photo" variant="ghost" disabled={!ready} onPress={() => {
            Keyboard.dismiss();
            setSelected(undefined);
            setMode('draw');
          }} />
          <IconButton label="More photo tools" icon="ellipsis-horizontal" disabled={!ready} onPress={() => setMenu('tools')} />
        </>}
      </View>
    </View>
    {imageError ? <Text style={styles.hint}>Couldn’t open this photo. Choose a different photo.</Text>
      : dimensions && crops && openingWidth > 0 ? <>
        <View style={[styles.stage, { width: openingWidth }]}>
          <GestureDetector gesture={gestures} touchAction="none">
            <View collapsable={false} accessible accessibilityRole="image"
              accessibilityLabel={namedLayer ? layerLabel(namedLayer) : 'Round photo crop'}
              accessibilityHint={hint}
              accessibilityActions={!ready || mode === 'draw' ? [] : [
                { name: 'left', label: 'Move left' }, { name: 'right', label: 'Move right' },
                { name: 'up', label: 'Move up' }, { name: 'down', label: 'Move down' },
                { name: 'larger', label: 'Increase size' }, { name: 'smaller', label: 'Decrease size' }, { name: 'rotate', label: 'Rotate clockwise' },
              ]}
              onAccessibilityAction={({ nativeEvent }) => {
                if (ready && mode !== 'draw') adjustFromAccessibility(nativeEvent.actionName);
              }}>
              <CropPreview uri={uri} dimensions={dimensions} crop={crops.detail} frame={frame} overlays={layers}
                width={openingWidth} selected={mode === 'draw' ? undefined : selected} stroke={previewStroke} />
            </View>
          </GestureDetector>
        </View>
        {mode !== 'draw' && <Text style={styles.hint}>{hint}</Text>}
        {mode === 'text' && text && <View style={styles.panel}>
          <Input ref={captionRef} key={text.id} accessibilityLabel="Text on photo" placeholder="Write on your photo" value={text.text}
            autoFocus={focusText} maxLength={maxOverlayText} editable={ready}
            onChangeText={value => changeText({ text: value })} returnKeyType="done"
            onSubmitEditing={finishTool} />
          <Segments options={text.look === 'italic' ? textLooks : typeOptions} value={text.look ?? 'label'}
            onChange={look => changeText({ look })} disabled={!ready} minOptionWidth={68} />
          <View style={styles.heading}>
            <Palette colors={textPalette} value={text.color ?? 'cream'} onChange={next => changeText({ color: next })} disabled={!ready} />
            {!!text.text.trim() && <IconButton label="Remove text" icon="trash-outline" disabled={!ready} onPress={() => removeLayer(text.id)} />}
          </View>
        </View>}
        {mode === 'draw' && <View style={styles.panel}>
          <Segments options={drawingTools} value={tool} onChange={setTool} disabled={!ready} minOptionWidth={78} />
          <Palette colors={inkPalette} value={color} onChange={setColor} disabled={!ready} />
          <Segments options={widthOptions} value={weight} onChange={setWeight} disabled={!ready} minOptionWidth={74} />
          {atDrawingLimit && <Text style={styles.hint}>Undo a stroke to make room for more drawing.</Text>}
        </View>}
        <View style={styles.previews}>
          <View style={[styles.preview, compactPreviews && styles.previewStack]}>
            <CropPreview uri={uri} dimensions={dimensions} crop={crops.thumb} detail={crops.detail} frame={frame}
              overlays={layers} width={36} cornerRadius={radius.control} stroke={previewStroke} />
            <Text style={styles.previewLabel}>Thumbnail</Text>
          </View>
          {poster && <View style={[styles.preview, compactPreviews && styles.previewStack]}>
            <CropPreview uri={uri} dimensions={dimensions} crop={poster} detail={crops.detail} frame={frame}
              overlays={layers} width={66} cornerRadius={radius.control} stroke={previewStroke} />
            <Text style={styles.previewLabel}>Home poster</Text>
          </View>}
        </View>
      </> : <Text style={styles.hint}>Opening photo…</Text>}
    {!mode && <Button testID={testIds.draft.choosePhoto} label="Change photo" icon="images-outline" variant="secondary"
      disabled={disabled} onPress={onChangePhoto} />}
    {menu === 'tools' && <Dialog title="Photo tools" onClose={() => setMenu(undefined)}>
      {layers.length > 0 && <RowGroup>
        <ChoiceRow label="Frame photo" checked={!selected} role="radio" onPress={() => { editLayer(); setMenu(undefined); }} />
        {layers.map(layer => <ChoiceRow key={layer.id} label={layerLabel(layer)} checked={selected === layer.id} role="radio"
          onPress={() => { editLayer(layer); setMenu(undefined); }} />)}
      </RowGroup>}
      <ActionFooter>
        <Button label="Take a new photo" variant="ghost" onPress={() => { setMenu(undefined); onTakePhoto(); }} />
        <Button label="Add emoji" variant="ghost" disabled={layers.length >= maxPhotoOverlays} onPress={() => setMenu('emoji')} />
        {namedLayer && namedLayer.kind !== 'text' && <Button label="Remove selected layer" variant="ghost"
          onPress={() => { removeLayer(namedLayer.id); setMenu(undefined); }} />}
      </ActionFooter>
    </Dialog>}
    {menu === 'emoji' && <Dialog title="Choose an emoji" onClose={() => setMenu(undefined)}>
      <View style={styles.palette}>
        {(Object.keys(photoEmojis) as (keyof typeof photoEmojis)[]).map(emoji =>
          <Button key={emoji} label={emoji} accessibilityLabel={photoEmojis[emoji]} variant="ghost" onPress={() => {
            finishText();
            const before = current.current;
            if (before.layers.length >= maxPhotoOverlays) return;
            const layer = { id: randomUUID(), kind: 'emoji', emoji, x: 0.7, y: 0.36, scale: 1, rotation: 0 } as const;
            const next = { ...before, layers: [...before.layers, layer] };
            record(before, next);
            publish(next);
            setMode(undefined);
            setSelected(layer.id);
            setMenu(undefined);
          }} />)}
      </View>
    </Dialog>}
  </View>;
}

function layerLabel(layer: PhotoOverlay) {
  return layer.kind === 'text' ? layer.text : layer.kind === 'emoji' ? photoEmojis[layer.emoji] : photoStickers[layer.sticker];
}

function Palette<Key extends string>({ colors, value, onChange, disabled }: {
  colors: Record<Key, { name: string; color: string }>; value: Key; onChange: (value: Key) => void; disabled?: boolean;
}) {
  const styles = useStyles();
  const selection = useSelectionColors();
  return <View style={styles.palette}>
    {(Object.keys(colors) as Key[]).map(key => <Pressable key={key} accessibilityRole="radio"
      accessibilityLabel={colors[key].name} accessibilityState={{ checked: key === value, disabled }}
      disabled={disabled} onPress={() => onChange(key)} style={styles.swatchTouch}>
      <View style={[styles.swatchRing, key === value && { borderColor: selection.ink, backgroundColor: selection.fill }]}>
        <View style={[styles.swatch, { backgroundColor: colors[key].color }]} />
      </View>
    </Pressable>)}
  </View>;
}

const useStyles = themedStyles(colors => ({
  editor: { gap: spacing.xs },
  draftPreview: { alignItems: 'center' },
  editAction: { position: 'absolute', end: spacing.sm, bottom: spacing.sm },
  compact: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.md },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: spacing.xs },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  title: { ...typography.button, color: colors.ink },
  stage: { alignSelf: 'center' },
  hint: { ...typography.caption, color: colors.muted },
  panel: { gap: spacing.xs, paddingTop: spacing.xs },
  previews: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.xs },
  preview: { flex: 1, minWidth: 112, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  previewStack: { flexDirection: 'column', alignItems: 'flex-start' },
  previewLabel: { ...typography.caption, flexShrink: 1, color: colors.muted },
  palette: { flexDirection: 'row', flexWrap: 'wrap' },
  swatchTouch: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  swatchRing: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
    borderColor: 'transparent', borderWidth: 2 },
  swatch: { width: 24, height: 24, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.muted },
}));
