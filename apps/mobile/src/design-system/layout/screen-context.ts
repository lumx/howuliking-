import { createContext, useContext } from 'react';
import { bannerInk, useColors } from '../tokens';

export const ScreenAccent = createContext<string | undefined>(undefined);

export const ScreenInModal = createContext(false);

export function useSelectionColors() {
  const accent = useContext(ScreenAccent);
  const colors = useColors();
  return accent ? { fill: accent, ink: bannerInk } : { fill: colors.actionSoft, ink: colors.action };
}
