import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureDetector, ScrollView, usePanGesture, usePinchGesture, useRotationGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionFooter, Button, ButtonRow, Header, Notice, Screen, useContentWidth, useFooterLayout } from '@/design-system/ui';
import { GalleryBack } from '@/design-system/art';
import { centeredPhotoFrame, frameRectangles, MAX_FRAME_ZOOM, photoSizeAfterRotation, transformPhotoFrame, type PhotoFrame } from '@/photo-framing';
import { mediaColors, radius, spacing, themedStyles, typography } from '@/design-system/tokens';
import { AvatarGuide, PhotoLayer, usePhotoSize } from './crop-preview';

const zoomStep = 1.25;
const hint = 'Drag to move. Pinch to resize. Twist with two fingers to rotate.';

export function AvatarEditor({ uri, initialFrame, onCancel, onApply }: {
  uri: string; initialFrame: PhotoFrame; onCancel: () => void; onApply: (frame: PhotoFrame) => void;
}) {
  const styles = useStyles();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { onLayout: measureStage, availableWidth: measuredStageWidth } = useContentWidth();
  const { scrollFooter, measureViewport, measureFooter } = useFooterLayout();
  const [frame, setFrame] = useState(initialFrame);
  const latestFrame = useRef(initialFrame);
  const redraw = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    if (redraw.current !== undefined) cancelAnimationFrame(redraw.current);
  }, []);
  const { dimensions, imageError } = usePhotoSize(uri);

  const stage = {
    width: Math.max(1, Math.min(measuredStageWidth, width - insets.left - insets.right - spacing.md * 2)),
    height: Math.min(height * 0.4, 340),
  };
  const oriented = useMemo(() => dimensions && photoSizeAfterRotation(dimensions, frame.rotation), [dimensions, frame.rotation]);
  const rectangles = useMemo(() => oriented && frameRectangles(oriented.width, oriented.height, frame), [oriented, frame]);
  const editorCrop = rectangles?.thumb;
  const diameter = Math.max(1, Math.min(stage.width, stage.height) - spacing.md * 2);
  const opening = useMemo(() => ({
    x: (stage.width - diameter) / 2, y: (stage.height - diameter) / 2, width: diameter, height: diameter,
  }), [diameter, stage.height, stage.width]);
  const editable = Boolean(oriented);
  const canPanX = rectangles && rectangles.detail.width - rectangles.thumb.width > 0.5;
  const canPanY = rectangles && rectangles.detail.height - rectangles.thumb.height > 0.5;
  const zoom = frame.thumbZoom ?? 1;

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
    if (!oriented) return;
    showFrame(transformPhotoFrame(latestFrame.current, 'thumb', oriented, factor, degrees, from, to), deferred);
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
        <ButtonRow>
          <Button label="Reset" accessibilityLabel="Reset framing" variant="secondary" disabled={!dimensions}
            onPress={() => showFrame(centeredPhotoFrame(frame.sourceRevision, frame.shape))} />
          <Button label="Use this photo" disabled={!dimensions}
            onPress={() => { showFrame(latestFrame.current); onApply(latestFrame.current); }} />
        </ButtonRow>
      </ActionFooter>
    </View>
  );
  return <Screen bottomActions accent="profile"><View style={styles.layout} onLayout={measureViewport}>
    <ScrollView requireToFail={gestures} contentContainerStyle={styles.content}>
      <GalleryBack label="Cancel framing" onPress={onCancel} />
      <Header title="Frame your profile photo" />
      {imageError ? <Notice message="Couldn’t open this photo. Choose a different photo."
        action={{ label: 'Back to photos', onPress: onCancel }} /> :
        <GestureDetector gesture={gestures} touchAction={editable ? 'none' : 'auto'}>
          <View onLayout={measureStage} style={[styles.stage, { height: stage.height }]} accessible={editable} accessibilityRole="image"
            accessibilityLabel="Profile photo preview"
            accessibilityHint={hint}
            accessibilityActions={[
              ...(canPanX ? [{ name: 'left', label: `Move photo left` }, { name: 'right', label: `Move photo right` }] : []),
              ...(canPanY ? [{ name: 'up', label: `Move photo up` }, { name: 'down', label: `Move photo down` }] : []),
              ...(editable && zoom < MAX_FRAME_ZOOM ? [{ name: 'zoomIn', label: 'Zoom in' }] : []),
              ...(editable && zoom > 1 ? [{ name: 'zoomOut', label: 'Zoom out' }] : []),
              ...(editable ? [{ name: 'rotate', label: 'Rotate clockwise' }] : []),
            ]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              if (!editable) return;
              const x = actionName === 'left' ? -opening.width / 8 : actionName === 'right' ? opening.width / 8 : 0;
              const y = actionName === 'up' ? -opening.height / 8 : actionName === 'down' ? opening.height / 8 : 0;
              const factor = actionName === 'zoomIn' ? zoomStep : actionName === 'zoomOut' ? 1 / zoomStep : 1;
              const rotation = actionName === 'rotate' ? 90 : 0;
              if (x || y) pan(x, y);
              else change(factor, rotation);
            }}>
            {dimensions && editorCrop ?
              <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <PhotoLayer uri={uri} dimensions={dimensions} frame={frame} crop={editorCrop} opening={opening} />
                <AvatarGuide stage={stage} opening={opening} />
              </View> : <Text style={styles.onStage}>Opening photo…</Text>}
          </View>
        </GestureDetector>}
      {dimensions ? <Text style={styles.hint}>{hint}</Text> : null}
      {scrollFooter ? actions : null}
    </ScrollView>
    {scrollFooter ? null : actions}
  </View></Screen>;
}

const useStyles = themedStyles(colors => ({
  layout: { flex: 1 },
  footer: { flexShrink: 0 },
  content: { gap: spacing.sm, paddingBottom: spacing.md },
  stage: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.surface, overflow: 'hidden', backgroundColor: mediaColors.canvas },
  onStage: { ...typography.caption, color: colors.muted },
  hint: { ...typography.caption, color: colors.muted, textAlign: 'center' },
}));
