import { type ReactNode, useEffect } from 'react';
import { AccessibilityInfo, Platform, Text } from 'react-native';
import { ActionFooter, Button, Notice } from '@/design-system/ui';
import type { RoundDeliveryOutcome, RoundDeliveryStage } from '@/features/rounds/round-delivery';
import { themedStyles, typography } from '@/design-system/tokens';

const stageLabels: Record<RoundDeliveryStage, string> = {
  saving: 'Saving draft…',
  sending: 'Sending round…',
  checking: 'Checking delivery…',
};

type FooterProps = {
  audience: ReactNode;
  action: { label: string; testID: string; onPress: () => void };
  disabled: boolean;
  stage?: RoundDeliveryStage;
  savingPhoto: boolean;
  error?: string;
  outcome?: RoundDeliveryOutcome;
  hint?: string;
};

export function RoundSendFooter({
  audience, action, disabled, stage, savingPhoto, error, outcome, hint,
}: FooterProps) {
  const styles = useStyles();
  const progress = stage ? stageLabels[stage] : savingPhoto ? 'Saving photo to draft…' : undefined;
  const announcement = stage === 'saving' ? undefined : progress;

  useEffect(() => {
    if (Platform.OS === 'ios' && announcement) AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement]);

  return (
    <ActionFooter>
      {audience}
      <Button {...action} label={progress ?? action.label} disabled={disabled} busy={Boolean(progress)} />
      {error && !progress ? (
        <Notice persistent message={error} tone={outcome === 'unknown' ? 'info' : 'error'} />
      ) : hint && !progress ? <Text style={styles.hint}>{hint}</Text> : null}
    </ActionFooter>
  );
}

const useStyles = themedStyles((colors) => ({
  hint: { ...typography.caption, color: colors.muted },
}));
