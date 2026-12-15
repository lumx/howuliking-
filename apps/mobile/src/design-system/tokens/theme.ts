import { StyleSheet, useColorScheme } from 'react-native';
import { darkColors, lightColors } from './colors';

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
