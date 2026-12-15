import { type ComponentRef, type Ref, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { Keyboard, Pressable, Text, type TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { GestureDetector } from 'react-native-gesture-handler';
import { usePhotoHistory } from './photo-editor/use-photo-history';
import { usePhotoGestures } from './photo-editor/use-photo-gestures';
import { drawingTools, inkPalette, Palette, penWidths, textLooks, textPalette, typeOptions, widthOptions } from './photo-editor/controls';
import { useStyles } from './photo-editor/styles';
import {
  ActionFooter, Button, ButtonRow, ChoiceRow, Dialog, IconButton, Input, RowGroup, Segments, useContentWidth,
  useKeyboardVisible,
} from '@/design-system/ui';
import { CropPreview, usePhotoSize } from '@/features/photos/crop-preview';
import { maxPhotoStrokes, type InkColor, type InkTool } from '@/photo-ink';
import { centeredPhotoFrame, frameRectangles, homePosterCrop, photoSizeAfterRotation, rotatePhotoFrame, type PhotoFrame } from '@/photo-framing';
import { layerLabel, maxOverlayText, maxPhotoOverlays, photoEmojis,
  type PhotoOverlay, type PhotoTextAppearance } from '@/photo-overlays';
import { testIds } from '@/test-ids';
import { radius } from '@/design-system/tokens';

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
  onToolChange?: (active: boolean) => void;
  onRestorePhoto?: () => void;
  captionRef?: Ref<ComponentRef<typeof TextInput>>;
};
type TextLayer = Extract<PhotoOverlay, { kind: 'text' }>;
const defaultLayers: PhotoOverlay[] = [];
export function RoundPhotoEditor({ ref, uri, initiallyCollapsed = false, initialFrame, initialOverlays = defaultLayers, disabled,
  onChange, onInteracting, onChangePhoto, onTakePhoto, onToolChange, onRestorePhoto, captionRef }: Props) {
  const styles = useStyles();
  const { dimensions, imageError } = usePhotoSize(uri);
  const { onLayout, availableWidth, textWidth } = useContentWidth();
  const { edits, setEdits, current, textBefore, canUndo, record, publish, beginTextEdit, endTextEdit, undoLast } =
    usePhotoHistory({ frame: initialFrame, layers: initialOverlays }, onChange);
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);
  const typing = useKeyboardVisible(collapsed && initiallyCollapsed);
  const [mode, setMode] = useState<'draw' | 'text'>();
  const [menu, setMenu] = useState<'tools' | 'emoji' | 'Thumbnail' | 'Home poster'>();
  useEffect(() => {
    onToolChange?.(Boolean(mode));
    return () => onToolChange?.(false);
  }, [mode, onToolChange]);
  const [selected, setSelected] = useState<string>();
  const [text, setText] = useState<TextLayer>();
  const [focusText, setFocusText] = useState(false);
  const [tool, setTool] = useState<InkTool>('pen');
  const [color, setColor] = useState<InkColor>('yellow');
  const [weight, setWeight] = useState<keyof typeof penWidths>('medium');
  const { frame, layers } = edits;
  const oriented = useMemo(() => dimensions && photoSizeAfterRotation(dimensions, frame.rotation), [dimensions, frame.rotation]);
  const crops = useMemo(() => oriented && frameRectangles(oriented.width, oriented.height, frame), [frame, oriented]);
  const openingWidth = crops ? Math.min(availableWidth, 270 * crops.detail.width / crops.detail.height) : 0;
  const openingHeight = crops && openingWidth ? openingWidth * crops.detail.height / crops.detail.width : 0;
  const poster = useMemo(() => crops && availableWidth > 2 ? homePosterCrop(crops.detail, availableWidth - 2) : undefined, [availableWidth, crops]);
  const ready = Boolean(dimensions && oriented && crops && openingWidth && openingHeight && !imageError && !disabled);
  const compactPreviews = textWidth < 270;
  const atDrawingLimit = (frame.ink?.length ?? 0) >= maxPhotoStrokes;

  function reframe(rotate: boolean) {
    if (!dimensions) return;
    const next = { layers, frame: rotate ? rotatePhotoFrame(frame, dimensions)
      : { ...centeredPhotoFrame(frame.sourceRevision, frame.shape), ink: frame.ink } };
    record(current.current, next);
    publish(next);
    setSelected(undefined);
    setMenu(undefined);
  }

  function finishText() {
    endTextEdit();
    setText(undefined);
    if (mode === 'text') setMode(undefined);
  }

  function openText(layer?: TextLayer) {
    if (layer && text?.id === layer.id) return;
    finishText();
    beginTextEdit();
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
    undoLast();
    setSelected(undefined);
  }

  const { gestures, active, previewStroke, adjustFromAccessibility } = usePhotoGestures({
    current, textBefore, ready, hasLayers: layers.length > 0, mode, dimensions, oriented, crops, openingWidth, openingHeight,
    atDrawingLimit, tool, color, penWidth: penWidths[weight], selected, setSelected, setEdits, onInteracting, editLayer, record, publish,
  });
  const namedLayer = layers.find(layer => layer.id === selected);
  const hint = mode === 'draw' ? 'Draw on the photo'
    : namedLayer || mode === 'text' ? 'Drag to move · Pinch to resize · Twist to rotate' : 'Drag to move · Pinch to zoom';

  function finishTool() {
    if (mode === 'text') {
      Keyboard.dismiss();
      finishText();
    } else setMode(undefined);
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
    const openEditor = () => { Keyboard.dismiss(); setCollapsed(false); };
    return <View onLayout={onLayout} style={compact ? styles.compact : styles.draftPreview}>
      <Pressable accessible={false} disabled={disabled} onPress={openEditor}>
        <CropPreview uri={uri} dimensions={dimensions} crop={compact ? crops.thumb : poster} detail={crops.detail} frame={frame}
          overlays={layers} width={compact ? 76 : availableWidth - 2} cornerRadius={radius.control} label="Selected round photo" />
      </Pressable>
      <View style={!compact && styles.editAction}>
        <Button label="Edit photo" variant="secondary" icon="pencil-outline" disabled={disabled}
          onPress={openEditor} />
      </View>
    </View>;
  }

  return <View style={styles.editor} onLayout={onLayout}>
    <View style={styles.heading}>
      <Text style={styles.title}>{mode === 'draw' ? 'Draw on photo' : mode === 'text' ? 'Text on photo' : 'Round photo'}</Text>
      <View style={styles.actions}>
        {canUndo &&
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
        <GestureDetector gesture={gestures} touchAction="none">
          <View style={[styles.stage, { width: openingWidth }]} collapsable={false} accessible accessibilityRole="image"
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
          <Pressable accessibilityRole="button" accessibilityLabel="Preview thumbnail" onPress={() => setMenu('Thumbnail')}
            style={[styles.preview, compactPreviews && styles.previewStack]}>
            <CropPreview uri={uri} dimensions={dimensions} crop={crops.thumb} detail={crops.detail} frame={frame}
              overlays={layers} width={36} cornerRadius={radius.control} stroke={previewStroke} />
            <Text style={styles.previewLabel}>Thumbnail</Text>
          </Pressable>
          {poster && <Pressable accessibilityRole="button" accessibilityLabel="Preview Home poster" onPress={() => setMenu('Home poster')}
            style={[styles.preview, compactPreviews && styles.previewStack]}>
            <CropPreview uri={uri} dimensions={dimensions} crop={poster} detail={crops.detail} frame={frame}
              overlays={layers} width={66} cornerRadius={radius.control} stroke={previewStroke} />
            <Text style={styles.previewLabel}>Home poster</Text>
          </Pressable>}
        </View>
      </> : <Text style={styles.hint}>Opening photo…</Text>}
    {!mode && <ButtonRow>
      <Button testID={testIds.draft.choosePhoto} label="Change photo" icon="images-outline" variant="secondary"
        disabled={disabled} onPress={onChangePhoto} />
      <Button label="Take photo" icon="camera-outline" variant="ghost" disabled={disabled} onPress={onTakePhoto} />
    </ButtonRow>}
    {(menu === 'Thumbnail' || menu === 'Home poster') && crops && dimensions && poster &&
      <Dialog title={menu} onClose={() => setMenu(undefined)}>
        <CropPreview uri={uri} dimensions={dimensions} crop={menu === 'Thumbnail' ? crops.thumb : poster}
          detail={crops.detail} frame={frame} overlays={layers} width={Math.min(availableWidth - 48, 280)} cornerRadius={radius.control} />
      </Dialog>}
    {menu === 'tools' && <Dialog title="Photo tools" onClose={() => setMenu(undefined)}>
      {layers.length > 0 && <RowGroup>
        <ChoiceRow label="Frame photo" checked={!selected} role="radio" onPress={() => { editLayer(); setMenu(undefined); }} />
        {layers.map(layer => <ChoiceRow key={layer.id} label={layerLabel(layer)} checked={selected === layer.id} role="radio"
          onPress={() => { editLayer(layer); setMenu(undefined); }} />)}
      </RowGroup>}
      <ActionFooter>
        <Button label="Rotate photo 90°" variant="ghost" onPress={() => reframe(true)} />
        <Button label="Reset framing" variant="ghost" onPress={() => reframe(false)} />
        {onRestorePhoto && <Button label="Undo photo replacement" variant="ghost"
          onPress={() => { setMenu(undefined); onRestorePhoto(); }} />}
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
