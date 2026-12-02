import { StyleSheet, useColorScheme } from 'react-native';

const lightColors = {
  ink: '#191922',
  muted: '#565560',
  canvas: '#FAF9F3',
  paper: '#FFFEF9',
  line: '#CBC9C2',
  action: '#2D47C9',
  actionSoft: '#E8EFFD',
  onAction: '#FFFFFF',
  brandGold: '#876500',
  goldSurface: '#FFE600',
  onGold: '#211D13',
  inset: '#EDECE6',
  rose: '#FFC1D3',
  lavender: '#D8C5F9',
  mint: '#AFE6CC',
  sky: '#BCDBFF',
  yellow: '#8A6300',
  fieldError: '#963346',
  danger: '#A93342',
  dangerSoft: '#FAE9EC',
  starEmpty: '#68758A',
  scoreHigh: '#087263',
  scoreLow: '#A23D4A',
};

const darkColors: typeof lightColors = {
  ink: '#FBF9EE',
  muted: '#C3C2CA',
  canvas: '#1C1C24',
  paper: '#282832',
  line: '#51505B',
  action: '#BBC4FF',
  actionSoft: '#253958',
  onAction: '#171D44',
  brandGold: '#FFDF28',
  goldSurface: '#FFDF28',
  onGold: '#211D13',
  inset: '#30303A',
  rose: '#FFC1D3',
  lavender: '#C1ABE9',
  mint: '#9FDCC4',
  sky: '#A8CFF6',
  yellow: '#F7D676',
  fieldError: '#FFB2BC',
  danger: '#FFADB6',
  dangerSoft: '#492C34',
  starEmpty: '#A3B0C3',
  scoreHigh: '#84D8BF',
  scoreLow: '#F3A7AF',
};

export function useColors() {
  return useColorScheme() === 'dark' ? darkColors : lightColors;
}

export function themedStyles<T extends Parameters<typeof StyleSheet.create>[0]>(factory: (colors: typeof lightColors) => T) {
  const light = StyleSheet.create(factory(lightColors));
  const dark = StyleSheet.create(factory(darkColors));
  return function useStyles() {
    return useColorScheme() === 'dark' ? dark : light;
  };
}

// Printed banners use dark ink on the same coloured paper in both appearances.
export const bannerInk = '#211B2B';
export const bannerFills = {
  newRound: { main: '#FF8774', detail: '#FFDDD4' },
  profile: { main: '#D491FA', detail: '#F1DDFB' },
  rose: { main: '#FF8EB6', detail: '#FFD6E5' },
  lavender: { main: '#B398F2', detail: '#E4D9FA' },
  mint: { main: '#73D7AF', detail: '#CCEFDF' },
  sky: { main: '#84BBF6', detail: '#D5E9FF' },
  yellow: { main: '#FFDA31', detail: '#FFF0AE' },
} as const;

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;

export const listRowInsets = { paddingHorizontal: spacing.sm } as const;

export const radius = { control: 10, surface: 12 } as const;
export const roundPhotoAspectRatio = 1.8;

export const typography = {
  title: { fontSize: 40, lineHeight: 44, fontWeight: '900' as const, letterSpacing: -2.5 },
  heading: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const, letterSpacing: -0.2 },
  section: { fontSize: 19, lineHeight: 25, fontWeight: '700' as const, letterSpacing: -0.2 },
  item: { fontSize: 16, lineHeight: 22, fontWeight: '700' as const, letterSpacing: -0.35 },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '400' as const },
  caption: { fontSize: 14, lineHeight: 19, fontWeight: '400' as const },
  button: { fontSize: 15, lineHeight: 20, fontWeight: '700' as const }
};
