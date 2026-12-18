import { Pressable, View } from 'react-native';
import { GalleryIcon, useSelectionColors } from '@/design-system/ui';
import { inkColors, inkTools, type InkTool } from '@/photo-ink';
import { photoTextColors } from '@/photo-overlays';
import { useStyles } from './styles';

export const drawingTools = (Object.keys(inkTools) as InkTool[]).map(key => ({ key, label: inkTools[key] }));
export const penWidths = { thin: 3, medium: 6, thick: 11 } as const;
export const widthOptions = [{ key: 'thin', label: 'Thin' }, { key: 'medium', label: 'Medium' }, { key: 'thick', label: 'Thick' }] as const;
export const typeOptions = [{ key: 'shadow', label: 'Plain' }, { key: 'label', label: 'Label' }, { key: 'serif', label: 'Serif' }] as const;
export const textPalette = {
  cream: { name: 'White', color: photoTextColors.cream },
  gold: { name: 'Yellow', color: photoTextColors.gold },
  rose: { name: 'Pink', color: photoTextColors.rose },
  blue: { name: 'Blue', color: photoTextColors.blue },
  black: { name: 'Black', color: photoTextColors.black },
};
export const inkPalette = {
  white: { name: 'White', color: inkColors.white },
  yellow: { name: 'Yellow', color: inkColors.yellow },
  coral: { name: 'Coral', color: inkColors.coral },
  blue: { name: 'Blue', color: inkColors.blue },
  black: { name: 'Black', color: inkColors.black },
};
export const textLooks = [...typeOptions, { key: 'italic', label: 'Italic' }] as const;

export function Palette<Key extends string>({ colors, value, onChange, disabled }: {
  colors: Record<Key, { name: string; color: string }>; value: Key; onChange: (value: Key) => void; disabled?: boolean;
}) {
  const styles = useStyles();
  const selection = useSelectionColors();
  return <View style={styles.colorRow}>
    {(Object.keys(colors) as Key[]).map(key => <Pressable key={key} accessibilityRole="radio"
      accessibilityLabel={colors[key].name} accessibilityState={{ checked: key === value, disabled }}
      disabled={disabled} onPress={() => onChange(key)} style={styles.swatchTouch}>
      <View style={[styles.swatchRing, key === value && { borderColor: selection.ink, backgroundColor: selection.fill }]}>
        <View style={[styles.swatch, { backgroundColor: colors[key].color }]}>
          {key === value && <GalleryIcon name="checkmark" size={18} color={key === 'black' ? inkColors.white : inkColors.black} />}
        </View>
      </View>
    </Pressable>)}
  </View>;
}
