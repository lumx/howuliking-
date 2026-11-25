import { StyleSheet, useColorScheme } from 'react-native';

const lightColors = {
  ink: '#18212D',
  muted: '#526071',
  canvas: '#FAF9F6',
  paper: '#FFFFFF',
  line: '#DFDFDA',
  action: '#285BC7',
  actionSoft: '#E8EFFD',
  onAction: '#FFFFFF',
  brandGold: '#876500',
  goldSurface: '#FFE600',
  onGold: '#211D13',
  inset: '#EDECE7',
  yellow: '#8A6300',
  danger: '#A93342',
  dangerSoft: '#FAE9EC',
  starEmpty: '#68758A',
  scoreHigh: '#087367',
  scoreLow: '#A23D4A',
};

const darkColors: typeof lightColors = {
  ink: '#F3F5F9',
  muted: '#AEBACC',
  canvas: '#17191D',
  paper: '#23262C',
  line: '#343F50',
  action: '#A7C1FF',
  actionSoft: '#253958',
  onAction: '#15233E',
  brandGold: '#FFDF28',
  goldSurface: '#FFDF28',
  onGold: '#211D13',
  inset: '#292C32',
  yellow: '#F7D676',
  danger: '#FFADB6',
  dangerSoft: '#492C34',
  starEmpty: '#A3B0C3',
  scoreHigh: '#7ED7C5',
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

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;

export const radius = { control: 12, surface: 18 } as const;
export const roundPhotoAspectRatio = 1.8;

export const typography = {
  title: { fontSize: 30, lineHeight: 36, fontWeight: '700' as const, letterSpacing: -0.7 },
  heading: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const, letterSpacing: -0.2 },
  section: { fontSize: 19, lineHeight: 25, fontWeight: '700' as const, letterSpacing: -0.2 },
  item: { fontSize: 17, lineHeight: 23, fontWeight: '600' as const },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '400' as const },
  caption: { fontSize: 14, lineHeight: 19, fontWeight: '400' as const },
  button: { fontSize: 15, lineHeight: 20, fontWeight: '600' as const }
};
