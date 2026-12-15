import { Text, View, type TextInputProps } from 'react-native';
import { GalleryIcon } from '../icons/gallery-icon';
import { controlIconSize, IconButton } from '../primitives/icon-button';
import { themedStyles, useColors, spacing, typography } from '../tokens';
import { fieldBorderWidth, Input } from './input';

export type SearchFilter = { label: string; onPress: () => void; active?: boolean; summary?: string; testID?: string };

export function SearchField({ label, filter, style, ...props }: TextInputProps & { label: string; filter?: SearchFilter }) {
  const styles = useStyles();
  const colors = useColors();
  return <View style={styles.searchControls}>
    <View style={styles.searchRow}>
      <View style={styles.search}>
        <Input accessibilityLabel={label} placeholder={label} returnKeyType="search" autoCapitalize="none"
          autoCorrect={false} maxLength={120} clearButtonMode="while-editing" style={[styles.searchInput, style]} {...props} />
        <View pointerEvents="none" style={styles.searchGlyph}>
          <GalleryIcon name="search-outline" size={controlIconSize} color={colors.muted} />
        </View>
      </View>
      {filter && <IconButton label={filter.label} icon="options-outline" accent={filter.active}
        onPress={filter.onPress} testID={filter.testID} />}
    </View>
    {filter?.summary ? <Text style={styles.searchSummary}>{filter.summary}</Text> : null}
  </View>;
}

const useStyles = themedStyles(colors => ({
  searchControls: { gap: spacing.sm, marginBottom: spacing.md },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  search: { flex: 1, minWidth: 0 },
  searchInput: { paddingStart: spacing.md + controlIconSize + spacing.sm, includeFontPadding: false },
  searchGlyph: { position: 'absolute', start: spacing.md + fieldBorderWidth, top: 0, bottom: 0, justifyContent: 'center' },
  searchSummary: { ...typography.caption, color: colors.muted },
}));
