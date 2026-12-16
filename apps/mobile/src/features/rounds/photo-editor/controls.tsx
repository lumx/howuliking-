import type { ComponentRef, Ref } from 'react';
import { Pressable, Text, type TextInput, View } from 'react-native';
import { IconButton, Input, Segments, useSelectionColors } from '@/design-system/ui';
import { inkColors, inkTools, type InkColor, type InkTool } from '@/photo-ink';
import { maxOverlayText, photoTextColors, type PhotoOverlay, type PhotoTextAppearance } from '@/photo-overlays';
import { useStyles } from './styles';

const drawingTools = (Object.keys(inkTools) as InkTool[]).map(key => ({ key, label: inkTools[key] }));
export const penWidths = { thin: 3, medium: 6, thick: 11 } as const;
const widthOptions = [{ key: 'thin', label: 'Thin' }, { key: 'medium', label: 'Medium' }, { key: 'thick', label: 'Thick' }] as const;
const typeOptions = [{ key: 'shadow', label: 'Plain' }, { key: 'label', label: 'Label' }, { key: 'serif', label: 'Serif' }] as const;
const textPalette = {
  cream: { name: 'White', color: photoTextColors.cream },
  gold: { name: 'Yellow', color: photoTextColors.gold },
  rose: { name: 'Pink', color: photoTextColors.rose },
  blue: { name: 'Blue', color: photoTextColors.blue },
  black: { name: 'Black', color: photoTextColors.black },
};
const inkPalette = {
  white: { name: 'White', color: inkColors.white },
  yellow: { name: 'Yellow', color: inkColors.yellow },
  coral: { name: 'Coral', color: inkColors.coral },
  blue: { name: 'Blue', color: inkColors.blue },
  black: { name: 'Black', color: inkColors.black },
};
const textLooks = [...typeOptions, { key: 'italic', label: 'Italic' }] as const;

function Palette<Key extends string>({ colors, value, onChange, disabled }: {
  colors: Record<Key, { name: string; color: string }>; value: Key; onChange: (value: Key) => void; disabled?: boolean;
}) {
  const styles = useStyles();
  const selection = useSelectionColors();
  return <View style={styles.palette}>
    {(Object.keys(colors) as Key[]).map(key => <Pressable key={key} accessibilityRole="radio"
      accessibilityLabel={colors[key].name} accessibilityState={{ checked: key === value, disabled }}
      disabled={disabled} onPress={() => onChange(key)} style={styles.swatchTouch}>
      <View style={[styles.swatchRing, key === value && { borderColor: selection.ink, backgroundColor: selection.fill }]}>
        <View style={[styles.swatch, { backgroundColor: colors[key].color }]} />
      </View>
    </Pressable>)}
  </View>;
}

export function CaptionControls({ text, captionRef, focusText, ready, changeText, finishTool, removeLayer }: {
  text: Extract<PhotoOverlay, { kind: 'text' }>; captionRef?: Ref<ComponentRef<typeof TextInput>>;
  focusText: boolean; ready: boolean; changeText: (change: PhotoTextAppearance & { text?: string }) => void;
  finishTool: () => void; removeLayer: (id: string) => void;
}) {
  const styles = useStyles();
  return <View style={styles.panel}>
    <Input ref={captionRef} key={text.id} accessibilityLabel="Text on photo" placeholder="Write on your photo" value={text.text}
      autoFocus={focusText} maxLength={maxOverlayText} editable={ready}
      onChangeText={value => changeText({ text: value })} returnKeyType="done"
      onSubmitEditing={finishTool} />
    <Segments options={text.look === 'italic' ? textLooks : typeOptions} value={text.look ?? 'label'}
      onChange={look => changeText({ look })} disabled={!ready} minOptionWidth={68} />
    <View style={styles.heading}>
      <Palette colors={textPalette} value={text.color ?? 'cream'} onChange={next => changeText({ color: next })} disabled={!ready} />
      {!!text.text.trim() && <IconButton label="Remove text" icon="trash-outline" disabled={!ready} onPress={() => removeLayer(text.id)} />}
    </View>
  </View>;
}

export function DrawingControls({ tool, setTool, color, setColor, weight, setWeight, ready, atDrawingLimit }: {
  tool: InkTool; setTool: (value: InkTool) => void; color: InkColor; setColor: (value: InkColor) => void;
  weight: keyof typeof penWidths; setWeight: (value: keyof typeof penWidths) => void;
  ready: boolean; atDrawingLimit: boolean;
}) {
  const styles = useStyles();
  return <View style={styles.panel}>
    <Segments options={drawingTools} value={tool} onChange={setTool} disabled={!ready} minOptionWidth={78} />
    <Palette colors={inkPalette} value={color} onChange={setColor} disabled={!ready} />
    <Segments options={widthOptions} value={weight} onChange={setWeight} disabled={!ready} minOptionWidth={74} />
    {atDrawingLimit && <Text style={styles.hint}>Undo a stroke to make room for more drawing.</Text>}
  </View>;
}
