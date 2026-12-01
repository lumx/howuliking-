import { useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { ActionFooter, Button, ButtonRow, Header, Notice, Screen, Segments } from '@/components/ui';
import { GalleryBack } from '@/components/gallery-art';
import { PhotoProgressRing } from '@/components/photo-progress-ring';
import {
  centeredPhotoFrame, clamp, frameRectangles, homePosterCrop, MAX_FRAME_ZOOM, panFrame,
  photoSizeAfterRotation, rotatePhotoFrame, zoomPhotoFrame, type PhotoFrame, type PhotoRect, type PhotoRotation, type PhotoSize,
} from '@/photo-framing';
import { radius, spacing, themedStyles, typography } from '@/theme';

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
type PhotoGesture = { id: number; x: number; y: number } | { span: number };

export function PhotoFramingEditor({ uri, initialFrame, mode = 'round', busy, error, onCancel, onApply }: {
  uri: string; initialFrame: PhotoFrame; mode?: 'round' | 'avatar'; busy: boolean; error?: string;
  onCancel: () => void; onApply: (frame: PhotoFrame) => void;
}) {
  const styles = useStyles();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isAvatar = mode === 'avatar';
  const [frame, setFrame] = useState(initialFrame);
  const [view, setView] = useState<RoundView>('detail');
  const { dimensions, imageError } = usePhotoSize(uri);
  const [dragging, setDragging] = useState(false);
  const touch = useRef<PhotoGesture | undefined>(undefined);

  const stage = {
    width: Math.max(1, width - insets.left - insets.right - spacing.md * 2),
    height: Math.min(height * 0.4, 340),
  };
  const preview = isAvatar ? 'thumb' : view;
  const target = preview === 'poster' ? undefined : preview;
  const oriented = dimensions && photoSizeAfterRotation(dimensions, frame.rotation);
  const rectangles = oriented && frameRectangles(oriented.width, oriented.height, frame);
  // Match the inside of the bordered Home card.
  const crop = rectangles && (preview === 'poster'
    ? homePosterCrop(rectangles.detail, Math.max(1, stage.width - 2))
    : rectangles[preview]);
  const aspect = crop ? crop.width / crop.height : 1;
  const openingWidth = Math.min(Math.max(1, stage.width - spacing.md * 2), Math.max(1, stage.height - spacing.md * 2) * aspect);
  const openingHeight = openingWidth / aspect;
  const opening = {
    x: (stage.width - openingWidth) / 2, y: (stage.height - openingHeight) / 2,
    width: openingWidth, height: openingHeight,
  };
  const parent = target === 'detail' ? rectangles?.original : rectangles?.detail;
  const editable = Boolean(oriented && target && !busy);
  const canPanX = editable && Boolean(parent && crop && parent.width - crop.width > 0.5);
  const canPanY = editable && Boolean(parent && crop && parent.height - crop.height > 0.5);
  const zoom = target === 'thumb' ? frame.thumbZoom ?? 1 : frame.zoom;
  const hint = target ? 'Pinch to zoom. Drag to position the photo.' : 'Home shows this crop of the round photo.';

  function pan(dx: number, dy: number) {
    if (!editable || !target || !oriented) return;
    setFrame(previous => panFrame(previous, target, dx, dy, opening.width, opening.height, oriented.width, oriented.height));
  }

  function changeZoom(factor: number, anchor?: { x: number; y: number }) {
    if (!editable || !target || !oriented) return;
    setFrame(previous => zoomPhotoFrame(previous, target, factor, oriented.width, oriented.height, anchor));
  }

  function trackTouch(event: GestureResponderEvent) {
    if (!editable) return;
    const fingers = event.nativeEvent.touches;
    const previous = touch.current;
    if (fingers.length === 2) {
      const [first, second] = fingers;
      const span = Math.hypot(first.pageX - second.pageX, first.pageY - second.pageY);
      touch.current = { span };
      if (span > 0 && previous && 'span' in previous && previous.span > 0) {
        const x = (first.locationX + second.locationX) / 2;
        const y = (first.locationY + second.locationY) / 2;
        changeZoom(span / previous.span, { x: clamp((x - opening.x) / opening.width), y: clamp((y - opening.y) / opening.height) });
      }
    } else if (fingers.length === 1) {
      const { identifier: id, pageX: x, pageY: y } = fingers[0];
      touch.current = { id, x, y };
      if (previous && 'id' in previous && previous.id === id) pan(x - previous.x, y - previous.y);
    } else {
      touch.current = undefined;
    }
  }

  function finishDrag() {
    touch.current = undefined;
    setDragging(false);
  }

  return <Screen bottomActions>
    <ScrollView scrollEnabled={!dragging} contentContainerStyle={styles.content}>
      <GalleryBack label="Cancel framing" disabled={busy} onPress={onCancel} />
      <Header title={isAvatar ? 'Frame your profile photo' : 'Frame your photo'} />
      {!isAvatar && !imageError ? <Segments options={roundViews} value={view} onChange={setView} disabled={busy} minOptionWidth={96} /> : null}
      {imageError ? <Notice message="Couldn’t open this photo. Choose a different photo." /> :
        <View style={[styles.stage, { height: stage.height }]} accessible={!busy && Boolean(dimensions && crop)} accessibilityRole="image"
          accessibilityLabel={isAvatar ? 'Profile photo preview' : previewLabels[preview]} accessibilityHint={hint}
          accessibilityActions={[
            ...(canPanX ? [{ name: 'left', label: 'Move photo left' }, { name: 'right', label: 'Move photo right' }] : []),
            ...(canPanY ? [{ name: 'up', label: 'Move photo up' }, { name: 'down', label: 'Move photo down' }] : []),
          ]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            if (actionName === 'left') pan(-opening.width / 8, 0);
            if (actionName === 'right') pan(opening.width / 8, 0);
            if (actionName === 'up') pan(0, -opening.height / 8);
            if (actionName === 'down') pan(0, opening.height / 8);
          }}
          onStartShouldSetResponder={() => editable}
          onResponderGrant={event => { setDragging(true); trackTouch(event); }}
          onTouchStart={trackTouch} onTouchMove={trackTouch} onTouchEnd={trackTouch}
          onResponderRelease={finishDrag} onResponderTerminate={finishDrag}
          onResponderTerminationRequest={() => false}>
          {dimensions && crop ?
            <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <PhotoLayer uri={uri} dimensions={dimensions} rotation={frame.rotation} crop={crop} opening={opening} />
              <CropOverlay stage={stage} opening={opening} circle={isAvatar} />
            </View> : <Text style={styles.onStage}>Opening photo…</Text>}
          {busy && <PhotoProgressRing label="Preparing photo" />}
        </View>}
      {busy ? <Text accessibilityLiveRegion="polite" style={styles.hint}>Preparing photo…</Text>
        : dimensions ? <Text style={styles.hint}>{hint}</Text> : null}
      {dimensions && target ? <ButtonRow>
        <Button label="Zoom out" variant="secondary" disabled={busy || zoom <= 1} onPress={() => changeZoom(1 / zoomStep)} />
        <Button label="Zoom in" variant="secondary" disabled={busy || zoom >= MAX_FRAME_ZOOM} onPress={() => changeZoom(zoomStep)} />
        <Button label="Rotate" accessibilityLabel="Rotate photo 90 degrees clockwise" variant="secondary" disabled={busy}
          onPress={() => setFrame(rotatePhotoFrame)} />
      </ButtonRow> : null}
    </ScrollView>
    <ActionFooter>
      {error ? <Notice message={error} /> : null}
      <ButtonRow>
        <Button label="Reset" accessibilityLabel="Reset framing" variant="secondary" disabled={busy || !dimensions}
          onPress={() => { setFrame(centeredPhotoFrame(frame.sourceRevision, frame.shape)); setView('detail'); }} />
        <Button label={isAvatar ? 'Use this photo' : 'Use this frame'} busy={busy} disabled={!dimensions} onPress={() => onApply(frame)} />
      </ButtonRow>
    </ActionFooter>
  </Screen>;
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

function PhotoLayer({ uri, dimensions, crop, opening, rotation = 0 }: {
  uri: string; dimensions: PhotoSize; crop: PhotoRect; opening: PhotoRect; rotation?: PhotoRotation;
}) {
  const { width, height } = dimensions;
  const oriented = photoSizeAfterRotation(dimensions, rotation);
  const scale = opening.width / crop.width;
  // React Native rotates the image around its center. Position its rotated bounds at the crop origin.
  return <Image accessible={false} source={{ uri }} resizeMode="stretch" style={{
    position: 'absolute', width: width * scale, height: height * scale,
    left: opening.x + ((oriented.width - width) / 2 - crop.x) * scale,
    top: opening.y + ((oriented.height - height) / 2 - crop.y) * scale,
    transform: [{ rotate: `${rotation}deg` }],
  }} />;
}

export function CropPreview({ uri, dimensions, crop, width, label, circle = false, cornerRadius = radius.surface, rotation }: {
  uri: string; dimensions: PhotoSize; crop: PhotoRect; width: number; label?: string; circle?: boolean; cornerRadius?: number; rotation?: PhotoRotation;
}) {
  const height = crop.height * width / crop.width;
  return <View accessible={Boolean(label)} accessibilityRole={label ? 'image' : undefined} accessibilityLabel={label}
    style={{ width, height, borderRadius: circle ? width / 2 : cornerRadius, overflow: 'hidden' }}>
    <PhotoLayer uri={uri} dimensions={dimensions} crop={crop} rotation={rotation} opening={{ x: 0, y: 0, width, height }} />
  </View>;
}

const useStyles = themedStyles(colors => ({
  content: { gap: spacing.sm, paddingBottom: spacing.md },
  stage: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.surface, overflow: 'hidden', backgroundColor: colors.inset },
  onStage: { ...typography.caption, color: colors.muted },
  hint: { ...typography.caption, color: colors.muted, textAlign: 'center' },
}));
