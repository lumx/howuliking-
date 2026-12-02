import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import {
  GestureDetector, ScrollView, usePanGesture, usePinchGesture, useRotationGesture, useSimultaneousGestures,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { ActionFooter, Button, ButtonRow, Header, Notice, Screen, Segments, useContentWidth, useFooterLayout } from '@/components/ui';
import { GalleryBack } from '@/components/gallery-art';
import { PhotoProgressBar } from '@/components/photo-progress-bar';
import {
  centeredPhotoFrame, frameRectangles, homePosterCrop, MAX_FRAME_ZOOM, MIN_FRAME_ZOOM, photoPlacement,
  photoSizeAfterRotation, transformPhotoFrame, type PhotoFrame, type PhotoRect, type PhotoSize,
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

export function PhotoFramingEditor({ uri, initialFrame, mode = 'round', busy, percentPrepared, error, onCancel, onApply }: {
  uri: string; initialFrame: PhotoFrame; mode?: 'round' | 'avatar'; busy: boolean; percentPrepared?: number; error?: string;
  onCancel: () => void; onApply: (frame: PhotoFrame) => void;
}) {
  const styles = useStyles();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { onLayout: measureStage, availableWidth: measuredStageWidth } = useContentWidth();
  const { scrollFooter, measureViewport, measureFooter } = useFooterLayout();
  const isAvatar = mode === 'avatar';
  const [frame, setFrame] = useState(initialFrame);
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
  const oriented = dimensions && photoSizeAfterRotation(dimensions, frame.rotation);
  const rectangles = oriented && frameRectangles(oriented.width, oriented.height, frame);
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
  const canPanX = editable && (target === 'detail' || Boolean(parent && editorCrop && parent.width - editorCrop.width > 0.5));
  const canPanY = editable && (target === 'detail' || Boolean(parent && editorCrop && parent.height - editorCrop.height > 0.5));
  const zoom = target === 'thumb' ? frame.thumbZoom ?? 1 : frame.zoom;
  const hint = target ? 'Drag to move. Pinch to resize. Twist with two fingers to rotate.'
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

  // Native recognizers supply deltas. Apply them to the same frame used by the buttons and JPEG exporter.
  const drag = usePanGesture({
    enabled: editable, disableReanimated: true, minDistance: 1, averageTouches: true,
    onUpdate: event => pan(event.changeX, event.changeY, true),
  });
  const pinch = usePinchGesture({
    enabled: editable, disableReanimated: true,
    onUpdate: event => change(event.scaleChange, 0, { from: anchor(event.focalX, event.focalY), deferred: true }),
  });
  const twist = useRotationGesture({
    enabled: editable, disableReanimated: true,
    onUpdate: event => change(1, event.rotationChange * 180 / Math.PI, { from: anchor(event.anchorX, event.anchorY), deferred: true }),
  });
  const gestures = useSimultaneousGestures(drag, pinch, twist);

  const actions = (
    <View onLayout={measureFooter} style={styles.footer}>
      <ActionFooter>
        {error ? <Notice message={error} /> : null}
        <ButtonRow>
          <Button label="Reset" accessibilityLabel="Reset framing" variant="secondary" disabled={busy || !dimensions}
            onPress={() => { showFrame(centeredPhotoFrame(frame.sourceRevision, frame.shape)); setView('detail'); }} />
          <Button label={isAvatar ? 'Use this photo' : 'Use this frame'} busy={busy} disabled={!dimensions} onPress={() => { showFrame(latestFrame.current); onApply(latestFrame.current); }} />
        </ButtonRow>
      </ActionFooter>
    </View>
  );
  return <Screen bottomActions accent={isAvatar ? 'profile' : 'newRound'}><View style={styles.layout} onLayout={measureViewport}>
    <ScrollView requireToFail={gestures} contentContainerStyle={styles.content}>
      <GalleryBack label="Cancel framing" disabled={busy} onPress={onCancel} />
      <Header title={isAvatar ? 'Frame your profile photo' : 'Frame your photo'} />
      {!isAvatar && !imageError ? <Segments options={roundViews} value={view} onChange={next => { showFrame(latestFrame.current); setView(next); }} disabled={busy} minOptionWidth={96} /> : null}
      {imageError ? <Notice message="Couldn’t open this photo. Choose a different photo." /> :
        <GestureDetector gesture={gestures} touchAction={editable ? 'none' : 'auto'}>
          <View onLayout={measureStage} style={[styles.stage, { height: stage.height }]} accessible={!busy && Boolean(dimensions && guide)} accessibilityRole="image"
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
            }}>
            {dimensions && editorCrop && guide ?
              <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <PhotoLayer uri={uri} dimensions={dimensions} frame={frame} crop={editorCrop} opening={opening} />
                <CropOverlay stage={stage} opening={guide} circle={isAvatar} />
              </View> : <Text style={styles.onStage}>Opening photo…</Text>}
            {busy && <PhotoProgressBar label="Preparing photo" percent={percentPrepared} overlay />}
          </View>
        </GestureDetector>}
      {busy ? <Text accessibilityLiveRegion="polite" style={styles.hint}>Preparing photo…</Text>
        : dimensions ? <Text style={styles.hint}>{hint}</Text> : null}
      {dimensions && target ? <ButtonRow>
        <Button label="Zoom out" variant="secondary" disabled={busy || zoom <= (target === 'detail' ? MIN_FRAME_ZOOM : 1)} onPress={() => change(1 / zoomStep, 0)} />
        <Button label="Zoom in" variant="secondary" disabled={busy || zoom >= MAX_FRAME_ZOOM} onPress={() => change(zoomStep, 0)} />
        <Button label="Rotate" accessibilityLabel="Rotate photo 90 degrees clockwise" variant="secondary" disabled={busy}
          onPress={() => change(1, 90)} />
      </ButtonRow> : null}
      {scrollFooter ? actions : null}
    </ScrollView>
    {scrollFooter ? null : actions}
  </View></Screen>;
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

export function CropPreview({ uri, dimensions, crop, width, label, circle = false, cornerRadius = radius.surface, frame }: {
  uri: string; dimensions: PhotoSize; crop: PhotoRect; width: number; label?: string; circle?: boolean; cornerRadius?: number;
  frame?: PhotoFrame;
}) {
  const height = crop.height * width / crop.width;
  return <View accessible={Boolean(label)} accessibilityRole={label ? 'image' : undefined} accessibilityLabel={label}
    style={{ width, height, backgroundColor: '#000', borderRadius: circle ? width / 2 : cornerRadius, overflow: 'hidden' }}>
    <PhotoLayer uri={uri} dimensions={dimensions} crop={crop} frame={frame} opening={{ x: 0, y: 0, width, height }} />
  </View>;
}

const useStyles = themedStyles(colors => ({
  layout: { flex: 1 },
  footer: { flexShrink: 0 },
  content: { gap: spacing.sm, paddingBottom: spacing.md },
  stage: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.surface, overflow: 'hidden', backgroundColor: '#000' },
  onStage: { ...typography.caption, color: colors.muted },
  hint: { ...typography.caption, color: colors.muted, textAlign: 'center' },
}));
