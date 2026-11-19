import { type PropsWithChildren, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, TextField } from '@/components/ui';
import { spacing, themedStyles, typography } from '@/theme';

export function Dialog({ title, onClose, children }: PropsWithChildren<{
  title: string;
  onClose: () => void;
}>) {
  const styles = useStyles();
  return (
    <Modal transparent onRequestClose={onClose}>
      <SafeAreaView style={styles.overlay}>
        <KeyboardAvoidingView style={styles.layout} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.panel} accessibilityViewIsModal>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} bounces={false}>
              {children}
            </ScrollView>
            <Button label="Cancel" variant="ghost" onPress={onClose} />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

export function DialogPrompt({ label, submitLabel, maxLength, multiline, onSubmit }: {
  label: string;
  submitLabel: string;
  maxLength: number;
  multiline?: boolean;
  onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState('');
  const trimmed = value.trim();
  const submit = () => {
    if (trimmed) onSubmit(trimmed);
  };
  return <>
    <TextField label={label} value={value} onChangeText={setValue} maxLength={maxLength}
      multiline={multiline} onSubmitEditing={multiline ? undefined : submit} returnKeyType={multiline ? undefined : 'done'} />
    <Button label={submitLabel} onPress={submit} disabled={!trimmed} />
  </>;
}

const useStyles = themedStyles((colors) => ({
  overlay: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.55)' },
  layout: { flex: 1, justifyContent: 'center', padding: spacing.lg },
  panel: { backgroundColor: colors.canvas, borderRadius: 22, padding: spacing.lg, maxHeight: '95%' },
  title: { ...typography.title, color: colors.ink, marginBottom: spacing.md },
  scroll: { flexGrow: 0 },
}));
