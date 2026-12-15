import { useEffect, useMemo, useState } from 'react';
import { Image, View } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import Svg, { Path } from 'react-native-svg';
import { mediaColors, radius } from '@/design-system/tokens';
import { photoPlacement, type PhotoFrame, type PhotoRect, type PhotoSize } from '@/photo-framing';
import type { PhotoOverlay } from '@/photo-overlays';
import type { PhotoStroke } from '@/photo-ink';
import { photoOverlayPicture } from '@/render-photo-overlays';

const noOverlays: readonly PhotoOverlay[] = [];

export function OverlayPreview({ layers, detail, crop, opening, selected, frame, dimensions, stroke }: {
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

export function CropOverlay({ stage, opening, circle }: { stage: PhotoSize; opening: PhotoRect; circle: boolean }) {
  const { x, y, width, height } = opening;
  const r = width / 2;
  const outline = circle
    ? `M${x} ${y + r} a${r} ${r} 0 1 0 ${width} 0 a${r} ${r} 0 1 0 ${-width} 0 Z`
    : `M${x} ${y} h${width} v${height} h${-width} Z`;
  return <Svg width={stage.width} height={stage.height}>
    <Path d={`M0 0 H${stage.width} V${stage.height} H0 Z ${outline}`} fill={mediaColors.canvas} fillOpacity={0.58} fillRule="evenodd" />
    <Path d={outline} fill="none" stroke={mediaColors.overlayFill} strokeWidth={1.5} />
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

export function PhotoLayer({ uri, dimensions, crop, opening, frame = {} }: {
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
    style={{ width, height, backgroundColor: mediaColors.canvas, borderRadius: circle ? width / 2 : cornerRadius, overflow: 'hidden' }}>
    <PhotoLayer uri={uri} dimensions={dimensions} crop={crop} frame={frame} opening={opening} />
    {(Boolean(overlays?.length || frame?.ink?.length) || stroke) && <OverlayPreview layers={overlays ?? noOverlays} detail={detail}
      crop={crop} opening={opening} frame={frame} dimensions={dimensions} selected={selected} stroke={stroke} />}
  </View>;
}
