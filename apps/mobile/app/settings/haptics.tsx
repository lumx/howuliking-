import { useState } from 'react';
import { useRouter } from 'expo-router';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { ActionRow } from '@/components/action-row';
import { exitScreen } from '@/components/done-button';
import { GalleryBack } from '@/components/gallery-art';
import { Button, FieldError, Header, Notice, ScrollScreen, Segments, ToggleRow } from '@/components/ui';
import {
  hapticSettingsAvailable, loadHapticPreferences, previewHaptic, saveHapticPreference, useHapticPreferences,
  type HapticKind, type HapticStrength,
} from '@/haptics';
import { openPushSettings } from '@/push-platform';
import { useSettingsStyles } from '@/settings-action';
import { listRowInsets, spacing, themedStyles, typography } from '@/theme';

const categories: readonly { key: HapticKind; label: string; tryLabel: string; preview: string }[] = [
  { key: 'upload', label: 'Photo uploads', tryLabel: 'Try upload haptic', preview: 'Photo upload preview' },
  { key: 'vote', label: 'Vote confirmations', tryLabel: 'Try vote haptic', preview: 'Vote confirmation preview · One tap' },
  { key: 'notification', label: 'In-app notifications', tryLabel: 'Try notification haptic', preview: 'In-app notification preview · Two pulses' },
  { key: 'celebration', label: 'Round celebrations', tryLabel: 'Try celebration haptic', preview: 'Round celebration preview · Three pulses' },
];
const strengths: readonly { key: HapticStrength; label: string }[] = [
  { key: 'light', label: 'Light' },
  { key: 'medium', label: 'Medium' },
  { key: 'strong', label: 'Strong' },
];

export default function HapticSettings() {
  const router = useRouter();
  const styles = useSettingsStyles();
  const rowStyles = useRowStyles();
  const { preferences, saving, error } = useHapticPreferences();
  const [phoneError, setPhoneError] = useState(false);
  const [previewed, setPreviewed] = useState<HapticKind>();
  const disabled = !preferences?.enabled || Boolean(saving);

  return (
    <ScrollScreen accent="haptics">
      <GalleryBack onPress={() => exitScreen(router, '/settings')} />
      <Header banner="haptics" title="Haptic feedback" />
      <View style={rowStyles.groups}>
        {preferences ? <>
          <ToggleRow label="In-app haptics" detail="These settings apply on this device." value={preferences.enabled}
            style={listRowInsets} disabled={Boolean(saving) && saving !== 'enabled'} busy={saving === 'enabled'}
            onChange={value => { setPreviewed(undefined); void saveHapticPreference('enabled', value); }} />
          <View style={rowStyles.group}>
            <Text accessibilityRole="header" style={rowStyles.heading}>Intensity</Text>
            <Segments options={strengths} value={preferences.strength} disabled={disabled} minOptionWidth={84}
              onChange={strength => { void saveHapticPreference('strength', strength); }} />
          </View>
          <View style={rowStyles.group}>
            <Text accessibilityRole="header" style={rowStyles.heading}>Haptic patterns</Text>
            <View>
              {categories.map(({ key, label, tryLabel, preview }) => (
                <View key={key} style={rowStyles.category}>
                  <View style={rowStyles.controls}>
                    <ToggleRow label={label} value={preferences[key]} disabled={disabled && saving !== key}
                      busy={saving === key} style={rowStyles.toggle} onChange={value => { void saveHapticPreference(key, value); }} />
                    <Button label="Try" accessibilityLabel={tryLabel} variant="ghost" disabled={disabled} onPress={() => {
                      previewHaptic(key);
                      setPreviewed(key);
                    }} />
                  </View>
                  {previewed === key ? <Text accessibilityLiveRegion="polite" style={rowStyles.preview}>{preview}</Text> : null}
                </View>
              ))}
            </View>
            {error ? <FieldError message={error} /> : null}
          </View>
        </> : !hapticSettingsAvailable ? <Text style={styles.detail}>Haptic feedback is unavailable on this device.</Text>
          : error ? <Notice message={error} action={{ label: 'Retry', onPress: () => { void loadHapticPreferences(); } }} />
          : <ActivityIndicator accessibilityLabel="Loading haptic settings" />}
        {Platform.OS === 'ios' || Platform.OS === 'android' ? <View>
          <ActionRow icon="notifications-outline" label="System notification settings" detail="Manage alerts when the app is in the background." onPress={() => {
            setPhoneError(false);
            void openPushSettings().catch(() => setPhoneError(true));
          }} />
          {phoneError ? <FieldError message="Couldn’t open system notification settings." /> : null}
        </View> : null}
      </View>
    </ScrollScreen>
  );
}

const useRowStyles = themedStyles(colors => ({
  groups: { gap: spacing.lg },
  group: { gap: spacing.sm },
  heading: { ...typography.caption, color: colors.ink, fontWeight: '700' },
  category: { ...listRowInsets, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  toggle: { flex: 1, minWidth: 0, alignSelf: 'stretch', paddingVertical: spacing.sm },
  preview: { ...typography.caption, color: colors.muted, paddingBottom: spacing.sm },
}));
