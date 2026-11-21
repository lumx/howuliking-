import { type ReactNode, useEffect } from 'react';
import { AccessibilityInfo, Platform, Text, View } from 'react-native';
import { Button, Notice } from '@/components/ui';
import type { RoundDeliveryStage } from '@/round-delivery';
import { spacing, themedStyles, typography } from '@/theme';

const stageLabels: Record<RoundDeliveryStage, string> = {
  saving: 'Saving draft…',
  uploading: 'Uploading photo…',
  sending: 'Sending round…',
  checking: 'Checking delivery…',
};

type FooterProps = {
  audience: ReactNode;
  action: { label: string; testID: string; onPress: () => void };
  disabled: boolean;
  stage?: RoundDeliveryStage;
  savingPhoto: boolean;
  photoUploaded: boolean;
  error?: string;
  hint?: string;
  onRecoveryLayout?: () => void;
};

export function RoundSendFooter({
  audience, action, disabled, stage, savingPhoto, photoUploaded, error, hint, onRecoveryLayout,
}: FooterProps) {
  const styles = useStyles();
  const progress = stage ? stageLabels[stage] : savingPhoto ? 'Saving photo to draft…' : undefined;
  const announcement = stage === 'saving' ? undefined : progress;

  useEffect(() => {
    if (Platform.OS === 'ios' && announcement) AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement]);

  return (
    <View style={styles.footer}>
      {audience}
      {stage ? (
        <View style={styles.track} accessible={false} importantForAccessibility="no-hide-descendants">
          <View style={[styles.segment, photoUploaded ? styles.complete : styles.active]} />
          <View style={[styles.segment, photoUploaded && styles.active]} />
        </View>
      ) : null}
      <Button {...action} label={progress ?? action.label} disabled={disabled} busy={Boolean(progress)} />
      {error && !progress ? (
        <View onLayout={onRecoveryLayout}>
          <Notice message={error} />
        </View>
      ) : hint && !progress ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  footer: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.xs, gap: spacing.xs },
  track: { flexDirection: 'row', gap: spacing.xs },
  segment: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.line },
  active: { backgroundColor: colors.actionSoft, borderWidth: 1, borderColor: colors.action },
  complete: { backgroundColor: colors.action },
  hint: { ...typography.caption, color: colors.muted },
}));
