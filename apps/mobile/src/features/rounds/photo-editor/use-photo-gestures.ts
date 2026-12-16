import { type RefObject, useEffect, useRef, useState } from 'react';
import { useExclusiveGestures, usePanGesture, usePinchGesture, useRotationGesture,
  useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import { extendPhotoStroke, photoInkPoint, type InkColor, type InkTool, type PhotoStroke } from '@/photo-ink';
import { photoPlacement, transformPhotoFrame, type PhotoFrame, type PhotoSize, type frameRectangles } from '@/photo-framing';
import { adjustPhotoOverlay, type PhotoOverlay } from '@/photo-overlays';
import { photoOverlayAt } from '@/render-photo-overlays';

export type Edits = { frame: PhotoFrame; layers: PhotoOverlay[] };
type Point = { x: number; y: number };
type Transform = 'drag' | 'pinch' | 'twist';

type GestureOptions = {
  current: RefObject<Edits>;
  textBefore: RefObject<Edits | undefined>;
  ready: boolean;
  hasLayers: boolean;
  mode?: 'draw' | 'text';
  dimensions?: PhotoSize;
  oriented?: PhotoSize;
  crops?: ReturnType<typeof frameRectangles>;
  openingWidth: number;
  openingHeight: number;
  atDrawingLimit: boolean;
  tool: InkTool;
  color: InkColor;
  penWidth: number;
  selected?: string;
  setSelected: (id?: string) => void;
  setEdits: (edits: Edits) => void;
  previewLayers: (layers?: PhotoOverlay[]) => void;
  onInteracting: (interacting: boolean) => void;
  editLayer: (layer?: PhotoOverlay) => void;
  record: (before: Edits, next: Edits) => void;
  publish: (edits: Edits) => void;
};

export function usePhotoGestures({
  current, textBefore, ready, hasLayers, mode, dimensions, oriented, crops, openingWidth, openingHeight,
  atDrawingLimit, tool, color, penWidth, selected, setSelected, setEdits, previewLayers, onInteracting, editLayer, record, publish,
}: GestureOptions) {
  const [previewStroke, setPreviewStroke] = useState<PhotoStroke>();
  const inkPlacement = useRef<ReturnType<typeof photoPlacement>>(undefined);
  const ink = useRef<PhotoStroke>(undefined);
  const gestureBefore = useRef<Edits>(undefined);
  const gestureTarget = useRef<string>(undefined);
  const active = useRef(new Set<Transform>());
  const touchStart = useRef<Point>(undefined);
  const redraw = useRef<number>(undefined);
  const onInteractingRef = useRef(onInteracting);
  onInteractingRef.current = onInteracting;
  useEffect(() => () => {
    if (redraw.current !== undefined) cancelAnimationFrame(redraw.current);
    if (active.current.size) onInteractingRef.current(false);
  }, []);

  function queueRedraw() {
    redraw.current ??= requestAnimationFrame(() => {
      redraw.current = undefined;
      if (gestureTarget.current) return previewLayers(current.current.layers);
      setEdits(current.current);
      setPreviewStroke(ink.current);
    });
  }

  function mapPoint({ x, y }: Point) {
    return { x: x / openingWidth, y: y / openingHeight };
  }

  function hit(point: Point) {
    if (crops) return photoOverlayAt(current.current.layers, crops.detail, mapPoint(point), 8 * crops.detail.width / openingWidth);
  }

  function begin(kind: Transform, at: Point) {
    if (!ready || (mode === 'draw' && (!dimensions || !crops || atDrawingLimit))) return;
    if (!active.current.size) {
      onInteracting(true);
      gestureBefore.current = current.current;
      if (mode === 'draw' && dimensions && crops) {
        const placement = photoPlacement(dimensions, current.current.frame, crops.detail, { width: openingWidth, height: openingHeight });
        inkPlacement.current = placement;
        const width = penWidth * (tool === 'highlighter' ? 3 : 1) / Math.max(placement.drawWidth, placement.drawHeight);
        ink.current = { tool, color, width, points: [photoInkPoint(at, placement)] };
        queueRedraw();
      } else {
        const layer = hit(at);
        gestureTarget.current = layer?.id;
        setSelected(layer?.id);
      }
    }
    active.current.add(kind);
  }

  function end(kind: Transform, point?: Point) {
    if (!active.current.delete(kind) || active.current.size) return;
    onInteracting(false);
    if (ink.current) {
      if (point) drawPoint(point);
      const next = current.current;
      current.current = { ...next, frame: { ...next.frame, ink: [...(next.frame.ink ?? []), ink.current] } };
      ink.current = undefined;
      inkPlacement.current = undefined;
      setPreviewStroke(undefined);
    }
    // Publishing the last transform or stroke replaces the queued preview.
    if (redraw.current !== undefined) {
      cancelAnimationFrame(redraw.current);
      redraw.current = undefined;
    }
    const before = gestureBefore.current;
    gestureBefore.current = undefined;
    if (gestureTarget.current) previewLayers();
    gestureTarget.current = undefined;
    if (before && before !== current.current) {
      if (!textBefore.current) record(before, current.current);
      publish(current.current);
    }
  }

  function drawPoint(at: Point) {
    const placement = inkPlacement.current;
    if (!ink.current || !placement) return;
    const next = extendPhotoStroke(ink.current, photoInkPoint(at, placement));
    if (next === ink.current) return;
    ink.current = next;
    queueRedraw();
  }

  function transform(factor: number, degrees: number, from?: Point, to?: Point, explicitTarget?: string) {
    if (!ready || !oriented) return;
    const old = current.current;
    const target = explicitTarget ?? gestureTarget.current;
    if (target) {
      const dx = from && to ? to.x - from.x : 0;
      const dy = from && to ? to.y - from.y : 0;
      current.current = { ...old, layers: old.layers.map(layer =>
        layer.id === target ? adjustPhotoOverlay(layer, dx, dy, factor, degrees) : layer) };
    } else {
      current.current = { ...old, frame: transformPhotoFrame(old.frame, 'detail', oriented, factor, degrees, from, to) };
    }
    if (active.current.size) queueRedraw();
  }

  const drag = usePanGesture({
    enabled: ready && (mode !== 'draw' || !atDrawingLimit), minDistance: mode === 'draw' ? 0 : 2,
    maxPointers: mode === 'draw' ? 1 : undefined, averageTouches: true, disableReanimated: true,
    onBegin: ({ x, y }) => { touchStart.current = { x, y }; },
    onActivate: (event) => {
      begin('drag', touchStart.current ?? event);
      if (mode === 'draw') drawPoint(event);
    },
    onUpdate: event => {
      if (!active.current.has('drag')) return;
      if (mode === 'draw') drawPoint(event);
      else {
        const from = mapPoint({ x: event.x - event.changeX, y: event.y - event.changeY });
        transform(1, 0, from, mapPoint(event));
      }
    },
    onFinalize: event => end('drag', event.canceled ? undefined : event),
  });
  const pinch = usePinchGesture({
    enabled: ready && mode !== 'draw', disableReanimated: true,
    onActivate: event => begin('pinch', touchStart.current ?? { x: event.focalX, y: event.focalY }),
    onUpdate: event => {
      if (active.current.has('pinch')) transform(event.scaleChange, 0, mapPoint({ x: event.focalX, y: event.focalY }));
    },
    onFinalize: () => end('pinch'),
  });
  const twist = useRotationGesture({
    enabled: ready && mode !== 'draw', disableReanimated: true,
    onActivate: event => begin('twist', touchStart.current ?? { x: event.anchorX, y: event.anchorY }),
    onUpdate: event => {
      if (active.current.has('twist')) transform(1, event.rotationChange * 180 / Math.PI, mapPoint({ x: event.anchorX, y: event.anchorY }));
    },
    onFinalize: () => end('twist'),
  });
  const tap = useTapGesture({
    enabled: ready && mode !== 'draw' && hasLayers, disableReanimated: true, maxDistance: 8,
    onActivate: event => editLayer(hit(event)),
  });
  const simultaneous = useSimultaneousGestures(drag, pinch, twist);
  const gestures = useExclusiveGestures(simultaneous, tap);
  function adjustFromAccessibility(action: string) {
    const before = current.current;
    const x = action === 'left' ? -0.08 : action === 'right' ? 0.08 : 0;
    const y = action === 'up' ? -0.08 : action === 'down' ? 0.08 : 0;
    transform(action === 'larger' ? 1.15 : action === 'smaller' ? 1 / 1.15 : 1, action === 'rotate' ? 15 : 0,
      { x: 0.5, y: 0.5 }, { x: 0.5 + x, y: 0.5 + y }, selected);
    if (!textBefore.current) record(before, current.current);
    publish(current.current);
  }

  return { gestures, active, previewStroke, adjustFromAccessibility };
}
