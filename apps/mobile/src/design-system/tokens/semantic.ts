/**
 * Fixed artwork and media colours that are shared across feature surfaces.
 *
 * These colours intentionally do not follow the light/dark theme: they are
 * part of the illustration, avatar, and photo-preview treatments themselves.
 */
export const avatarColors = {
  surface: '#D7BDF7',
  line: '#262333',
  ink: '#211D31',
} as const;

export const profileCardColors = {
  shadow: '#262333',
  line: '#252430',
  avatarSurface: '#FCB6D1',
  avatarLine: '#262333',
  avatarInk: '#211D31',
  editInk: '#1E2457',
} as const;

export const templateColors = {
  line: '#242332',
  posterInk: '#211E28',
} as const;

export const stickerColors = {
  line: '#FFFBEF',
} as const;

export const mediaColors = {
  canvas: '#000000',
  viewerControl: 'rgba(0,0,0,0.68)',
  overlay: '#17171CE0',
  overlayTrack: '#FFFFFF59',
  overlayFill: '#FFFFFF',
} as const;

export const overlayColors = {
  dialog: 'rgba(0, 0, 0, 0.55)',
  sheet: 'rgba(0, 0, 0, 0.5)',
} as const;
