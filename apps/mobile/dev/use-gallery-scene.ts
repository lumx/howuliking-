import { AppState } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';
import { type Scene, sceneNames } from './screen-examples';

type Preview = { scene: Scene | null; request?: string };

export function parsePreview(request: string): Preview | undefined {
  const match = /^([a-f0-9]{16}):([a-z-]+)$/.exec(request);
  if (!match) return;
  if (match[2] === 'component-gallery') return { scene: null, request };
  const scene = sceneNames.find(key => key === match[2]);
  if (scene) return { scene, request };
}

// Only mounted inside the local development gallery. No app routes or account data.
export function useGalleryScene() {
  const [preview, setPreview] = useState<Preview>({ scene: null });
  useEffect(() => {
    const file = new File(Paths.cache, 'gallery-preview.txt');
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      try {
        if (!file.exists) return;
        const next = parsePreview(file.textSync());
        if (!next) return;
        // Acknowledge only after the requested scene has committed.
        if (next.request === preview.request) file.write('ready:' + next.request);
        else setPreview(next);
      } catch {
        // Retry on the next poll if the capture process still needs this scene.
      }
    }, 200);
    return () => clearInterval(timer);
  }, [preview.request]);
  return { ...preview, open: (scene: Scene | null) => setPreview({ scene }) };
}
