import { Pressable, Text, View, type TextInputProps } from 'react-native';
import { useContentWidth } from '../hooks/use-content-width';
import { GalleryIcon } from '../icons/gallery-icon';
import { controlIconSize, IconButton } from '../primitives/icon-button';
import { themedStyles, useColors, spacing, typography } from '../tokens';
import { fieldBorderWidth, Input } from './input';

export type SearchFilter = { label: string; onPress: () => void; active?: boolean; summary?: string; interactiveSummary?: boolean; testID?: string };

export function SearchField({ label, wrapLabel, filter, style, ...props }: TextInputProps & { label: string; wrapLabel?: boolean; filter?: SearchFilter }) {
  const styles = useStyles();
  const colors = useColors();
  const { textWidth, onLayout } = useContentWidth();
  const separateLabel = wrapLabel && textWidth < 290;
  return <View style={styles.searchControls} onLayout={wrapLabel || filter ? onLayout : undefined}>
    {separateLabel && <Text accessible={false} importantForAccessibility="no" style={styles.searchSummary}>{label}</Text>}
    <View style={styles.searchRow}>
      <View style={styles.search}>
        <Input accessibilityLabel={label} placeholder={separateLabel || (filter && textWidth < 220) ? 'Search' : label} returnKeyType="search" autoCapitalize="none"
          autoCorrect={false} maxLength={120} clearButtonMode="while-editing" style={[styles.searchInput, style]} {...props} />
        <View pointerEvents="none" style={styles.searchGlyph}>
          <GalleryIcon name="search-outline" size={controlIconSize} color={colors.muted} />
        </View>
      </View>
      {filter && !(filter.interactiveSummary && filter.summary) && <IconButton label={filter.label} icon="options-outline" accent={filter.active}
        onPress={filter.onPress} testID={filter.testID} />}
    </View>
    {filter?.summary && filter.interactiveSummary ? <Pressable onPress={filter.onPress} accessibilityRole="button"
      accessibilityLabel={filter.label} style={({ pressed }) => [styles.sortButton, pressed && styles.pressed]}>
      <GalleryIcon name="options-outline" size={controlIconSize} color={colors.action} />
      <Text style={styles.sortLabel}>Filter and sort · {filter.summary}</Text>
      <GalleryIcon name="chevron-down" size={16} color={colors.action} />
    </Pressable> : filter?.summary ? <Text style={styles.searchSummary}>{filter.summary}</Text> : null}
  </View>;
}

const useStyles = themedStyles(colors => ({
  searchControls: { gap: spacing.sm, marginBottom: spacing.md },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  search: { flex: 1, minWidth: 0 },
  searchInput: { paddingStart: spacing.md + controlIconSize + spacing.sm, includeFontPadding: false },
  searchGlyph: { position: 'absolute', start: spacing.md + fieldBorderWidth, top: 0, bottom: 0, justifyContent: 'center' },
  sortButton: { flexDirection: 'row', minHeight: 48, alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start' },
  sortLabel: { ...typography.caption, color: colors.action, flexShrink: 1, fontWeight: '700' },
  pressed: { opacity: 0.72 },
  searchSummary: { ...typography.caption, color: colors.muted },
}));
