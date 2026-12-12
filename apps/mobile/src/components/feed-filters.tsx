import type { RoundSort, RoundStatusFilter, VotingSort } from '@howuliking/api-client';
import { type ReactNode, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActionFooter, Button, ButtonRow, Divider, IconButton, RowGroup, ToggleRow, useFooterLayout } from '@/components/ui';
import { ChoiceRow } from '@/components/action-row';
import { FilterChip, FilterChipGroup, filterChipRow } from '@/components/filter-chip';
import { listRowInsets, radius, spacing, themedStyles, typography } from '@/theme';
import { testIds } from '@/test-ids';
import { defaultHomeFilters, roundSortOptions, statusOptions, votingSortOptions, type HomeFilters } from '@/home-filters';

const shortMonth = new Intl.DateTimeFormat(undefined, { month: 'short' });

export function FeedFilters({ filters, onApply, onClose }: {
  filters: HomeFilters;
  onApply: (filters: HomeFilters) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: Math.max(1, currentYear - 2026 + 1) }, (_, index) => currentYear - index);
  const [draft, setDraft] = useState(filters);
  const { scrollFooter, measureViewport, measureFooter } = useFooterLayout({ minimumContentHeight: 200 });
  const actions = (
    <View onLayout={measureFooter} style={styles.footer}>
      <ActionFooter pinned>
        <ButtonRow>
          <Button label="Reset" variant="ghost" onPress={() => setDraft(defaultHomeFilters[filters.view])} />
          <Button testID={testIds.home.applyFilters} label="Apply filters" onPress={() => onApply(draft)} />
        </ButtonRow>
      </ActionFooter>
    </View>
  );

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} accessible={false} />
        <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.sheet} onLayout={measureViewport} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>{draft.view === 'rounds' ? 'Round filters' : 'Voting filters'}</Text>
            <IconButton label="Close filters" icon="close" onPress={onClose} />
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} bounces={false}>
            <View style={styles.content}>
              <FilterGroup label="Voting status">
                {(Object.keys(statusOptions) as RoundStatusFilter[]).map((status) => (
                  <FilterChip key={status} label={statusOptions[status]} checked={draft.status === status}
                    onPress={() => setDraft({ ...draft, status })} />
                ))}
              </FilterGroup>
              {draft.view === 'active' ? (
                <FilterGroup label="Sort by" rows divided>
                  {(Object.keys(votingSortOptions) as VotingSort[]).map((sort) => (
                    <ChoiceRow key={sort} label={votingSortOptions[sort]} role="radio" checked={draft.sort === sort}
                      onPress={() => setDraft({ ...draft, sort })} />
                  ))}
                </FilterGroup>
              ) : (
                <>
                  <FilterGroup label="Sort by" rows divided>
                    {(Object.keys(roundSortOptions) as RoundSort[]).map((sort) => (
                      <ChoiceRow key={sort} label={roundSortOptions[sort]} role="radio" checked={draft.sort === sort}
                        onPress={() => setDraft({ ...draft, sort })} />
                    ))}
                  </FilterGroup>
                  <View style={styles.group}>
                    <Divider />
                    <FilterChipGroup label="Year" inline={<>
                      <FilterChip label="All years" checked={draft.year === undefined}
                        onPress={() => setDraft({ ...draft, year: undefined, month: undefined })} />
                      {years.map((year) => (
                        <FilterChip key={year} label={String(year)} checked={draft.year === year}
                          onPress={() => setDraft({ ...draft, year })} />
                      ))}
                    </>} />
                    {draft.year !== undefined && (
                      <FilterChipGroup label="Month" inline={
                        <FilterChip label="All months" checked={draft.month === undefined}
                          onPress={() => setDraft({ ...draft, month: undefined })} />
                      }>
                        {Array.from({ length: 12 }, (_, month) => (
                          <FilterChip key={month} label={shortMonth.format(new Date(currentYear, month, 1))}
                            checked={draft.month === month} onPress={() => setDraft({ ...draft, month })} />
                        ))}
                      </FilterChipGroup>
                    )}
                  </View>
                  <View style={styles.group}>
                    <Divider />
                    <ToggleRow label="Include hidden rounds" value={draft.includeHidden} style={styles.hidden}
                      onChange={(includeHidden) => setDraft({ ...draft, includeHidden })} />
                  </View>
                </>
              )}
            </View>
            {scrollFooter ? actions : null}
          </ScrollView>
          {scrollFooter ? null : <View style={styles.pinnedActions}>{actions}</View>}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function FilterGroup({ label, children, rows = false, divided = false }: { label: string; children: ReactNode; rows?: boolean; divided?: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.optionsGroup}>
      {divided && <Divider />}
      <Text accessibilityRole="header" style={styles.label}>{label}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={rows ? undefined : filterChipRow}>
        {rows ? <RowGroup>{children}</RowGroup> : children}
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  sheet: { backgroundColor: colors.paper, borderTopLeftRadius: radius.surface, borderTopRightRadius: radius.surface, maxHeight: '90%' },
  header: { flexShrink: 0, gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...typography.heading, color: colors.ink, flexShrink: 1 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  scrollContent: { paddingHorizontal: spacing.md },
  content: { paddingVertical: spacing.sm, gap: spacing.sm },
  hidden: { ...listRowInsets },
  group: { gap: spacing.sm },
  optionsGroup: { gap: spacing.xs },
  label: { ...typography.body, color: colors.ink, fontWeight: '700', flexShrink: 1 },
  footer: { flexShrink: 0 },
  pinnedActions: { flexShrink: 0, paddingHorizontal: spacing.md },
}));
