import { type ComponentRef, type PropsWithChildren, useRef, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { AccessibilityInfo, KeyboardAvoidingView, Modal, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, TextField } from '@/components/ui';
import { radius, spacing, themedStyles, typography } from '@/theme';

type DialogProps = PropsWithChildren<{
  title: string;
  onClose: () => void;
  onDismiss?: () => void;
  visible?: boolean;
  scroll?: boolean;
  closeLabel?: string;
}>;

export function Dialog(props: DialogProps) {
  const focused = useIsFocused();
  return <AppDialog {...props} visible={focused && (props.visible ?? true)} onDismiss={focused ? props.onDismiss : undefined} />;
}

export function AppDialog({ title, onClose, onDismiss, visible = true, closeLabel = 'Cancel', scroll = true, children }: DialogProps) {
  const styles = useStyles();
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const Content = scroll ? ScrollView : View;
  return (
    <Modal transparent visible={visible} onRequestClose={onClose} onDismiss={onDismiss} onShow={() => {
      if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
    }}>
      <SafeAreaView style={styles.overlay}>
        <KeyboardAvoidingView style={styles.layout} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.panel} accessibilityViewIsModal>
            <Content style={styles.scroll} {...(scroll ? { keyboardShouldPersistTaps: 'handled' as const, bounces: false } : {})}>
              <Text ref={heading} accessible accessibilityRole="header" style={styles.title}>{title}</Text>
              {children}
            </Content>
            <Button label={closeLabel} variant="ghost" onPress={onClose} />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

export function DialogPrompt({ label, submitLabel, maxLength, multiline, onSubmit, disabled }: {
  label: string;
  submitLabel: string;
  maxLength: number;
  multiline?: boolean;
  disabled?: boolean;
  onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState('');
  const trimmed = value.trim();
  const submit = () => {
    if (trimmed && !disabled) onSubmit(trimmed);
  };
  return <>
    <TextField label={label} value={value} onChangeText={setValue} maxLength={maxLength} editable={!disabled}
      multiline={multiline} onSubmitEditing={multiline ? undefined : submit} returnKeyType={multiline ? undefined : 'done'} />
    <Button label={submitLabel} onPress={submit} disabled={disabled || !trimmed} />
  </>;
}

const useStyles = themedStyles((colors) => ({
  overlay: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.55)' },
  layout: { flex: 1, justifyContent: 'center', padding: spacing.md },
  panel: { backgroundColor: colors.canvas, borderRadius: radius.surface, padding: spacing.md, maxHeight: '95%' },
  title: { ...typography.heading, color: colors.ink, marginBottom: spacing.md },
  scroll: { flexGrow: 0, flexShrink: 1 },
}));
