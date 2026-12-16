import { useMemo, useState } from 'react';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureDetector, ScrollView, usePanGesture, usePinchGesture, useRotationGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionFooter, Button, ButtonRow, Header, Notice, Screen, useContentWidth, useFooterLayout } from '@/design-system/ui';
import { GalleryBack } from '@/design-system/art';
import { centeredPhotoFrame, frameRectangles, MAX_FRAME_ZOOM, photoPlacement, photoSizeAfterRotation, transformPhotoFrame, type PhotoFrame } from '@/photo-framing';
import { mediaColors, radius, spacing, themedStyles, typography } from '@/design-system/tokens';
import { AvatarGuide, usePhotoSize } from './crop-preview';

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
  const live = useSharedValue(initialFrame);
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

  // The UI thread owns continuous motion. Buttons and export read the latest
  // frame synchronously, including a tap immediately after the final delta.
  const placement = useAnimatedStyle(() => {
    if (!dimensions || !oriented) return {};
    const current = live.get();
    const crop = frameRectangles(oriented.width, oriented.height, current).thumb;
    const { centerX, centerY, drawWidth, drawHeight, degrees } = photoPlacement(dimensions, current, crop, opening);
    return {
      width: drawWidth, height: drawHeight, left: opening.x + centerX - drawWidth / 2,
      top: opening.y + centerY - drawHeight / 2, transform: [{ rotate: `${degrees}deg` }],
    };
  });
  function showFrame(next: PhotoFrame) {
    live.set(next);
    setFrame(next);
  }
  function commit() {
    setFrame(live.get());
  }
  function finish() {
    'worklet';
    scheduleOnRN(commit);
  }
  function anchor(x: number, y: number) {
    'worklet';
    return { x: (x - opening.x) / opening.width, y: (y - opening.y) / opening.height };
  }
  const drag = usePanGesture({
    enabled: editable, minDistance: 1, averageTouches: true, onFinalize: finish,
    onUpdate: event => {
      'worklet';
      if (oriented) live.set(transformPhotoFrame(live.get(), 'thumb', oriented, 1, 0, undefined,
        { x: 0.5 + event.changeX / opening.width, y: 0.5 + event.changeY / opening.height }));
    },
  });
  const pinch = usePinchGesture({
    enabled: editable, onFinalize: finish,
    onUpdate: event => {
      'worklet';
      if (oriented) live.set(transformPhotoFrame(live.get(), 'thumb', oriented, event.scaleChange, 0,
        anchor(event.focalX, event.focalY)));
    },
  });
  const twist = useRotationGesture({
    enabled: editable, onFinalize: finish,
    onUpdate: event => {
      'worklet';
      if (oriented) live.set(transformPhotoFrame(live.get(), 'thumb', oriented, 1, event.rotationChange * 180 / Math.PI,
        anchor(event.anchorX, event.anchorY)));
    },
  });
  const gestures = useSimultaneousGestures(drag, pinch, twist);

  const actions = (
    <View onLayout={measureFooter} style={styles.footer}>
      <ActionFooter>
        <ButtonRow>
          <Button label="Reset" accessibilityLabel="Reset framing" variant="secondary" disabled={!dimensions}
            onPress={() => showFrame(centeredPhotoFrame(frame.sourceRevision, frame.shape))} />
          <Button label="Use this photo" disabled={!dimensions}
            onPress={() => onApply(live.get())} />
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
              if (!oriented) return;
              const x = actionName === 'left' ? -opening.width / 8 : actionName === 'right' ? opening.width / 8 : 0;
              const y = actionName === 'up' ? -opening.height / 8 : actionName === 'down' ? opening.height / 8 : 0;
              const factor = actionName === 'zoomIn' ? zoomStep : actionName === 'zoomOut' ? 1 / zoomStep : 1;
              const rotation = actionName === 'rotate' ? 90 : 0;
              showFrame(transformPhotoFrame(live.get(), 'thumb', oriented, factor, rotation, undefined,
                { x: 0.5 + x / opening.width, y: 0.5 + y / opening.height }));
            }}>
            {dimensions && editorCrop ?
              <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Animated.Image accessible={false} source={{ uri }} resizeMode="stretch" style={[styles.photo, placement]} />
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
  photo: { position: 'absolute' },
  layout: { flex: 1 },
  footer: { flexShrink: 0 },
  content: { gap: spacing.sm, paddingBottom: spacing.md },
  stage: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.surface, overflow: 'hidden', backgroundColor: mediaColors.canvas },
  onStage: { ...typography.caption, color: colors.muted },
  hint: { ...typography.caption, color: colors.muted, textAlign: 'center' },
}));
