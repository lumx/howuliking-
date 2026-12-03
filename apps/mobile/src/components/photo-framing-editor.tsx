import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import { randomUUID } from 'expo-crypto';
import {
  GestureDetector, ScrollView, useExclusiveGestures, usePanGesture, usePinchGesture, useRotationGesture, useSimultaneousGestures, useTapGesture,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { ActionFooter, Button, ButtonRow, Header, Notice, RowGroup, Screen, Segments, useContentWidth, useFooterLayout, useSelectionColors } from '@/components/ui';
import { GalleryBack } from '@/components/gallery-art';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { ChoiceRow } from '@/components/action-row';
import { PhotoProgressBar } from '@/components/photo-progress-bar';
import {
  centeredPhotoFrame, frameRectangles, homePosterCrop, MAX_FRAME_ZOOM, MIN_FRAME_ZOOM, photoPlacement,
  photoSizeAfterRotation, transformPhotoFrame, type PhotoFrame, type PhotoRect, type PhotoSize,
} from '@/photo-framing';
import { radius, spacing, themedStyles, typography } from '@/theme';
import {
  adjustPhotoOverlay, maxOverlayText, maxPhotoOverlays, photoEmojis, photoStickers, photoTextLooks,
  type PhotoOverlay, type PhotoOverlayContent, type PhotoTextAppearance,
} from '@/photo-overlays';
import type { PhotoStroke } from '@/photo-ink';
import { photoOverlayAt, photoOverlayPicture } from '@/render-photo-overlays';

const noOverlays: readonly PhotoOverlay[] = [];

const roundViews = [
  { key: 'detail', label: 'Round photo' },
  { key: 'thumb', label: 'Thumbnail' },
  { key: 'poster', label: 'Home poster' },
] as const;

type RoundView = typeof roundViews[number]['key'];
const previewLabels: Record<RoundView, string> = {
  detail: 'Round photo preview',
  thumb: 'Feed thumbnail preview',
  poster: 'Home poster preview',
};

const zoomStep = 1.25;
const textColors = [{ key: 'cream', label: 'Cream' }, { key: 'gold', label: 'Gold' }, { key: 'rose', label: 'Rose' }] as const;
const textLooks = [{ key: 'label', label: photoTextLooks.label }, { key: 'shadow', label: photoTextLooks.shadow },
  { key: 'italic', label: photoTextLooks.italic }] as const;
type EditorContent = Exclude<PhotoOverlayContent, { kind: 'sticker' }>;
type DialogState = { kind: 'text' | 'emoji'; layerId?: string } | { kind: 'layers' };

export function PhotoFramingEditor({ uri, initialFrame, initialOverlays, mode = 'round', busy, percentPrepared, error, onCancel, onApply }: {
  uri: string; initialFrame: PhotoFrame; initialOverlays?: PhotoOverlay[]; mode?: 'round' | 'avatar'; busy: boolean;
  percentPrepared?: number; error?: string; onCancel: () => void; onApply: (frame: PhotoFrame, overlays?: PhotoOverlay[]) => void;
}) {
  const styles = useStyles();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { onLayout: measureStage, availableWidth: measuredStageWidth } = useContentWidth();
  const { scrollFooter, measureViewport, measureFooter } = useFooterLayout();
  const isAvatar = mode === 'avatar';
  const [frame, setFrame] = useState(initialFrame);
  const [layers, setLayers] = useState(initialOverlays ?? []);
  const [selectedId, setSelectedId] = useState<string>();
  const [dialog, setDialog] = useState<DialogState>();
  const [showTextStyle, setShowTextStyle] = useState(false);
  const selected = layers.find(layer => layer.id === selectedId);
  const editing = dialog && 'layerId' in dialog ? layers.find(layer => layer.id === dialog.layerId) : undefined;
  const latestFrame = useRef(initialFrame);
  const redraw = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    if (redraw.current !== undefined) cancelAnimationFrame(redraw.current);
  }, []);
  const [view, setView] = useState<RoundView>('detail');
  const { dimensions, imageError } = usePhotoSize(uri);

  const stage = {
    width: Math.max(1, Math.min(measuredStageWidth, width - insets.left - insets.right - spacing.md * 2)),
    height: Math.min(height * 0.4, 340),
  };
  const preview = isAvatar ? 'thumb' : view;
  const target = isAvatar ? 'thumb' : view === 'detail' ? 'detail' : undefined;
  const oriented = useMemo(() => dimensions && photoSizeAfterRotation(dimensions, frame.rotation), [dimensions, frame.rotation]);
  const rectangles = useMemo(() => oriented && frameRectangles(oriented.width, oriented.height, frame), [oriented, frame]);
  const editorCrop = isAvatar ? rectangles?.thumb : rectangles?.detail;
  // Match the inside of the bordered Home card.
  const previewCrop = rectangles && (preview === 'poster'
    ? homePosterCrop(rectangles.detail, Math.max(1, stage.width - 2))
    : rectangles[preview]);
  const aspect = editorCrop ? editorCrop.width / editorCrop.height : 1;
  const openingWidth = Math.min(Math.max(1, stage.width - spacing.md * 2), Math.max(1, stage.height - spacing.md * 2) * aspect);
  const openingHeight = openingWidth / aspect;
  const opening = {
    x: (stage.width - openingWidth) / 2, y: (stage.height - openingHeight) / 2,
    width: openingWidth, height: openingHeight,
  };
  // Project each preview crop onto the editor's canvas so changing views only moves the outline.
  const previewScale = editorCrop ? opening.width / editorCrop.width : 1;
  const guide = editorCrop && previewCrop && {
    x: opening.x + (previewCrop.x - editorCrop.x) * previewScale,
    y: opening.y + (previewCrop.y - editorCrop.y) * previewScale,
    width: previewCrop.width * previewScale,
    height: previewCrop.height * previewScale,
  };
  const parent = rectangles?.detail;
  const editable = Boolean(oriented && target && !busy);
  const editingLayer = Boolean(selected && !isAvatar && view === 'detail');
  const canPanX = editable && (target === 'detail' || Boolean(parent && editorCrop && parent.width - editorCrop.width > 0.5));
  const canPanY = editable && (target === 'detail' || Boolean(parent && editorCrop && parent.height - editorCrop.height > 0.5));
  const movementTarget = editingLayer ? 'item' : 'photo';
  const zoom = target === 'thumb' ? frame.thumbZoom ?? 1 : frame.zoom;
  const hint = editingLayer ? selected?.kind === 'text' ? 'Tap the selected text to edit it. Drag, pinch, or twist to adjust it.'
    : 'Drag, pinch, or twist to adjust the selection. Tap the photo outside it to return to framing.'
    : target ? 'Drag to move. Pinch to resize. Twist with two fingers to rotate.'
    : preview === 'thumb' ? 'The feed thumbnail shows the outlined area.'
      : 'The Home poster shows the outlined area.';

  function showFrame(next: PhotoFrame, deferred = false) {
    latestFrame.current = next;
    if (deferred) {
      // Preserve every gesture delta and render at most once per display frame.
      redraw.current ??= requestAnimationFrame(() => {
        redraw.current = undefined;
        setFrame(latestFrame.current);
      });
      return;
    }
    if (redraw.current !== undefined) {
      cancelAnimationFrame(redraw.current);
      redraw.current = undefined;
    }
    setFrame(next);
  }

  function change(factor: number, degrees: number, {
    from, to, deferred,
  }: { from?: { x: number; y: number }; to?: { x: number; y: number }; deferred?: boolean } = {}) {
    if (!editable || !target || !oriented) return;
    showFrame(transformPhotoFrame(latestFrame.current, target, oriented, factor, degrees, from, to), deferred);
  }

  function pan(dx: number, dy: number, deferred = false) {
    change(1, 0, { to: { x: 0.5 + dx / opening.width, y: 0.5 + dy / opening.height }, deferred });
  }

  function anchor(x: number, y: number) {
    return { x: (x - opening.x) / opening.width, y: (y - opening.y) / opening.height };
  }

  function move(dx: number, dy: number, scale = 1, rotation = 0) {
    setLayers(previous => previous.map(layer => layer.id === selectedId
      ? adjustPhotoOverlay(layer, dx / opening.width, dy / opening.height, scale, rotation) : layer));
  }

  function selectLayer(id?: string) {
    setSelectedId(id);
    setShowTextStyle(false);
  }

  function editLayer(layer: PhotoOverlay) {
    setDialog({ kind: layer.kind === 'text' ? 'text' : 'emoji', layerId: layer.id });
  }

  function saveLayer(content: EditorContent) {
    if (editing) {
      const { id, x, y, scale, rotation } = editing;
      setLayers(previous => previous.map(layer => layer.id === id ? { id, x, y, scale, rotation, ...content } : layer));
    } else if (layers.length < maxPhotoOverlays) {
      const id = randomUUID();
      const offset = (layers.length % 4) * 0.06;
      setLayers(previous => [...previous, { ...content, id, x: 0.5 + offset, y: 0.5 - offset, scale: 1, rotation: 0 }]);
      selectLayer(id);
    }
    setDialog(undefined);
  }

  function updateTextStyle(appearance: PhotoTextAppearance) {
    setLayers(previous => previous.map(layer => layer.kind === 'text' && layer.id === selectedId ? { ...layer, ...appearance } : layer));
  }

  // Native recognizers supply deltas. Apply them to the same frame used by the buttons and JPEG exporter.
  const drag = usePanGesture({
    enabled: editable, disableReanimated: true, minDistance: 1, averageTouches: true,
    onUpdate: event => editingLayer ? move(event.changeX, event.changeY) : pan(event.changeX, event.changeY, true),
  });
  const pinch = usePinchGesture({
    enabled: editable, disableReanimated: true,
    onUpdate: event => editingLayer ? move(0, 0, event.scaleChange)
      : change(event.scaleChange, 0, { from: anchor(event.focalX, event.focalY), deferred: true }),
  });
  const twist = useRotationGesture({
    enabled: editable, disableReanimated: true,
    onUpdate: event => editingLayer ? move(0, 0, 1, event.rotationChange * 180 / Math.PI)
      : change(1, event.rotationChange * 180 / Math.PI, { from: anchor(event.anchorX, event.anchorY), deferred: true }),
  });
  const tap = useTapGesture({
    enabled: editable && !isAvatar && layers.length > 0, disableReanimated: true, maxDistance: 8,
    onActivate: event => {
      if (!parent) return;
      const match = photoOverlayAt(layers, parent, anchor(event.x, event.y), 8 / previewScale);
      if (match && match.id === selectedId) editLayer(match);
      else selectLayer(match?.id);
    },
  });
  const transforms = useSimultaneousGestures(drag, pinch, twist);
  const gestures = useExclusiveGestures(transforms, tap);

  const actions = (
    <View onLayout={measureFooter} style={styles.footer}>
      <ActionFooter>
        {error ? <Notice persistent message={error} /> : null}
        <ButtonRow>
          <Button label="Reset" accessibilityLabel="Reset framing" variant="secondary" disabled={busy || !dimensions}
            onPress={() => { showFrame(centeredPhotoFrame(frame.sourceRevision, frame.shape)); setView('detail'); }} />
          <Button label={isAvatar ? 'Use this photo' : 'Use this frame'} busy={busy} disabled={!dimensions}
            onPress={() => { showFrame(latestFrame.current); onApply(latestFrame.current, isAvatar ? undefined : layers); }} />
        </ButtonRow>
      </ActionFooter>
    </View>
  );
  return <Screen bottomActions accent={isAvatar ? 'profile' : 'newRound'}><View style={styles.layout} onLayout={measureViewport}>
    <ScrollView requireToFail={gestures} contentContainerStyle={styles.content}>
      <GalleryBack label="Cancel framing" disabled={busy} onPress={onCancel} />
      <Header title={isAvatar ? 'Frame your profile photo' : 'Frame your photo'} />
      {!isAvatar && !imageError ? <Segments options={roundViews} value={view} onChange={next => { showFrame(latestFrame.current); setView(next); }} disabled={busy} minOptionWidth={96} /> : null}
      {imageError ? <Notice message="Couldn’t open this photo. Choose a different photo."
        action={{ label: 'Back to photos', onPress: onCancel }} /> :
        <GestureDetector gesture={gestures} touchAction={editable ? 'none' : 'auto'}>
          <View onLayout={measureStage} style={[styles.stage, { height: stage.height }]} accessible={!busy && Boolean(dimensions && guide)} accessibilityRole="image"
            accessibilityLabel={editingLayer && selected ? layerLabel(selected) : isAvatar ? 'Profile photo preview' : previewLabels[preview]}
            accessibilityHint={hint}
            accessibilityActions={[
              ...(canPanX ? [{ name: 'left', label: `Move ${movementTarget} left` }, { name: 'right', label: `Move ${movementTarget} right` }] : []),
              ...(canPanY ? [{ name: 'up', label: `Move ${movementTarget} up` }, { name: 'down', label: `Move ${movementTarget} down` }] : []),
              ...(editable && (editingLayer || zoom < MAX_FRAME_ZOOM) ? [{ name: 'zoomIn', label: 'Zoom in' }] : []),
              ...(editable && (editingLayer || zoom > (target === 'detail' ? MIN_FRAME_ZOOM : 1)) ? [{ name: 'zoomOut', label: 'Zoom out' }] : []),
              ...(editable ? [{ name: 'rotate', label: 'Rotate clockwise' }] : []),
              ...(editable && editingLayer ? [{ name: 'editLayer', label: selected?.kind === 'text' ? 'Edit text' : 'Change emoji' },
                { name: 'framePhoto', label: 'Frame photo' }] : []),
            ]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              if (!editable) return;
              if (actionName === 'editLayer' && selected) { editLayer(selected); return; }
              if (actionName === 'framePhoto') { selectLayer(); return; }
              const x = actionName === 'left' ? -opening.width / 8 : actionName === 'right' ? opening.width / 8 : 0;
              const y = actionName === 'up' ? -opening.height / 8 : actionName === 'down' ? opening.height / 8 : 0;
              const factor = actionName === 'zoomIn' ? zoomStep : actionName === 'zoomOut' ? 1 / zoomStep : 1;
              const rotation = actionName === 'rotate' ? 90 : 0;
              if (editingLayer) move(x, y, factor, rotation);
              else if (x || y) pan(x, y);
              else change(factor, rotation);
            }}>
            {dimensions && editorCrop && guide ?
              <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <PhotoLayer uri={uri} dimensions={dimensions} frame={frame} crop={editorCrop} opening={opening} />
                {!isAvatar && parent && layers.length > 0 && <OverlayPreview layers={layers} detail={parent}
                  crop={editorCrop} opening={opening} selected={editingLayer ? selectedId : undefined} />}
                <CropOverlay stage={stage} opening={guide} circle={isAvatar} />
              </View> : <Text style={styles.onStage}>Opening photo…</Text>}
            {busy && isAvatar && <PhotoProgressBar label="Preparing photo" percent={percentPrepared} overlay />}
          </View>
        </GestureDetector>}
      {!isAvatar && view === 'detail' && dimensions && <View style={styles.layerTools}>
        <ButtonRow minButtonWidth={88}>
          <Button label="Text" accessibilityLabel="Add text" variant="secondary" disabled={busy || layers.length >= maxPhotoOverlays}
            onPress={() => setDialog({ kind: 'text' })} />
          <Button label="Emoji" accessibilityLabel="Add emoji" variant="secondary" disabled={busy || layers.length >= maxPhotoOverlays}
            onPress={() => setDialog({ kind: 'emoji' })} />
          <Button label="Layers" accessibilityLabel="Select a photo layer" variant="secondary" disabled={busy || !layers.length}
            onPress={() => setDialog({ kind: 'layers' })} />
        </ButtonRow>
        {selected && <ButtonRow minButtonWidth={88}>
          <Button label={selected.kind === 'text' ? 'Edit text' : selected.kind === 'emoji' ? 'Change emoji' : 'Replace sticker'}
            variant="ghost" disabled={busy} onPress={() => editLayer(selected)} />
          {selected.kind === 'text' && <Button label={showTextStyle ? 'Hide style' : 'Style'} accessibilityLabel={showTextStyle ? 'Hide text style' : 'Show text style'}
            variant="ghost" disabled={busy} onPress={() => setShowTextStyle(!showTextStyle)} />}
          <Button label="Remove" accessibilityLabel={`Remove ${selected.kind}`} variant="ghost" disabled={busy} onPress={() => {
            setLayers(previous => previous.filter(layer => layer.id !== selectedId));
            selectLayer();
          }} />
        </ButtonRow>}
        {showTextStyle && selected?.kind === 'text' && <View style={styles.textStyle}>
          <Segments options={textLooks} value={selected.look ?? 'label'} onChange={look => updateTextStyle({ look })} disabled={busy} minOptionWidth={72} />
          <Segments options={textColors} value={selected.color ?? 'cream'} onChange={color => updateTextStyle({ color })} disabled={busy} minOptionWidth={72} />
        </View>}
      </View>}
      {busy ? <Text accessibilityLiveRegion="polite" style={styles.hint}>{isAvatar ? 'Preparing photo…' : 'Saving photo edits…'}</Text>
        : dimensions ? <Text style={styles.hint}>{hint}</Text> : null}
      {scrollFooter ? actions : null}
    </ScrollView>
    {scrollFooter ? null : actions}
    {dialog?.kind === 'text' && <Dialog title={editing ? 'Edit photo text' : 'Add photo text'}
      onClose={() => setDialog(undefined)}>
      <DialogPrompt label="Text" submitLabel={editing ? 'Save text' : 'Add text'} maxLength={maxOverlayText} multiline autoFocus
        initialValue={editing?.kind === 'text' ? editing.text : undefined}
        onSubmit={text => saveLayer({ kind: 'text', text, color: editing?.kind === 'text' ? editing.color : undefined,
          look: editing?.kind === 'text' ? editing.look : undefined })} />
    </Dialog>}
    {dialog?.kind === 'emoji' && <Dialog title="Choose an emoji" onClose={() => setDialog(undefined)}>
      <EmojiPicker selected={editing?.kind === 'emoji' ? editing.emoji : undefined} onChange={emoji => saveLayer({ kind: 'emoji', emoji })} />
    </Dialog>}
    {dialog?.kind === 'layers' && <Dialog title="Select a layer" onClose={() => setDialog(undefined)}>
      <RowGroup>
        <ChoiceRow label="Frame photo" checked={!selected} role="radio" onPress={() => { selectLayer(); setDialog(undefined); }} />
        {layers.map(layer => <ChoiceRow key={layer.id} label={layerLabel(layer)} checked={layer.id === selectedId}
          role="radio" onPress={() => { selectLayer(layer.id); setDialog(undefined); }} />)}
      </RowGroup>
    </Dialog>}
  </View></Screen>;
}

function layerLabel(layer: PhotoOverlay) {
  return layer.kind === 'text' ? layer.text : layer.kind === 'emoji' ? photoEmojis[layer.emoji] : photoStickers[layer.sticker];
}

function EmojiPicker({ selected, onChange }: { selected?: keyof typeof photoEmojis; onChange: (emoji: keyof typeof photoEmojis) => void }) {
  const styles = useStyles();
  const selection = useSelectionColors();
  return <View style={styles.emojiGrid}>
    {(Object.keys(photoEmojis) as (keyof typeof photoEmojis)[]).map(emoji =>
      <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={photoEmojis[emoji]}
        accessibilityState={{ selected: emoji === selected }} onPress={() => onChange(emoji)}
        style={({ pressed }) => [styles.emojiButton, emoji === selected && { backgroundColor: selection.fill }, pressed && styles.pressed]}>
        <Text style={styles.emoji}>{emoji}</Text>
      </Pressable>)}
  </View>;
}

function OverlayPreview({ layers, detail, crop, opening, selected, frame, dimensions, stroke }: {
  layers: readonly PhotoOverlay[]; detail: PhotoRect; crop: PhotoRect; opening: PhotoRect; selected?: string;
  frame?: PhotoFrame; dimensions?: PhotoSize; stroke?: PhotoStroke;
}) {
  const { x, y, width, height } = opening;
  // Use only the crop geometry as dependencies so gestures do not recreate static artwork on every render.
  const placement = useMemo(() => frame && dimensions && photoPlacement(dimensions, frame, crop, { width, height }),
    [crop, dimensions, frame, height, width]);
  const ink = frame?.ink;
  const inkPicture = useMemo(() => ink?.length && placement
    ? photoOverlayPicture(noOverlays, detail, crop, { width, height }, undefined, { strokes: ink, placement }) : undefined,
  [crop, detail, ink, height, placement, width]);
  const liveInk = useMemo(() => stroke && placement
    ? photoOverlayPicture(noOverlays, detail, crop, { width, height }, undefined, { strokes: [stroke], placement }) : undefined,
  [crop, detail, height, placement, stroke, width]);
  const captions = useMemo(() => layers.length ? photoOverlayPicture(layers, detail, crop, { width, height }, selected) : undefined,
    [crop, detail, height, layers, selected, width]);
  useEffect(() => () => inkPicture?.dispose(), [inkPicture]);
  useEffect(() => () => liveInk?.dispose(), [liveInk]);
  useEffect(() => () => captions?.dispose(), [captions]);
  return <Canvas style={{ position: 'absolute', left: x, top: y, width, height }}>
    {inkPicture && <Picture picture={inkPicture} />}
    {liveInk && <Picture picture={liveInk} />}
    {captions && <Picture picture={captions} />}
  </Canvas>;
}

function CropOverlay({ stage, opening, circle }: { stage: PhotoSize; opening: PhotoRect; circle: boolean }) {
  const { x, y, width, height } = opening;
  const r = width / 2;
  const outline = circle
    ? `M${x} ${y + r} a${r} ${r} 0 1 0 ${width} 0 a${r} ${r} 0 1 0 ${-width} 0 Z`
    : `M${x} ${y} h${width} v${height} h${-width} Z`;
  return <Svg width={stage.width} height={stage.height}>
    <Path d={`M0 0 H${stage.width} V${stage.height} H0 Z ${outline}`} fill="#000" fillOpacity={0.58} fillRule="evenodd" />
    <Path d={outline} fill="none" stroke="#FFF" strokeWidth={1.5} />
  </Svg>;
}

export function usePhotoSize(uri: string | undefined) {
  const [image, setImage] = useState<{ uri: string; dimensions?: PhotoSize }>();
  useEffect(() => {
    if (!uri) return;
    let active = true;
    void Image.getSize(uri).then(({ width, height }) => {
      if (active) setImage({ uri, dimensions: width > 0 && height > 0 ? { width, height } : undefined });
    }).catch(() => { if (active) setImage({ uri }); });
    return () => { active = false; };
  }, [uri]);
  return {
    dimensions: image?.uri === uri ? image?.dimensions : undefined,
    imageError: Boolean(image && image.uri === uri && !image.dimensions),
  };
}

function PhotoLayer({ uri, dimensions, crop, opening, frame = {} }: {
  uri: string; dimensions: PhotoSize; crop: PhotoRect; opening: PhotoRect; frame?: Pick<PhotoFrame, 'rotation' | 'tilt'>;
}) {
  const { centerX, centerY, drawWidth, drawHeight, degrees } = photoPlacement(dimensions, frame, crop, opening);
  return <Image accessible={false} source={{ uri }} resizeMode="stretch" style={{
    position: 'absolute', width: drawWidth, height: drawHeight,
    left: opening.x + centerX - drawWidth / 2, top: opening.y + centerY - drawHeight / 2,
    transform: [{ rotate: `${degrees}deg` }],
  }} />;
}

export function CropPreview({ uri, dimensions, crop, width, label, circle = false, cornerRadius = radius.surface, frame, overlays, detail = crop, selected, stroke }: {
  uri: string; dimensions: PhotoSize; crop: PhotoRect; width: number; label?: string; circle?: boolean; cornerRadius?: number;
  frame?: PhotoFrame; overlays?: readonly PhotoOverlay[]; detail?: PhotoRect; selected?: string; stroke?: PhotoStroke;
}) {
  const height = crop.height * width / crop.width;
  const opening = { x: 0, y: 0, width, height };
  return <View accessible={Boolean(label)} accessibilityRole={label ? 'image' : undefined} accessibilityLabel={label}
    style={{ width, height, backgroundColor: '#000', borderRadius: circle ? width / 2 : cornerRadius, overflow: 'hidden' }}>
    <PhotoLayer uri={uri} dimensions={dimensions} crop={crop} frame={frame} opening={opening} />
    {(Boolean(overlays?.length || frame?.ink?.length) || stroke) && <OverlayPreview layers={overlays ?? noOverlays} detail={detail}
      crop={crop} opening={opening} frame={frame} dimensions={dimensions} selected={selected} stroke={stroke} />}
  </View>;
}

const useStyles = themedStyles(colors => ({
  layerTools: { gap: spacing.xs },
  textStyle: { gap: spacing.sm },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.xs },
  emojiButton: { width: 56, minHeight: 56, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.inset },
  emoji: { fontSize: 28 },
  pressed: { opacity: 0.72 },
  layout: { flex: 1 },
  footer: { flexShrink: 0 },
  content: { gap: spacing.sm, paddingBottom: spacing.md },
  stage: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.surface, overflow: 'hidden', backgroundColor: '#000' },
  onStage: { ...typography.caption, color: colors.muted },
  hint: { ...typography.caption, color: colors.muted, textAlign: 'center' },
}));
