import type { RoundSort } from '@howuliking/api-client';
import { GalleryIcon } from '@/components/gallery-icon';
import { type ReactNode, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActionFooter, Button, ButtonRow, Divider, ToggleRow, useFooterLayout, useSelectionColors } from '@/components/ui';
import { ChoiceRow } from '@/components/action-row';
import { listRowInsets, radius, spacing, themedStyles, typography, useColors } from '@/theme';
import { testIds } from '@/test-ids';

export const feedViews = {
  active: 'To vote',
  rounds: 'My rounds',
} as const;
export type HomeView = keyof typeof feedViews;

const sortOptions: Record<RoundSort, string> = { DATE: 'Recent', COMPLETION: 'Completion', AVERAGE: 'Average' };

export type RoundFilters = { sort: RoundSort; includeHidden: boolean; year?: number; month?: number };
export const defaultRoundFilters: RoundFilters = { sort: 'DATE', includeHidden: false };

const currentYear = new Date().getFullYear();
const years = Array.from({ length: Math.max(1, currentYear - 2026 + 1) }, (_, index) => currentYear - index);
const shortMonth = new Intl.DateTimeFormat(undefined, { month: 'short' });
const monthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

export function roundFilterSummary({ sort, includeHidden, year, month }: RoundFilters) {
  const period = year === undefined ? undefined
    : month === undefined ? String(year) : monthYear.format(new Date(year, month, 1));
  return [
    sort !== 'DATE' ? sortOptions[sort] : period,
    includeHidden ? 'Includes hidden' : undefined,
  ].filter(Boolean).join(' · ');
}

export function FeedFilters({ filters, onApply, onClose }: {
  filters: RoundFilters;
  onApply: (filters: RoundFilters) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const [draft, setDraft] = useState(filters);
  const { scrollFooter, measureViewport, measureFooter } = useFooterLayout(200);
  const actions = (
    <View onLayout={measureFooter} style={styles.footer}>
      <ActionFooter pinned>
        <ButtonRow>
          <Button label="Reset" variant="ghost" onPress={() => setDraft(defaultRoundFilters)} />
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
            <Text accessibilityRole="header" style={styles.title}>Round filters</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close filters" onPress={onClose} style={styles.close}>
              <GalleryIcon name="close" size={24} color={colors.ink} />
            </Pressable>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} bounces={false}>
            <View style={styles.content}>
              <FilterGroup label="Sort by" rows>
                {(Object.keys(sortOptions) as RoundSort[]).map((sort) => (
                  <ChoiceRow key={sort} label={sortOptions[sort]} role="radio" checked={draft.sort === sort}
                    onPress={() => setDraft({ ...draft, sort })} />
                ))}
              </FilterGroup>
              {draft.sort === 'DATE' ? (
                <>
                  <FilterGroup label="Year">
                    <Choice selected={draft.year === undefined} onPress={() => setDraft({ ...draft, year: undefined, month: undefined })}>
                      All years
                    </Choice>
                    {years.map((year) => (
                      <Choice key={year} selected={draft.year === year} onPress={() => setDraft({ ...draft, year })}>
                        {year}
                      </Choice>
                    ))}
                  </FilterGroup>
                  <Divider />
                  {draft.year !== undefined ? (<>
                    <FilterGroup label="Month">
                      <Choice selected={draft.month === undefined} onPress={() => setDraft({ ...draft, month: undefined })}>
                        All months
                      </Choice>
                      {Array.from({ length: 12 }, (_, month) => (
                        <Choice key={month} selected={draft.month === month} onPress={() => setDraft({ ...draft, month })}>
                          {shortMonth.format(new Date(currentYear, month, 1))}
                        </Choice>
                      ))}
                    </FilterGroup>
                    <Divider />
                  </>) : null}
                </>
              ) : null}
              <ToggleRow label="Include hidden rounds" value={draft.includeHidden} style={styles.hidden}
                onChange={(includeHidden) => setDraft({ ...draft, includeHidden })} />
            </View>
            {scrollFooter ? actions : null}
          </ScrollView>
          {scrollFooter ? null : <View style={styles.pinnedActions}>{actions}</View>}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function FilterGroup({ label, children, rows = false }: { label: string; children: ReactNode; rows?: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.label}>{label}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={rows ? undefined : styles.options}>{children}</View>
    </View>
  );
}

function Choice({ children, selected, onPress }: { children: ReactNode; selected: boolean; onPress: () => void }) {
  const styles = useStyles();
  const selection = useSelectionColors();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[styles.choice, selected && { backgroundColor: selection.fill, borderColor: selection.ink }]}
    >
      <Text style={[styles.choiceText, selected && { color: selection.ink, fontWeight: '600' }]}>{children}</Text>
    </Pressable>
  );
}

const useStyles = themedStyles((colors) => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  sheet: { backgroundColor: colors.paper, borderTopLeftRadius: radius.surface, borderTopRightRadius: radius.surface, maxHeight: '90%' },
  header: { flexShrink: 0, gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...typography.heading, color: colors.ink, flexShrink: 1 },
  close: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: colors.canvas },
  scroll: { flexGrow: 0, flexShrink: 1 },
  scrollContent: { paddingHorizontal: spacing.md },
  content: { paddingVertical: spacing.md, gap: spacing.md },
  hidden: { ...listRowInsets },
  group: { gap: spacing.sm },
  label: { ...typography.body, color: colors.ink, fontWeight: '700', flexShrink: 1 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  choice: { minHeight: 48, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.xs, maxWidth: '100%',
    borderRadius: radius.control, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.canvas },
  choiceText: { ...typography.caption, color: colors.ink, textAlign: 'center' },
  footer: { flexShrink: 0 },
  pinnedActions: { flexShrink: 0, paddingHorizontal: spacing.md },
}));
