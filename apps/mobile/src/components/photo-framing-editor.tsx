import { GalleryIcon } from '@/components/gallery-icon';
import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionFooter, Button, ButtonRow, Header, Notice, Screen, Segments } from '@/components/ui';
import { ChoiceRow } from '@/components/action-row';
import { Dialog } from '@/components/dialog';
import { GalleryBack } from '@/components/gallery-art';
import { centeredPhotoFrame, frameRectangles, homePosterCrop, panFrame, selectPhotoShape, type FrameTarget, type PhotoFrame, type PhotoRect, type PhotoShape } from '@/photo-framing';
import { radius, spacing, themedStyles, typography, useColors } from '@/theme';

const shapes: Record<PhotoShape, string> = {
  original: 'Original', wide: 'Wide', square: 'Square', portrait: 'Portrait · 4:5',
};

export function PhotoFramingEditor({ uri, initialFrame, title, mode = 'round', busy, error, onCancel, onApply }: {
  uri: string; initialFrame: PhotoFrame; busy: boolean; error?: string;
  onCancel: () => void; onApply: (frame: PhotoFrame) => void;
} & ({ mode?: 'round'; title: string } | { mode: 'avatar'; title?: never })) {
  const styles = useStyles();
  const colors = useColors();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isAvatar = mode === 'avatar';
  const firstTarget = isAvatar ? 'thumb' : 'detail';
  const [frame, setFrame] = useState(initialFrame);
  const [target, setTarget] = useState<FrameTarget>(firstTarget);
  const { dimensions, imageError } = usePhotoSize(uri);
  const [choosingShape, setChoosingShape] = useState(false);
  const [dragging, setDragging] = useState(false);
  const touch = useRef<{ id: number; x: number; y: number } | undefined>(undefined);

  const rectangles = dimensions && frameRectangles(dimensions.width, dimensions.height, frame);
  const crop = target === 'detail' ? rectangles?.detail : rectangles?.thumb;
  const aspect = crop ? crop.width / crop.height : 1;
  const contentWidth = Math.max(1, width - insets.left - insets.right - spacing.md * 2);
  // Match the interior width of the bordered Home card.
  const posterWidth = Math.max(1, contentWidth - 2);
  const stageHeight = Math.min(height * 0.32, 300);
  const editorWidth = Math.min(contentWidth, stageHeight * aspect);
  const editorHeight = editorWidth / aspect;

  const bounds = target === 'detail' ? rectangles?.original : rectangles?.detail;
  const canPanX = Boolean(bounds && crop && bounds.width - crop.width > 0.5);
  const canPanY = Boolean(bounds && crop && bounds.height - crop.height > 0.5);
  const roundHint = canPanX || canPanY
    ? target === 'detail' ? 'Drag the photo to position it.' : 'Drag to position your square thumbnail.'
    : target === 'detail' ? 'The whole photo fits. Choose another shape to reposition it.' : 'The thumbnail uses the whole round photo.';
  const hint = isAvatar
    ? (canPanX || canPanY ? 'Drag the photo to position your face in the preview.' : 'The whole photo fits in the square.')
    : roundHint;

  function pan(dx: number, dy: number) {
    if (!dimensions || busy) return;
    setFrame(previous => panFrame(previous, target, dx, dy, editorWidth, editorHeight, dimensions.width, dimensions.height));
  }

  function trackTouch(event: GestureResponderEvent) {
    const fingers = event.nativeEvent.touches;
    if (fingers.length !== 1) {
      touch.current = undefined;
      return;
    }
    const { identifier: id, pageX: x, pageY: y } = fingers[0];
    const previous = touch.current;
    touch.current = { id, x, y };
    if (previous?.id === id) pan(x - previous.x, y - previous.y);
  }

  function finishDrag() {
    touch.current = undefined;
    setDragging(false);
  }
  return <Screen>
    <ScrollView scrollEnabled={!dragging} contentContainerStyle={styles.content}>
      <GalleryBack label="Cancel framing" disabled={busy} onPress={onCancel} />
      <Header title={isAvatar ? 'Frame your profile photo' : 'Frame your photo'} />
      <View pointerEvents={busy ? 'none' : 'auto'} style={styles.controls}>
        {!isAvatar ? <Segments options={[{ key: 'detail' as const, label: 'Round photo' }, { key: 'thumb' as const, label: 'Feed thumbnail' }]}
          value={target} onChange={setTarget} /> : null}
        {target === 'detail' ? <Pressable accessibilityRole="button" accessibilityLabel={`Shape, ${shapes[frame.shape]}`}
          onPress={() => setChoosingShape(true)} style={styles.shape}>
          <Text style={styles.label}>Shape</Text><Text style={styles.shapeValue}>{shapes[frame.shape]}</Text>
          <GalleryIcon name="chevron-down" size={17} color={colors.action} />
        </Pressable> : null}
        {imageError ? <Notice message="Couldn’t open this photo. Choose a different photo." /> :
          <View style={[styles.stage, { minHeight: stageHeight }]}>
            {dimensions && crop ? <View accessible accessibilityRole="image" accessibilityLabel="Photo to frame" accessibilityHint={hint}
              accessibilityActions={[
                ...(canPanX ? [{ name: 'left', label: 'Move photo left' }, { name: 'right', label: 'Move photo right' }] : []),
                ...(canPanY ? [{ name: 'up', label: 'Move photo up' }, { name: 'down', label: 'Move photo down' }] : []),
              ]}
              onAccessibilityAction={({ nativeEvent: { actionName } }) => {
                if (actionName === 'left') pan(-editorWidth / 8, 0);
                if (actionName === 'right') pan(editorWidth / 8, 0);
                if (actionName === 'up') pan(0, -editorHeight / 8);
                if (actionName === 'down') pan(0, editorHeight / 8);
              }}
              style={{ width: editorWidth, height: editorHeight, overflow: 'hidden' }}
              onStartShouldSetResponder={() => !busy && (canPanX || canPanY)}
              onResponderGrant={event => { setDragging(true); trackTouch(event); }}
              onTouchStart={trackTouch} onTouchMove={trackTouch} onTouchEnd={trackTouch}
              onResponderRelease={finishDrag} onResponderTerminate={finishDrag}
              onResponderTerminationRequest={() => false}>
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <CropPreview uri={uri} dimensions={dimensions} crop={crop} width={editorWidth} />
              </View>
            </View> : <Text style={styles.onStage}>Opening photo…</Text>}
          </View>}
        {dimensions && <Text style={styles.hint}>{hint}</Text>}
        {dimensions && rectangles ? <>
          <Text accessibilityRole="header" style={styles.heading}>What friends see</Text>
          {isAvatar ? <View style={styles.avatarPreview}>
            <CropPreview uri={uri} dimensions={dimensions} crop={rectangles.thumb} width={84} circle label="Circular profile photo preview" />
          </View> : <>
            <Text style={styles.previewLabel}>Home poster</Text>
            <View style={styles.previewCard}>
              <CropPreview uri={uri} dimensions={dimensions} crop={homePosterCrop(rectangles.detail, posterWidth)}
                width={posterWidth} label="Home poster preview" />
            </View>
            <View style={styles.feedRow}>
              <View style={styles.copy}><Text style={styles.label}>{title}</Text><Text style={styles.note}>Square feed thumbnail</Text></View>
              <CropPreview uri={uri} dimensions={dimensions} crop={rectangles.thumb} width={48} cornerRadius={radius.control} label="Square feed thumbnail preview" />
            </View>
            <Text style={styles.previewLabel}>Full photo friends can open</Text>
            <View style={styles.previewCard}>
              <CropPreview uri={uri} dimensions={dimensions} crop={rectangles.detail}
                width={Math.min(posterWidth, stageHeight * rectangles.detail.width / rectangles.detail.height)} label="Full round photo preview" />
            </View>
          </>}
        </> : null}
      </View>
    </ScrollView>
    <ActionFooter>
      {error ? <Notice message={error} /> : null}
      <ButtonRow>
        <Button label="Reset" accessibilityLabel="Reset framing" variant="secondary" disabled={busy || !dimensions}
          onPress={() => { setFrame(centeredPhotoFrame(frame.sourceRevision, frame.shape)); setTarget(firstTarget); }} />
        <Button label={isAvatar ? 'Use this photo' : 'Use this frame'} busy={busy} disabled={!dimensions || imageError} onPress={() => onApply(frame)} />
      </ButtonRow>
    </ActionFooter>
    {choosingShape ? <Dialog title="Photo shape" onClose={() => setChoosingShape(false)}>
      {(Object.keys(shapes) as PhotoShape[]).map(shape => <ChoiceRow key={shape} role="radio" label={shapes[shape]} checked={frame.shape === shape}
        onPress={() => { setFrame(previous => selectPhotoShape(previous, shape)); setChoosingShape(false); }} />)}
    </Dialog> : null}
  </Screen>;
}

type Dimensions = { width: number; height: number };

export function usePhotoSize(uri: string | undefined) {
  const [image, setImage] = useState<{ uri: string; dimensions?: Dimensions }>();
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

export function CropPreview({ uri, dimensions, crop, width, label, circle = false, cornerRadius = radius.surface }: {
  uri: string; dimensions: Dimensions; crop: PhotoRect; width: number; label?: string; circle?: boolean; cornerRadius?: number;
}) {
  const scale = width / crop.width;
  return <View accessible={Boolean(label)} accessibilityRole={label ? 'image' : undefined} accessibilityLabel={label}
    style={{ width, height: crop.height * scale, borderRadius: circle ? width / 2 : cornerRadius, overflow: 'hidden' }}>
    <Image accessible={false} source={{ uri }} resizeMode="stretch" style={{ position: 'absolute', width: dimensions.width * scale,
      height: dimensions.height * scale, left: -crop.x * scale, top: -crop.y * scale }} />
  </View>;
}

const useStyles = themedStyles(colors => ({
  content: { gap: spacing.sm, paddingBottom: spacing.md },
  controls: { gap: spacing.xs },
  stage: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.surface, overflow: 'hidden', backgroundColor: '#17171C' },
  onStage: { ...typography.caption, color: '#FFF' },
  shape: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: spacing.sm },
  label: { ...typography.item, color: colors.ink },
  shapeValue: { ...typography.item, color: colors.action, flex: 1, textAlign: 'right' },
  hint: { ...typography.caption, color: colors.muted, textAlign: 'center', marginTop: spacing.xs },
  heading: { ...typography.heading, color: colors.ink, marginTop: spacing.sm },
  previewLabel: { ...typography.item, color: colors.ink },
  avatarPreview: { alignItems: 'center', paddingVertical: spacing.sm },
  previewCard: { alignItems: 'center', borderRadius: radius.surface, overflow: 'hidden', backgroundColor: colors.inset, borderWidth: 1, borderColor: colors.line },
  feedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.sm, borderRadius: radius.surface, backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line },
  copy: { flex: 1 }, note: { ...typography.caption, color: colors.muted },
}));
