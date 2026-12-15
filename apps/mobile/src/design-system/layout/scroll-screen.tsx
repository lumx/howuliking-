import { type ComponentRef, type ReactNode, type Ref } from 'react';
import { ScrollView, View, type StyleProp, type ViewStyle } from 'react-native';
import { useFooterLayout } from '../hooks/use-footer-layout';
import { themedStyles, spacing } from '../tokens';
import { KeyboardLayout } from './keyboard-layout';
import { type ScreenProps, Screen } from './screen';

export function ScrollScreen({ children, keyboard, contentStyle, footer, scrollRef, ...props }: Omit<ScreenProps, 'bottomActions'> & {
  keyboard?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  footer?: ReactNode;
  scrollRef?: Ref<ComponentRef<typeof ScrollView>>;
}) {
  const styles = useStyles();
  const { scrollFooter, measureViewport, measureFooter } = useFooterLayout({ scrollWithKeyboard: Boolean(keyboard && footer) });
  const actions = footer && <View onLayout={measureFooter} style={styles.measuredFooter}>{footer}</View>;
  const content = (
    <View style={styles.fill} onLayout={footer ? measureViewport : undefined}>
      <ScrollView ref={scrollRef} contentContainerStyle={[styles.scrollContent, contentStyle]} keyboardShouldPersistTaps="handled">
        {children}
        {scrollFooter ? actions : null}
      </ScrollView>
      {scrollFooter ? null : actions}
    </View>
  );
  return <Screen {...props} bottomActions={Boolean(footer)}>{keyboard ? <KeyboardLayout>{content}</KeyboardLayout> : content}</Screen>;
}

const useStyles = themedStyles(() => ({
  fill: { flex: 1, minWidth: 0 },
  scrollContent: { paddingBottom: spacing.lg },
  measuredFooter: { flexShrink: 0 },
}));
