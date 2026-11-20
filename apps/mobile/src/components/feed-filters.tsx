import { type ReactNode, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Button, ToggleRow } from '@/components/ui';
import { spacing, themedStyles, typography, useColors } from '@/theme';
import { testIds } from '@/test-ids';

export const feedViews = {
  active: 'Active voting',
  rounds: 'My rounds',
  todo: 'To do',
  history: 'History',
} as const;
export type FeedView = keyof typeof feedViews;

const sortOptions = { DATE: 'Recent', COMPLETION: 'Completion', AVERAGE: 'Average' } as const;
type Sort = keyof typeof sortOptions;

export type RoundFilters = { sort: Sort; includeHidden: boolean; year?: number; month?: number };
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

export function FeedFilters({ view, filters, onApply, onClose }: {
  view: FeedView;
  filters: RoundFilters;
  onApply: (view: FeedView, filters: RoundFilters) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const [selectedView, setSelectedView] = useState(view);
  const [draft, setDraft] = useState(filters);

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} accessible={false} />
        <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>Filters</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close filters" onPress={onClose} style={styles.close}>
              <Ionicons accessible={false} name="close" size={24} color={colors.ink} />
            </Pressable>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
            <FilterGroup label="Show">
              {(Object.keys(feedViews) as FeedView[]).map((value) => (
                <Choice key={value} selected={selectedView === value} onPress={() => setSelectedView(value)}>
                  {feedViews[value]}
                </Choice>
              ))}
            </FilterGroup>
            {selectedView === 'rounds' ? (
              <>
                <FilterGroup label="Sort by">
                  {(Object.keys(sortOptions) as Sort[]).map((sort) => (
                    <Choice key={sort} selected={draft.sort === sort} onPress={() => setDraft({ ...draft, sort })}>
                      {sortOptions[sort]}
                    </Choice>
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
                    {draft.year !== undefined ? (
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
                    ) : null}
                  </>
                ) : null}
                <ToggleRow label="Include hidden rounds" value={draft.includeHidden}
                  onChange={(includeHidden) => setDraft({ ...draft, includeHidden })} />
              </>
            ) : null}
          </ScrollView>
          <View style={styles.footer}>
            <Button label="Reset" variant="ghost" onPress={() => {
              setSelectedView('active');
              setDraft(defaultRoundFilters);
            }} />
            <View style={styles.apply}>
              <Button testID={testIds.home.applyFilters} label="Apply filters" onPress={() => onApply(selectedView, draft)} />
            </View>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.label}>{label}</Text>
      <View style={styles.options}>{children}</View>
    </View>
  );
}

function Choice({ children, selected, onPress }: { children: ReactNode; selected: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[styles.choice, selected && styles.selected]}
    >
      <Text style={[styles.choiceText, selected && styles.selectedText]}>{children}</Text>
    </Pressable>
  );
}

const useStyles = themedStyles((colors) => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  sheet: { backgroundColor: colors.paper, borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '90%' },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...typography.heading, color: colors.ink, flexShrink: 1 },
  close: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: colors.canvas },
  scroll: { flexGrow: 0 },
  content: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.lg },
  group: { gap: spacing.sm },
  label: { ...typography.body, color: colors.ink, fontWeight: '700', flexShrink: 1 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  choice: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: spacing.xs, maxWidth: '100%', borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.canvas },
  choiceText: { ...typography.caption, color: colors.ink },
  selected: { backgroundColor: colors.coralSoft, borderColor: colors.coral },
  selectedText: { color: colors.coral, fontWeight: '800' },
  footer: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line },
  apply: { flex: 1 },
}));
