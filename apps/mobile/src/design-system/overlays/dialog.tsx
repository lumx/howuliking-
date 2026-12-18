import { type ComponentRef, type PropsWithChildren, type ReactNode, useEffect, useRef, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { AccessibilityInfo, Modal, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TextField } from '../forms/text-field';
import { ActionFooter } from '../layout/action-footer';
import { KeyboardLayout } from '../layout/keyboard-layout';
import { Button } from '../primitives/button';
import { FeedbackScope } from '../feedback/feedback';
import { overlayColors, radius, spacing, themedStyles, typography } from '../tokens';

type DialogProps = PropsWithChildren<{
  title: string;
  titleAction?: ReactNode;
  primaryAction?: ReactNode;
  message?: string;
  onClose: () => void;
  onDismiss?: () => void;
  visible?: boolean;
  scroll?: boolean;
  closeLabel?: string;
  fixedHeader?: boolean;
}>;

export function Dialog(props: DialogProps) {
  const focused = useIsFocused();
  return <AppDialog {...props} visible={focused && (props.visible ?? true)} onDismiss={focused ? props.onDismiss : undefined} />;
}

export function AppDialog({ title, titleAction, primaryAction, message, onClose, onDismiss, visible = true, closeLabel = 'Cancel', scroll = true, fixedHeader = false, children }: DialogProps) {
  const styles = useStyles();
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const announcedTitle = useRef<string>(undefined);
  const Content = scroll ? ScrollView : View;
  useEffect(() => {
    if (!visible) announcedTitle.current = undefined;
    else if (announcedTitle.current !== undefined && announcedTitle.current !== title && heading.current) {
      announcedTitle.current = title;
      AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
    }
  }, [title, visible]);
  const header = <>
    <View style={styles.titleRow}>
      <Text ref={heading} accessible accessibilityRole="header" style={styles.title}>{title}</Text>
      {titleAction}
    </View>
    {message ? <Text style={styles.message} accessibilityLiveRegion={fixedHeader ? 'polite' : undefined}>{message}</Text> : null}
  </>;
  const close = <Button label={closeLabel} variant={fixedHeader ? 'secondary' : 'ghost'} onPress={onClose} />;
  return (
    <Modal transparent visible={visible} onRequestClose={onClose} onDismiss={onDismiss} onShow={() => {
      if (heading.current) {
        announcedTitle.current = title;
        AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
      }
    }}>
      <SafeAreaView style={styles.overlay}>
        <View style={styles.safeContent} accessibilityViewIsModal>
          <FeedbackScope modal>
            <KeyboardLayout style={styles.layout}>
              <View style={styles.panel}>
                {fixedHeader && header}
                <Content style={styles.scroll} {...(scroll ? { keyboardShouldPersistTaps: 'handled' as const, bounces: false } : {})}>
                  {!fixedHeader && header}
                  {children}
                </Content>
                {fixedHeader || primaryAction ? <ActionFooter>{primaryAction}{close}</ActionFooter> : close}
              </View>
            </KeyboardLayout>
          </FeedbackScope>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

export function DialogPrompt({ label, submitLabel, maxLength, multiline, initialValue = '', onSubmit, disabled, autoFocus }: {
  label: string;
  submitLabel: string;
  maxLength: number;
  multiline?: boolean;
  initialValue?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState(initialValue);
  const trimmed = value.trim();
  const submit = () => {
    if (trimmed && !disabled) onSubmit(trimmed);
  };
  return <>
    <TextField label={label} autoFocus={autoFocus} value={value} onChangeText={setValue} maxLength={maxLength} editable={!disabled}
      multiline={multiline} onSubmitEditing={multiline ? undefined : submit} returnKeyType={multiline ? undefined : 'done'} />
    <ActionFooter><Button label={submitLabel} onPress={submit} disabled={disabled || !trimmed} /></ActionFooter>
  </>;
}

const useStyles = themedStyles((colors) => ({
  overlay: { flex: 1, backgroundColor: overlayColors.dialog },
  safeContent: { flex: 1 },
  layout: { justifyContent: 'center', padding: spacing.md },
  panel: { backgroundColor: colors.canvas, borderRadius: radius.surface, padding: spacing.md, maxHeight: '95%' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  title: { ...typography.heading, color: colors.ink, flex: 1, minWidth: 0 },
  message: { ...typography.body, color: colors.muted, marginBottom: spacing.md },
  scroll: { flexGrow: 0, flexShrink: 1 },
}));
