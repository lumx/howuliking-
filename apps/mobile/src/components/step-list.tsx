import { Text, View } from 'react-native';
import { GalleryIcon } from '@/components/gallery-icon';
import { IconLabel } from '@/components/icon-label';
import { radius, spacing, themedStyles, typography, useColors } from '@/theme';

type Step = { id: string; label: string; detail?: string };

export function StepList({ steps, current, currentLabel, progress = false, percent, description }: {
  steps: readonly Step[];
  current: string;
  currentLabel?: string;
  progress?: boolean;
  percent?: number;
  description?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const active = steps.findIndex(step => step.id === current);
  const list = <View style={styles.list}>
    {steps.map((step, index) => {
      const selected = index === active;
      const complete = index < active;
      const label = selected ? currentLabel ?? step.label : step.label;
      const value = selected && progress ? percent : undefined;
      const icon = selected ? 'radio-button-on' : complete ? 'checkmark-circle-outline' : 'radio-button-off';
      const status = selected ? `Step ${index + 1} of ${steps.length}. ${label}` : `${label}. ${complete ? 'Complete' : 'Waiting'}.`;
      return <View key={step.id} accessible accessibilityLabel={step.detail ? `${status} ${step.detail}` : status}
        accessibilityRole={selected && progress ? 'progressbar' : undefined}
        accessibilityLiveRegion={selected && value === undefined ? 'polite' : undefined}
        accessibilityValue={value === undefined ? undefined : { min: 0, max: 100, now: value }}>
        <IconLabel label={value === undefined ? label : `${label} ${value}%`} detail={step.detail}
          icon={<GalleryIcon name={icon} size={18} color={selected || complete ? colors.action : colors.muted} />}
          iconSize={18} lineHeight={typography.body.lineHeight}
          labelStyle={[styles.label, selected && styles.current]} detailStyle={styles.detail} />
      </View>;
    })}
  </View>;
  return description ? <View style={styles.describedList}>
    {list}
    <Text style={styles.description}>{description}</Text>
  </View> : list;
}

const useStyles = themedStyles(colors => ({
  list: { gap: spacing.sm, padding: spacing.sm + spacing.xs, borderRadius: radius.surface, backgroundColor: colors.inset },
  describedList: { gap: spacing.sm, marginBottom: spacing.md },
  description: { ...typography.body, color: colors.muted },
  label: { ...typography.body, color: colors.muted },
  current: { ...typography.item, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
}));
