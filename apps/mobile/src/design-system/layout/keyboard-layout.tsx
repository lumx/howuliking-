import { type PropsWithChildren } from 'react';
import { KeyboardAvoidingView, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { themedStyles } from '../tokens';

export function KeyboardLayout({ children, style, keyboardVerticalOffset }: PropsWithChildren<{
  style?: StyleProp<ViewStyle>;
  keyboardVerticalOffset?: number;
}>) {
  const styles = useStyles();
  return (
    <KeyboardAvoidingView style={[styles.fill, style]} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={keyboardVerticalOffset}>
      {children}
    </KeyboardAvoidingView>
  );
}

const useStyles = themedStyles(() => ({
  fill: { flex: 1, minWidth: 0 },
}));
