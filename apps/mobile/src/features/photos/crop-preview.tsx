import { memo, useEffect, useMemo, useState } from 'react';
import { Image, View } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import Svg, { Path } from 'react-native-svg';
import { mediaColors, radius } from '@/design-system/tokens';
import { photoPlacement, type PhotoFrame, type PhotoRect, type PhotoSize } from '@/photo-framing';
import type { PhotoOverlay } from '@/photo-overlays';
import type { PhotoStroke } from '@/photo-ink';
import { photoOverlayPicture, prepareOverlayArtwork } from '@/render-photo-overlays';

const noOverlays: readonly PhotoOverlay[] = [];

function OverlayPreview({ artworkLayers, layers, detail, crop, opening, selected, frame, dimensions, stroke }: {
  artworkLayers?: readonly PhotoOverlay[]; layers: readonly PhotoOverlay[]; detail: PhotoRect; crop: PhotoRect; opening: PhotoRect; selected?: string;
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
  const prepared = useMemo(() => artworkLayers && prepareOverlayArtwork(artworkLayers, detail), [artworkLayers, detail]);
  const captions = useMemo(() => layers.length ? photoOverlayPicture(layers, detail, crop, { width, height }, selected, undefined, prepared) : undefined,
    [crop, detail, height, layers, prepared, selected, width]);
  // The pictures change independently. A moving caption must not release
  // static ink or the paragraph artwork shared by subsequent frames.
  useEffect(() => () => captions?.dispose(), [captions]);
  useEffect(() => () => liveInk?.dispose(), [liveInk]);
  useEffect(() => () => inkPicture?.dispose(), [inkPicture]);
  useEffect(() => () => prepared?.dispose(), [prepared]);
  const canvas = useMemo(() => ({ position: 'absolute' as const, left: x, top: y, width, height }), [x, y, width, height]);
  return <Canvas style={canvas}>
    {inkPicture && <Picture picture={inkPicture} />}
    {liveInk && <Picture picture={liveInk} />}
    {captions && <Picture picture={captions} />}
  </Canvas>;
}

export function AvatarGuide({ stage, opening }: { stage: PhotoSize; opening: PhotoRect }) {
  const { x, y, width } = opening;
  const r = width / 2;
  const outline = `M${x} ${y + r} a${r} ${r} 0 1 0 ${width} 0 a${r} ${r} 0 1 0 ${-width} 0 Z`;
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

export const PhotoLayer = memo(function PhotoLayer({ uri, dimensions, crop, opening, frame = {} }: {
  uri: string; dimensions: PhotoSize; crop: PhotoRect; opening: PhotoRect; frame?: Pick<PhotoFrame, 'rotation' | 'tilt'>;
}) {
  const { centerX, centerY, drawWidth, drawHeight, degrees } = photoPlacement(dimensions, frame, crop, opening);
  const placement = {
    position: 'absolute' as const, width: drawWidth, height: drawHeight,
    left: opening.x + centerX - drawWidth / 2, top: opening.y + centerY - drawHeight / 2,
    transform: [{ rotate: `${degrees}deg` }],
  };
  return <Image accessible={false} source={{ uri }} resizeMode="stretch" style={placement} />;
});

export const CropPreview = memo(function CropPreview({ uri, dimensions, crop, width, label, circle = false, cornerRadius = radius.surface, frame, overlays, artworkLayers, detail = crop, selected, stroke }: {
  uri: string; dimensions: PhotoSize; crop: PhotoRect; width: number; label?: string; circle?: boolean; cornerRadius?: number;
  frame?: PhotoFrame; artworkLayers?: readonly PhotoOverlay[]; overlays?: readonly PhotoOverlay[]; detail?: PhotoRect; selected?: string; stroke?: PhotoStroke;
}) {
  const height = crop.height * width / crop.width;
  const opening = useMemo(() => ({ x: 0, y: 0, width, height }), [width, height]);
  const previewStyle = useMemo(() => ({
    width, height, backgroundColor: mediaColors.canvas, borderRadius: circle ? width / 2 : cornerRadius, overflow: 'hidden' as const,
  }), [width, height, circle, cornerRadius]);
  return <View accessible={Boolean(label)} accessibilityRole={label ? 'image' : undefined} accessibilityLabel={label} style={previewStyle}>
    <PhotoLayer uri={uri} dimensions={dimensions} crop={crop} frame={frame} opening={opening} />
    {(Boolean(overlays?.length || frame?.ink?.length) || stroke) && <OverlayPreview artworkLayers={artworkLayers} layers={overlays ?? noOverlays} detail={detail}
      crop={crop} opening={opening} frame={frame} dimensions={dimensions} selected={selected} stroke={stroke} />}
  </View>;
});
