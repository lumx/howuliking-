import { StyleSheet, useColorScheme } from 'react-native';

const lightColors = {
  ink: '#211D19',
  muted: '#685F57',
  canvas: '#F8F6F2',
  paper: '#FFFFFF',
  line: '#E4DDD4',
  coral: '#A53E31',
  coralSoft: '#F8EAE5',
  yellow: '#91600B',
  green: '#356348',
  greenSoft: '#E4F0E8',
  danger: '#A93342',
  dangerSoft: '#FAE9EC',
  starEmpty: '#867A6E',
};

const darkColors: typeof lightColors = {
  ink: '#F7F1EA',
  muted: '#BCB0A4',
  canvas: '#181614',
  paper: '#24211E',
  line: '#443B34',
  coral: '#FF9B87',
  coralSoft: '#492B25',
  yellow: '#F2C469',
  green: '#A6D4B7',
  greenSoft: '#283F32',
  danger: '#FFADB6',
  dangerSoft: '#492C34',
  starEmpty: '#9E8F81',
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

export const spacing = { xs: 6, sm: 10, md: 16, lg: 24, xl: 32 } as const;

export const typography = {
  title: { fontSize: 30, lineHeight: 36, fontWeight: '800' as const, letterSpacing: -0.6 },
  heading: { fontSize: 22, lineHeight: 28, fontWeight: '800' as const, letterSpacing: -0.3 },
  body: { fontSize: 16, lineHeight: 23, fontWeight: '500' as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '600' as const },
  button: { fontSize: 15, lineHeight: 20, fontWeight: '800' as const }
};
