import { type ComponentRef, type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, Text, type TextInput, useWindowDimensions, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { GestureDetector } from 'react-native-gesture-handler';
import { PhotoToolScreen } from './photo-editor/tool-screen';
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
import { centeredPhotoFrame, frameRectangles, homePosterCrop, homePosterHeight, photoSizeAfterRotation, rotatePhotoFrame, type PhotoFrame } from '@/photo-framing';
import { layerLabel, maxOverlayText, maxPhotoOverlays, photoEmojis,
  type PhotoOverlay, type PhotoTextAppearance } from '@/photo-overlays';
import { testIds } from '@/test-ids';
import { positionOverlay } from '@/render-photo-overlays';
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
  onEditingChange?: (editing: boolean) => void;
  onInteracting: (interacting: boolean) => void;
  onChangePhoto: () => void;
  onTakePhoto: () => void;
  onRestorePhoto?: () => void;
};
type TextLayer = Extract<PhotoOverlay, { kind: 'text' }>;
const defaultLayers: PhotoOverlay[] = [];
export function RoundPhotoEditor({ ref, uri, initiallyCollapsed = false, initialFrame, initialOverlays = defaultLayers, disabled,
  onChange, onEditingChange, onInteracting, onChangePhoto, onTakePhoto, onRestorePhoto }: Props) {
  const styles = useStyles();
  const { dimensions, imageError } = usePhotoSize(uri);
  const { onLayout, availableWidth, textWidth } = useContentWidth();
  const { height, fontScale } = useWindowDimensions();
  const { beginTool, closeTool, edits, setEdits, current, textBefore, canUndo, record, publish, beginTextEdit, endTextEdit, undoLast } =
    usePhotoHistory({ frame: initialFrame, layers: initialOverlays }, onChange);
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);
  useLayoutEffect(() => {
    if (collapsed || imageError || !onEditingChange) return;
    onEditingChange(true);
    return () => onEditingChange(false);
  }, [collapsed, imageError, onEditingChange]);
  const typing = useKeyboardVisible(collapsed && initiallyCollapsed);
  const [mode, setMode] = useState<'draw' | 'text'>();
  const pendingPicker = useRef<() => void>(undefined);
  function openPicker() {
    const pick = pendingPicker.current;
    pendingPicker.current = undefined;
    pick?.();
  }
  function replacePhoto(pick: () => void) {
    pendingPicker.current = pick;
    setMenu(undefined);
    if (Platform.OS !== 'ios') requestAnimationFrame(openPicker);
  }
  const [menu, setMenu] = useState<'replace' | 'tools' | 'emoji' | 'Thumbnail' | 'Home preview'>();
  const [interacting, setInteracting] = useState(false);
  const [cropOnly, setCropOnly] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [text, setText] = useState<TextLayer>();
  const autoPlaceText = useRef(false);
  const caption = useRef<ComponentRef<typeof TextInput>>(null);
  const [focusText, setFocusText] = useState(false);
  const [tool, setTool] = useState<InkTool>('pen');
  const [color, setColor] = useState<InkColor>('yellow');
  const [weight, setWeight] = useState<keyof typeof penWidths>('medium');
  const { frame, layers } = edits;
  const oriented = useMemo(() => dimensions && photoSizeAfterRotation(dimensions, frame.rotation), [dimensions, frame.rotation]);
  const crops = useMemo(() => oriented && frameRectangles(oriented.width, oriented.height, frame), [frame, oriented]);
  const [toolHeight, setToolHeight] = useState(0);
  const compactText = useKeyboardVisible(mode === 'text') && toolHeight > 0 && toolHeight < 410;
  const maxCanvasHeight = compactText ? Math.max(76, toolHeight - 148) : 270;
  const openingWidth = crops ? Math.min(availableWidth, maxCanvasHeight * crops.detail.width / crops.detail.height) : 0;
  const openingHeight = crops && openingWidth ? openingWidth * crops.detail.height / crops.detail.width : 0;
  const posterHeight = homePosterHeight(height, fontScale);
  const poster = useMemo(() => crops && availableWidth > 2 ? homePosterCrop(crops.detail, availableWidth - 2, posterHeight) : undefined, [availableWidth, crops, posterHeight]);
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
    if (mode === 'text') { closeTool(true); setMode(undefined); }
  }

  function openText(layer?: TextLayer) {
    if (layer && text?.id === layer.id) return;
    finishText();
    setCropOnly(false);
    beginTool();
    beginTextEdit();
    autoPlaceText.current = !layer;
    const next = layer ?? { id: randomUUID(), kind: 'text', text: '', x: 0.5, y: 0.42,
      scale: 1, rotation: 0, look: 'shadow' };
    setSelected(next.id);
    setText(next);
    setFocusText(!layer);
    setMode('text');
  }

  function changeText(change: PhotoTextAppearance & { text?: string }) {
    if (!text || disabled) return;
    const existing = current.current.layers.find(layer => layer.id === text.id);
    const changed = { ...text, ...(existing?.kind === 'text' ? existing : undefined), ...change };
    const list = current.current.layers;
    const neighbours = autoPlaceText.current && crops && changed.text.trim()
      ? list.filter(item => item.id !== changed.id) : [];
    const next = crops && neighbours.length ? positionOverlay(changed, neighbours, crops.detail) : changed;
    const updated = !next.text.trim() ? list.filter(layer => layer.id !== next.id)
      : existing ? list.map(layer => layer.id === next.id ? next : layer) : [...list, next];
    setText(next);
    if (existing || updated.length !== list.length) publish({ frame: current.current.frame, layers: updated });
  }

  function editLayer(layer?: PhotoOverlay) {
    setCropOnly(!layer);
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
    undoLast();
    setSelected(undefined);
  }

  const { gestures, active, previewStroke, adjustFromAccessibility } = usePhotoGestures({
    current, textBefore, ready: ready && (mode !== 'text' || !!text?.text.trim()), hasLayers: layers.length > 0, cropOnly, mode, dimensions, oriented, crops, openingWidth, openingHeight,
    atDrawingLimit, tool, color, penWidth: penWidths[weight], selected, setSelected, setEdits, editLayer, record, publish,
    onInteracting(value) {
      if (value && mode === 'text') autoPlaceText.current = false;
      setInteracting(value);
      onInteracting(value);
    },
  });
  const namedLayer = layers.find(layer => layer.id === selected);
  const hint = mode === 'draw' ? 'Draw on the photo'
    : namedLayer || mode === 'text' ? 'Drag to move · Pinch to resize · Twist to rotate' : cropOnly && layers.length ? 'Drag to crop · Tap an item to edit it' : 'Drag to move · Pinch to zoom';

  function finishTool() {
    if (active.current.size) return;
    if (mode === 'text') {
      Keyboard.dismiss();
      finishText();
    } else {
      closeTool(true);
      setMode(undefined);
    }
    if (initiallyCollapsed) {
      setSelected(undefined);
      setCollapsed(true);
    }
  }

  function cancelTool() {
    if (active.current.size) return;
    Keyboard.dismiss();
    closeTool(false);
    setText(undefined);
    setSelected(undefined);
    setMode(undefined);
  }

  useImperativeHandle(ref, () => ({
    collapse() {
      if (!ready || collapsed || active.current.size) return;
      if (mode) finishTool();
      setSelected(undefined);
      setCollapsed(true);
    },
  }));

  if (collapsed && dimensions && crops) {
    const compact = typing || !initiallyCollapsed || textWidth < 300 || !poster;
    const openEditor = () => { Keyboard.dismiss(); setCollapsed(false); };
    return <View onLayout={onLayout} style={compact ? styles.compact : styles.draftPreview}>
      <Pressable style={styles.previewFrame} accessible={false} disabled={disabled} onPress={openEditor}>
        <CropPreview uri={uri} dimensions={dimensions} crop={compact ? crops.thumb : poster} detail={crops.detail} frame={frame}
          overlays={layers} width={compact ? 76 : availableWidth - 2} cornerRadius={radius.control} label="Selected round photo" />
      </Pressable>
      <View style={compact ? styles.compactAction : styles.editAction}>
        <Button label="Edit photo" variant="secondary" icon={textWidth < 200 ? undefined : "pencil-outline"} disabled={disabled}
          onPress={openEditor} />
      </View>
    </View>;
  }

  const undoAction = mode !== 'text' && canUndo && <Button label="Undo" accessibilityLabel="Undo photo edit" variant="ghost"
    disabled={!ready || interacting} onPress={undo} />;
  const canvas = dimensions && crops && openingWidth > 0 ? (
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
  ) : null;

  if (mode) return <PhotoToolScreen title={mode === 'draw' ? 'Draw on photo' : 'Text on photo'}
    undo={undoAction} interacting={interacting} disabled={disabled} onCancel={cancelTool} onDone={finishTool}
    caption={caption} onViewport={setToolHeight} compact={compactText} onShow={() => {
      // Android needs the modal window to own keyboard focus before opening the IME.
      const input = caption.current;
      if (input && focusText) setTimeout(() => {
        if (caption.current === input) input.focus();
      }, 120);
    }}>
    {canvas}
    {mode === 'text' && text && <View style={styles.panel}>
      <Input ref={caption} key={text.id} accessibilityLabel="Text on photo" placeholder="Write on your photo" value={text.text}
        maxLength={maxOverlayText} editable={ready}
        onChangeText={value => changeText({ text: value })} returnKeyType="done"
        onSubmitEditing={finishTool} />
      {compactText ? <Button label="Style text" variant="ghost" onPress={Keyboard.dismiss} /> : <>
        {!!text.text.trim() && <Text style={styles.hint}>{hint}</Text>}
        <View style={styles.segmentRow}><Segments options={text.look === 'italic' ? textLooks : typeOptions} value={text.look ?? 'label'}
          onChange={look => changeText({ look })} disabled={!ready} minOptionWidth={68} /></View>
        <View style={styles.heading}>
          <Palette colors={textPalette} value={text.color ?? 'cream'} onChange={next => changeText({ color: next })} disabled={!ready} />
          {!!text.text.trim() && <IconButton label="Remove text" icon="trash-outline" disabled={!ready} onPress={() => removeLayer(text.id)} />}
        </View>
      </>}
    </View>}
    {mode === 'draw' && <View style={styles.panel}>
      <View style={styles.segmentRow}><Segments options={drawingTools} value={tool} onChange={setTool} disabled={!ready} minOptionWidth={78} /></View>
      <Palette colors={inkPalette} value={color} onChange={setColor} disabled={!ready} />
      <View style={styles.segmentRow}><Segments options={widthOptions} value={weight} onChange={setWeight} disabled={!ready} minOptionWidth={74} /></View>
      {atDrawingLimit && (canUndo ? <Text style={styles.hint}>Undo a stroke to make room for more drawing.</Text>
        : <Button label="Remove last stroke" variant="secondary" disabled={!ready || interacting} onPress={() => {
          const next = { layers, frame: { ...frame, ink: frame.ink?.slice(0, -1) } };
          record(current.current, next);
          publish(next);
        }} />)}
    </View>}
  </PhotoToolScreen>;

  const replacement = <ButtonRow>
    <Button testID={testIds.draft.choosePhoto} label="Change photo" icon="images-outline" variant="secondary"
      disabled={disabled} onPress={onChangePhoto} />
    <Button label="Take photo" icon="camera-outline" variant="ghost" disabled={disabled} onPress={onTakePhoto} />
  </ButtonRow>;
  return <View style={styles.editor} onLayout={onLayout}>
    {imageError ? <>
      <Text style={styles.hint}>Couldn’t open this photo. Choose a different photo.</Text>
      {replacement}
    </>
      : dimensions && crops && canvas ? <>
        {canvas}
        <View style={styles.actions}>
          <Button label="Text" accessibilityLabel="Add text to photo" variant="ghost" disabled={!ready || layers.length >= maxPhotoOverlays}
            onPress={() => openText()} />
          <Button label="Draw" accessibilityLabel="Draw on photo" variant="ghost" disabled={!ready} onPress={() => {
            Keyboard.dismiss();
            setSelected(undefined);
            beginTool();
            setMode('draw');
          }} />
          <View style={styles.trailingTools}>
            {undoAction}
            <IconButton label="More photo tools" icon="ellipsis-horizontal" disabled={!ready} onPress={() => setMenu('tools')} />
          </View>
        </View>
        {namedLayer ? <View style={styles.heading}>
          <Text style={[styles.hint, styles.layerHint]}>{hint}</Text>
          <Button compact variant="secondary" label="Crop photo" disabled={!ready} onPress={() => editLayer()} />
        </View> : <Text style={styles.hint}>{hint}</Text>}
        {layers.length >= maxPhotoOverlays && <Text style={styles.hint}>Remove text or an emoji to add another.</Text>}
        <View style={styles.previews}>
          <Pressable accessibilityRole="button" accessibilityLabel="Preview thumbnail" onPress={() => setMenu('Thumbnail')}
            style={[styles.preview, compactPreviews && styles.previewStack]}>
            <View style={styles.previewSlot}>
              <View style={styles.previewFrame}>
                <CropPreview uri={uri} dimensions={dimensions} crop={crops.thumb} detail={crops.detail} frame={frame}
                  overlays={layers} width={36} cornerRadius={radius.control} />
              </View>
            </View>
            <Text style={styles.previewLabel}>Thumbnail</Text>
          </Pressable>
          {poster && <Pressable accessibilityRole="button" accessibilityLabel="Preview on Home" onPress={() => setMenu('Home preview')}
            style={[styles.preview, compactPreviews && styles.previewStack]}>
            <View style={styles.previewSlot}>
              <View style={styles.previewFrame}>
                <CropPreview uri={uri} dimensions={dimensions} crop={poster} detail={crops.detail} frame={frame}
                  overlays={layers} width={66} cornerRadius={radius.control} />
              </View>
            </View>
            <Text style={styles.previewLabel}>Home preview</Text>
          </Pressable>}
        </View>
        <ButtonRow>
          <Button label="Change photo" icon="images-outline" variant="ghost" disabled={disabled} onPress={() => setMenu('replace')} />
          {!onEditingChange && <Button label="Done editing" variant="secondary" disabled={!ready || interacting}
            onPress={() => { setSelected(undefined); setCollapsed(true); }} />}
        </ButtonRow>
      </> : <Text style={styles.hint}>Opening photo…</Text>}
    {(menu === 'Thumbnail' || menu === 'Home preview') && crops && dimensions && poster &&
      <Dialog title={menu} closeLabel="Close" onClose={() => setMenu(undefined)}>
        <View style={styles.stage}>
          <CropPreview uri={uri} dimensions={dimensions} crop={menu === 'Thumbnail' ? crops.thumb : poster}
            detail={crops.detail} frame={frame} overlays={layers} width={Math.min(availableWidth - 48, 280)} cornerRadius={radius.control} />
        </View>
      </Dialog>}
    <Dialog visible={menu === 'replace'} title="Change photo" onDismiss={openPicker} onClose={() => setMenu(undefined)}>
      <Button testID={testIds.draft.choosePhoto} label="Choose photo" icon="images-outline" variant="secondary"
        disabled={disabled} onPress={() => replacePhoto(onChangePhoto)} />
      <Button label="Take photo" icon="camera-outline" variant="secondary" disabled={disabled} onPress={() => replacePhoto(onTakePhoto)} />
      {onRestorePhoto && <Button label="Undo photo replacement" variant="ghost" disabled={disabled}
        onPress={() => { setMenu(undefined); onRestorePhoto(); }} />}
    </Dialog>
    <Dialog visible={menu === 'tools'} title="Photo tools" onClose={() => setMenu(undefined)}>
      {layers.length > 0 && <><Text style={styles.hint}>Select a layer to edit</Text><RowGroup>
        <ChoiceRow label="Crop photo" checked={!selected} role="radio" onPress={() => { editLayer(); setMenu(undefined); }} />
        {layers.map(layer => <ChoiceRow key={layer.id} label={layer.kind === 'text' ? `Text · ${layer.text}` : layerLabel(layer)} checked={selected === layer.id} role="radio"
          onPress={() => { editLayer(layer); setMenu(undefined); }} />)}
      </RowGroup></>}
      <ActionFooter>
        <Button label="Rotate photo 90°" variant="ghost" onPress={() => reframe(true)} />
        <Button label="Reset framing" variant="ghost" onPress={() => reframe(false)} />
        <Button label="Add emoji" variant="ghost" disabled={layers.length >= maxPhotoOverlays} onPress={() => setMenu('emoji')} />
        {layers.length >= maxPhotoOverlays && <Text style={styles.hint}>Remove text or an emoji to add another.</Text>}
        {namedLayer && namedLayer.kind !== 'text' && <Button label="Remove selected item" variant="ghost"
          onPress={() => { removeLayer(namedLayer.id); setMenu(undefined); }} />}
      </ActionFooter>
    </Dialog>
    {menu === 'emoji' && <Dialog title="Choose an emoji" onClose={() => setMenu(undefined)}>
      <View style={styles.palette}>
        {(Object.keys(photoEmojis) as (keyof typeof photoEmojis)[]).map(emoji =>
          <Button key={emoji} label={emoji} accessibilityLabel={photoEmojis[emoji]} variant="ghost" onPress={() => {
            finishText();
            const before = current.current;
            if (before.layers.length >= maxPhotoOverlays) return;
            const emojiLayer = { id: randomUUID(), kind: 'emoji', emoji, x: 0.7, y: 0.36, scale: 1, rotation: 0 } as const;
            const layer = crops && before.layers.length ? positionOverlay(emojiLayer, before.layers, crops.detail) : emojiLayer;
            const next = { ...before, layers: [...before.layers, layer] };
            record(before, next);
            publish(next);
            setMode(undefined);
            setCropOnly(false);
            setSelected(layer.id);
            setMenu(undefined);
          }} />)}
      </View>
    </Dialog>}
  </View>;
}
