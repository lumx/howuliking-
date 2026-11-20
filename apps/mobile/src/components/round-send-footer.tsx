import { useEffect } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Text, View } from 'react-native';
import { Button, ErrorText } from '@/components/ui';
import type { RoundDeliveryStage } from '@/round-delivery';
import { spacing, themedStyles, typography, useColors } from '@/theme';
import { testIds } from '@/test-ids';

const stageLabels: Record<RoundDeliveryStage, string> = {
  saving: 'Saving draft…',
  uploading: 'Uploading photo…',
  sending: 'Sending round…',
  checking: 'Checking delivery…',
};

type FooterProps = {
  action: { label: string; testID: string; onPress: () => void };
  disabled: boolean;
  stage?: RoundDeliveryStage;
  savingPhoto: boolean;
  photoUploaded: boolean;
  error?: string;
  hint?: string;
};

export function RoundSendFooter({
  action, disabled, stage, savingPhoto, photoUploaded, error, hint,
}: FooterProps) {
  const styles = useStyles();
  const colors = useColors();
  const progress = stage ? stageLabels[stage] : savingPhoto ? 'Saving photo to draft…' : undefined;
  const announcement = progress ? (stage === 'saving' ? undefined : progress) : error;

  useEffect(() => {
    if (Platform.OS === 'ios' && announcement) AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement]);

  return (
    <View style={styles.footer}>
      {stage ? (
        <View style={styles.track} accessible={false} importantForAccessibility="no-hide-descendants">
          <View style={[styles.segment, photoUploaded ? styles.complete : styles.active]} />
          <View style={[styles.segment, photoUploaded && styles.active]} />
        </View>
      ) : null}
      <View accessibilityLiveRegion="polite">
        {progress ? (
          <View testID={testIds.draft.progress} style={styles.status} accessible accessibilityRole="progressbar"
            accessibilityLabel={progress} accessibilityValue={photoUploaded ? { text: 'Photo uploaded' } : undefined}
            accessibilityState={{ busy: true }}>
            <ActivityIndicator accessible={false} color={colors.coral} size="small" />
            <Text style={styles.statusText}>{progress}</Text>
          </View>
        ) : (
          <>
            {error ? <View style={styles.error}><ErrorText>{error}</ErrorText></View>
              : hint ? <Text style={styles.hint}>{hint}</Text> : null}
            <Button {...action} disabled={disabled} />
          </>
        )}
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  footer: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm, gap: spacing.xs },
  track: { flexDirection: 'row', gap: spacing.xs },
  segment: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.line },
  active: { backgroundColor: colors.coralSoft, borderWidth: 1, borderColor: colors.coral },
  complete: { backgroundColor: colors.coral },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, borderRadius: 16, backgroundColor: colors.coralSoft, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, marginVertical: 5 },
  statusText: { ...typography.caption, color: colors.ink, flexShrink: 1 },
  hint: { ...typography.caption, color: colors.muted },
  error: { backgroundColor: colors.dangerSoft, borderRadius: 12, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
}));
